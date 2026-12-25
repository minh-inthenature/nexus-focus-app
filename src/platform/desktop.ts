import { getPlatformRuntimeInfo, isAllowedExternalUrl } from './runtime';
import type {
  DesktopActionKind,
  DesktopLoopbackSession,
  DesktopOAuthCallbackPayload,
  DesktopOAuthPath,
  DesktopShortcutBindingResult,
  DesktopShortcutConfig,
  LocalAssetBackupResultDto,
  LocalAssetFileMetaDto,
  LocalAssetScanResultDto,
  LocalAssetStatDto,
  LocalAttachmentDataDto,
  LocalAttachmentMetaDto,
  LocalBackupEntry,
  LocalBackupWriteResult,
  LocalCodeRunRequest,
  LocalCodeRunResult,
  LocalCreateNoteInput,
  LocalFolderDto,
  LocalNoteDto,
  LocalNoteUpdateResult,
  LocalToolchainInfo,
  LocalToolchainOverrides,
  LocalWorkspaceEntityTable,
  LocalWorkspaceFsEvent,
  LocalWorkspaceInfo,
  LocalWorkspaceReconcileSummary,
  PlatformAdapter,
  PlatformNotificationPermission,
  SaveFileOptions,
  SaveFileResult,
} from './types';

const INTERNAL_SPECIAL_SCHEMES = new Set(['nexus-attachment:', 'blob:', 'data:']);

export interface ExternalAnchorDescriptor {
  readonly rawHref: string | null;
  readonly target: string | null;
  readonly hasDownload: boolean;
}

/**
 * Resolves an anchor click candidate to an external URL if it targets a different
 * origin or `_blank`, returning `null` for internal SPA routes, hash links,
 * download anchors, and `nexus-attachment://` / `blob:` / `data:` schemes.
 */
export function resolveExternalAnchorHref(
  descriptor: ExternalAnchorDescriptor,
  currentHref: string,
  currentOrigin: string,
): string | null {
  const rawHref = descriptor.rawHref?.trim();
  if (!rawHref || rawHref.startsWith('#')) return null;
  if (descriptor.hasDownload) return null;

  try {
    const resolved = new URL(rawHref, currentHref);
    if (INTERNAL_SPECIAL_SCHEMES.has(resolved.protocol.toLowerCase())) {
      return null;
    }

    const isSameOrigin = resolved.origin === currentOrigin;
    if (isSameOrigin) {
      return null;
    }

    return resolved.href;
  } catch {
    return null;
  }

  return null;
}

function shouldHandleAsExternalAnchor(
  anchor: HTMLAnchorElement,
): string | null {
  return resolveExternalAnchorHref(
    {
      rawHref: anchor.getAttribute('href'),
      target: anchor.getAttribute('target'),
      hasDownload: anchor.hasAttribute('download'),
    },
    window.location.href,
    window.location.origin,
  );
}

/**
 * Tauri 2 desktop platform adapter (Windows WebView2 & Linux WebKitGTK).
 * Uses dynamic imports for `@tauri-apps/*` so browser/Android bundles never
 * eagerly evaluate Tauri IPC internals.
 */
export function createDesktopPlatformAdapter(): PlatformAdapter {
  const runtime = getPlatformRuntimeInfo('desktop');

  const openExternalUrl = async (url: string): Promise<void> => {
    if (!isAllowedExternalUrl(url)) return;
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    try {
      await openUrl(url);
    } catch (err) {
      throw err instanceof Error
        ? err
        : new Error(typeof err === 'string' && err ? err : 'Failed to open external URL.');
    }
  };

  return {
    kind: 'desktop',
    runtime,
    auth: {
      async openExternalAuthUrl(url: string): Promise<void> {
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          throw new Error('Blocked unsupported external authentication URL.');
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          throw new Error('Blocked unsupported external authentication URL.');
        }
        await openExternalUrl(url);
      },
      async closeExternalAuthBrowser(): Promise<void> {
        // System browser tabs cannot be programmatically closed on desktop
      },
      registerNativeOAuthListener(): () => void {
        return () => {};
      },
      async startDesktopLoopback(
        expectedPath: DesktopOAuthPath,
        timeoutMs = 300_000,
      ): Promise<DesktopLoopbackSession> {
        const [{ invoke }, { listen }] = await Promise.all([
          import('@tauri-apps/api/core'),
          import('@tauri-apps/api/event'),
        ]);

        const buffered: DesktopOAuthCallbackPayload[] = [];
        let activeSessionId: string | null = null;
        let settled = false;
        let resolvePromise!: (payload: DesktopOAuthCallbackPayload) => void;
        let rejectPromise!: (err: Error) => void;
        let deliveredEarly: DesktopOAuthCallbackPayload | null = null;

        // AUD-033: Eagerly construct the callback Promise so events arriving
        // before waitForCallback() is invoked never hang.
        const callbackPromise = new Promise<DesktopOAuthCallbackPayload>(
          (resolve, reject) => {
            resolvePromise = resolve;
            rejectPromise = reject;
          },
        );

        const unlisten = await listen<DesktopOAuthCallbackPayload>(
          'oauth-loopback-callback',
          (event) => {
            const payload = event.payload;
            if (!payload) return;
            if (!activeSessionId) {
              buffered.push(payload);
              return;
            }
            if (payload.sessionId !== activeSessionId || settled) {
              return;
            }
            settled = true;
            deliveredEarly = payload;
            unlisten();
            resolvePromise(payload);
          },
        );

        let startInfo: { sessionId: string; port: number; redirectUri: string };
        try {
          const timeoutSecs = Math.max(
            30,
            Math.min(600, Math.round(timeoutMs / 1000)),
          );
          startInfo = await invoke<{
            sessionId: string;
            port: number;
            redirectUri: string;
          }>('oauth_start_loopback', {
            expectedPath,
            timeoutSecs,
          });
        } catch (err) {
          unlisten();
          throw err instanceof Error
            ? err
            : new Error('Failed to start local desktop OAuth callback listener.');
        }

        activeSessionId = startInfo.sessionId;
        const earlyMatch =
          deliveredEarly ?? buffered.find((p) => p.sessionId === activeSessionId);
        if (earlyMatch && !settled) {
          settled = true;
          unlisten();
          resolvePromise(earlyMatch);
        }

        const waitForCallback = (): Promise<DesktopOAuthCallbackPayload> =>
          callbackPromise;

        const cancel = async (): Promise<void> => {
          if (!settled) {
            settled = true;
            unlisten();
            rejectPromise(new Error('OAuth authorization was cancelled.'));
          }
          await invoke('oauth_cancel_loopback', {
            sessionId: startInfo.sessionId,
          }).catch(() => undefined);
        };

        return {
          sessionId: startInfo.sessionId,
          port: startInfo.port,
          redirectUri: startInfo.redirectUri,
          waitForCallback,
          cancel,
        };
      },
    },
    lifecycle: {
      async configureNativeChrome(): Promise<void> {
        // Window title, size, and background surface are managed by tauri.conf.json
      },
      async registerServiceWorkerIfSupported(): Promise<void> {
        // Service Workers are disabled inside Tauri desktop WebViews
      },
      openExternalUrl,
      installExternalLinkHandler(): () => void {
        if (typeof document === 'undefined') {
          return () => {};
        }

        const handleClick = (event: MouseEvent) => {
          if (event.defaultPrevented || event.button !== 0) return;
          const target = event.target;
          if (!(target instanceof Element)) return;

          const anchor = target.closest('a[href]');
          if (!(anchor instanceof HTMLAnchorElement)) return;

          const candidateHref = shouldHandleAsExternalAnchor(anchor);
          if (!candidateHref) return;

          event.preventDefault();
          if (isAllowedExternalUrl(candidateHref)) {
            void openExternalUrl(candidateHref).catch(() => undefined);
          }
        };

        document.addEventListener('click', handleClick, true);
        return () => {
          document.removeEventListener('click', handleClick, true);
        };
      },
      installBeforeCloseHandler(handler: () => Promise<void>): () => void {
        let disposed = false;
        let closing = false;
        let unlistenFn: (() => void) | null = null;

        void import('@tauri-apps/api/window')
          .then(async ({ getCurrentWindow }) => {
            if (disposed) return;
            const appWindow = getCurrentWindow();
            const unlisten = await appWindow.onCloseRequested(async (event) => {
              if (closing) return;
              event.preventDefault();
              closing = true;
              try {
                await handler();
              } catch {
                // Never block window close indefinitely if flush fails
              }
              try {
                let hiddenToTray = false;
                if (appWindow.label === 'main') {
                  try {
                    const { useDesktopSettingsStore } = await import(
                      '@/stores/useDesktopSettingsStore'
                    );
                    if (useDesktopSettingsStore.getState().minimizeToTray) {
                      await appWindow.hide();
                      hiddenToTray = true;
                    }
                  } catch {
                    // Fall back to closing the window if tray hiding fails
                  }
                }
                if (!hiddenToTray) {
                  await appWindow.destroy().catch(() => undefined);
                }
              } finally {
                closing = false;
              }
            });
            if (disposed) {
              unlisten();
            } else {
              unlistenFn = unlisten;
            }
          })
          .catch(() => {
            // Non-fatal in unit-test environments without Tauri window runtime
          });

        return () => {
          disposed = true;
          unlistenFn?.();
          unlistenFn = null;
        };
      },
    },
    notifications: {
      isSupported(): boolean {
        return true;
      },
      async getPermission(): Promise<PlatformNotificationPermission> {
        try {
          const { isPermissionGranted } = await import(
            '@tauri-apps/plugin-notification'
          );
          const granted = await isPermissionGranted();
          return granted ? 'granted' : 'default';
        } catch {
          return 'unsupported';
        }
      },
      async requestPermission(): Promise<PlatformNotificationPermission> {
        try {
          const { isPermissionGranted, requestPermission } = await import(
            '@tauri-apps/plugin-notification'
          );
          if (await isPermissionGranted()) {
            return 'granted';
          }
          const result = await requestPermission();
          return result === 'granted'
            ? 'granted'
            : result === 'denied'
              ? 'denied'
              : 'default';
        } catch {
          return 'unsupported';
        }
      },
      async showNotification(payload): Promise<boolean> {
        try {
          const { isPermissionGranted, sendNotification } = await import(
            '@tauri-apps/plugin-notification'
          );
          if (!(await isPermissionGranted())) {
            return false;
          }
          sendNotification({
            title: payload.title,
            body: payload.body,
            ...(payload.routeOnClick
              ? { extra: { routeOnClick: payload.routeOnClick } }
              : {}),
          });
          return true;
        } catch {
          return false;
        }
      },
      registerClickListener(handler): () => void {
        let disposed = false;
        let unlistenFn: (() => void) | null = null;

        void import('@tauri-apps/plugin-notification')
          .then(async ({ onAction }) => {
            if (disposed) return;
            const listener = await onAction((event) => {
              void import('@tauri-apps/api/window')
                .then(async ({ getCurrentWindow }) => {
                  const appWindow = getCurrentWindow();
                  await appWindow.unminimize().catch(() => undefined);
                  await appWindow.show().catch(() => undefined);
                  await appWindow.setFocus().catch(() => undefined);
                })
                .catch(() => undefined);

              const extra = event.notification?.extra as
                | { routeOnClick?: unknown }
                | undefined;
              const route =
                typeof extra?.routeOnClick === 'string' && extra.routeOnClick
                  ? extra.routeOnClick
                  : '/focus';
              handler(route);
            });

            if (disposed) {
              await listener.unregister().catch(() => undefined);
            } else {
              unlistenFn = () => {
                void listener.unregister().catch(() => undefined);
              };
            }
          })
          .catch(() => {
            // Non-fatal in unit-test environments without Tauri notification plugin
          });

        return () => {
          disposed = true;
          unlistenFn?.();
          unlistenFn = null;
        };
      },
    },
    desktop: {
      async updateTrayState(params): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('desktop_update_tray_state', {
          syncLabel: params.syncLabel,
          focusRunning: params.focusRunning,
        });
      },
      async setWindowBehavior(params): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('desktop_set_window_behavior', {
          minimizeToTray: params.minimizeToTray,
        });
      },
      async openQuickNoteWindow(): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('desktop_open_quick_note');
      },
      async closeCurrentWindow(): Promise<void> {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().close();
      },
      async quitApp(): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('desktop_quit_app');
      },
      async syncGlobalShortcuts(
        config: DesktopShortcutConfig,
      ): Promise<DesktopShortcutBindingResult[]> {
        const { invoke } = await import('@tauri-apps/api/core');
        return invoke<DesktopShortcutBindingResult[]>('desktop_sync_shortcuts', {
          config,
        });
      },
      async getAutostartEnabled(): Promise<boolean> {
        const { isEnabled } = await import('@tauri-apps/plugin-autostart');
        return isEnabled();
      },
      async setAutostartEnabled(enabled: boolean): Promise<void> {
        const { enable, disable } = await import('@tauri-apps/plugin-autostart');
        if (enabled) {
          await enable();
        } else {
          await disable();
        }
      },
      async emitQuickNoteSaved(): Promise<void> {
        const { emit } = await import('@tauri-apps/api/event');
        await emit('desktop-action', { action: 'quick_note_saved' });
      },
      listenDesktopActions(handler): () => void {
        let disposed = false;
        let unlistenFn: (() => void) | null = null;

        void import('@tauri-apps/api/event')
          .then(async ({ listen }) => {
            if (disposed) return;
            const unlisten = await listen<{ action?: string }>(
              'desktop-action',
              (event) => {
                const action = event.payload?.action as
                  | DesktopActionKind
                  | undefined;
                if (action) {
                  void handler(action);
                }
              },
            );
            if (disposed) {
              unlisten();
            } else {
              unlistenFn = unlisten;
            }
          })
          .catch(() => {
            // Ignore in test environments
          });

        return () => {
          disposed = true;
          unlistenFn?.();
          unlistenFn = null;
        };
      },
      async detectToolchains(
        overrides?: LocalToolchainOverrides,
      ): Promise<LocalToolchainInfo[]> {
        const { invoke } = await import('@tauri-apps/api/core');
        return invoke<LocalToolchainInfo[]>('desktop_detect_toolchains', {
          overrides: overrides ?? null,
        });
      },
      async runLocalCode(
        request: LocalCodeRunRequest,
      ): Promise<LocalCodeRunResult> {
        const { invoke } = await import('@tauri-apps/api/core');
        return invoke<LocalCodeRunResult>('desktop_run_local_code', {
          request,
        });
      },
      async cancelLocalCode(runId: string): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('desktop_cancel_code_run', { runId });
      },
      async writeLocalBackup(params): Promise<LocalBackupWriteResult> {
        const { invoke } = await import('@tauri-apps/api/core');
        return invoke<LocalBackupWriteResult>('desktop_write_local_backup', {
          directory: params.directory,
          fileName: params.fileName,
          bytes: Array.from(params.bytes),
          retentionCount: params.retentionCount,
        });
      },
      async listLocalBackups(directory: string): Promise<LocalBackupEntry[]> {
        const { invoke } = await import('@tauri-apps/api/core');
        return invoke<LocalBackupEntry[]>('desktop_list_local_backups', {
          directory,
        });
      },
      async readLocalBackupFile(filePath: string, fileName: string): Promise<File> {
        const { readFile } = await import('@tauri-apps/plugin-fs');
        const bytes = await readFile(filePath);
        return new File([new Uint8Array(bytes)], fileName, {
          type: 'application/zip',
        });
      },
      localWorkspace: {
        async create(rootPath: string, name?: string): Promise<LocalWorkspaceInfo> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalWorkspaceInfo>('local_workspace_create', {
            rootPath,
            name: name ?? null,
          });
        },
        async open(rootPath: string): Promise<LocalWorkspaceInfo> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalWorkspaceInfo>('local_workspace_open', {
            rootPath,
          });
        },
        async close(): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_close');
        },
        async reconcile(): Promise<LocalWorkspaceReconcileSummary> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalWorkspaceReconcileSummary>(
            'local_workspace_reconcile',
          );
        },
        async startWatch(): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_start_watch');
        },
        async stopWatch(): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_stop_watch');
        },
        listenFsEvents(handler): () => void {
          let disposed = false;
          let unlistenFn: (() => void) | null = null;
          void import('@tauri-apps/api/event')
            .then(async ({ listen }) => {
              if (disposed) return;
              const unlisten = await listen<LocalWorkspaceFsEvent>(
                'local-workspace-fs-event',
                (event) => {
                  if (event.payload) {
                    void handler(event.payload);
                  }
                },
              );
              if (disposed) {
                unlisten();
              } else {
                unlistenFn = unlisten;
              }
            })
            .catch(() => undefined);

          return () => {
            disposed = true;
            unlistenFn?.();
            unlistenFn = null;
          };
        },
        async listFolders(): Promise<LocalFolderDto[]> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalFolderDto[]>('local_workspace_list_folders');
        },
        async createFolder(
          name: string,
          parentId?: string | null,
        ): Promise<LocalFolderDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalFolderDto>('local_workspace_create_folder', {
            name,
            parentId: parentId ?? null,
          });
        },
        async renameFolder(
          folderId: string,
          newName: string,
        ): Promise<LocalFolderDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalFolderDto>('local_workspace_rename_folder', {
            folderId,
            newName,
          });
        },
        async deleteFolder(
          folderId: string,
          mode: 'delete_all' | 'move_to_root',
        ): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_delete_folder', { folderId, mode });
        },
        async setFolderSkill(
          folderId: string,
          skillId: string | null,
        ): Promise<LocalFolderDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalFolderDto>('local_workspace_set_folder_skill', {
            folderId,
            skillId,
          });
        },
        async listNotes(): Promise<LocalNoteDto[]> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalNoteDto[]>('local_workspace_list_notes');
        },
        async getNote(noteId: string): Promise<LocalNoteDto | null> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalNoteDto | null>('local_workspace_get_note', {
            noteId,
          });
        },
        async createNote(input: LocalCreateNoteInput): Promise<LocalNoteDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalNoteDto>('local_workspace_create_note', {
            input,
          });
        },
        async updateNoteContent(
          noteId: string,
          content: string,
          options?: { readonly expectedHash?: string; readonly force?: boolean },
        ): Promise<LocalNoteUpdateResult> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalNoteUpdateResult>(
            'local_workspace_update_note_content',
            {
              noteId,
              content,
              expectedHash: options?.expectedHash ?? null,
              force: options?.force ?? false,
            },
          );
        },
        async renameNote(
          noteId: string,
          newTitle: string,
        ): Promise<LocalNoteDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalNoteDto>('local_workspace_rename_note', {
            noteId,
            newTitle,
          });
        },
        async moveNote(
          noteId: string,
          targetFolderId: string | null,
        ): Promise<LocalNoteDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalNoteDto>('local_workspace_move_note', {
            noteId,
            targetFolderId,
          });
        },
        async updateNoteMeta(
          noteId: string,
          patch: { readonly isFavorite?: boolean; readonly language?: string },
        ): Promise<LocalNoteDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalNoteDto>('local_workspace_update_note_meta', {
            noteId,
            isFavorite: patch.isFavorite ?? null,
            language: patch.language ?? null,
          });
        },
        async deleteNote(noteId: string): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_delete_note', { noteId });
        },
        async saveAttachment(params): Promise<LocalAttachmentMetaDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalAttachmentMetaDto>(
            'local_workspace_save_attachment',
            {
              noteId: params.noteId,
              fileName: params.fileName,
              mimeType: params.mimeType,
              base64Data: params.base64Data,
            },
          );
        },
        async getAttachment(
          attachmentId: string,
        ): Promise<LocalAttachmentDataDto | null> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalAttachmentDataDto | null>(
            'local_workspace_get_attachment',
            { attachmentId },
          );
        },
        async listAttachmentsForNote(
          noteId: string,
        ): Promise<LocalAttachmentMetaDto[]> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<LocalAttachmentMetaDto[]>(
            'local_workspace_list_attachments_for_note',
            { noteId },
          );
        },
        async deleteAttachment(attachmentId: string): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_delete_attachment', { attachmentId });
        },
        async listEntities(
          table: LocalWorkspaceEntityTable,
        ): Promise<string[]> {
          const { invoke } = await import('@tauri-apps/api/core');
          return invoke<string[]>('local_workspace_list_entities', { table });
        },
        async upsertEntity(params): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_upsert_entity', {
            table: params.table,
            id: params.id,
            parentId: params.parentId ?? null,
            updatedAt: params.updatedAt,
            payloadJson: params.payloadJson,
          });
        },
        async deleteEntity(
          table: LocalWorkspaceEntityTable,
          id: string,
        ): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('local_workspace_delete_entity', { table, id });
        },
      },
      localAssets: {
        async getDefaultDir(): Promise<string> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            return await invoke<string>('local_assets_get_default_dir');
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to resolve local assets directory.');
          }
        },
        async importFile(params): Promise<LocalAssetFileMetaDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            return await invoke<LocalAssetFileMetaDto>('local_assets_import_file', {
              rootDir: params.rootDir,
              sourcePath: params.sourcePath,
              targetSubdir: params.targetSubdir,
              suggestedName: params.suggestedName ?? null,
            });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to import local asset file.');
          }
        },
        async saveBytes(params): Promise<LocalAssetFileMetaDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            return await invoke<LocalAssetFileMetaDto>('local_assets_save_bytes', {
              rootDir: params.rootDir,
              targetSubdir: params.targetSubdir,
              fileName: params.fileName,
              bytes: Array.from(params.bytes),
            });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to save local asset.');
          }
        },
        async readBytes(params): Promise<Uint8Array> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            const raw = await invoke<ArrayBuffer | Uint8Array | number[]>(
              'local_assets_read_bytes',
              {
                rootDir: params.rootDir,
                relativePath: params.relativePath,
                maxBytes: params.maxBytes ?? null,
              },
            );
            if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
            if (raw instanceof Uint8Array) return raw;
            return new Uint8Array(raw);
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to read local asset.');
          }
        },
        async statBatch(rootDir, relativePaths): Promise<LocalAssetStatDto[]> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            return await invoke<LocalAssetStatDto[]>('local_assets_stat_batch', {
              rootDir,
              relativePaths: [...relativePaths],
            });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to verify local assets.');
          }
        },
        async scanDirectory(rootDir): Promise<LocalAssetScanResultDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            return await invoke<LocalAssetScanResultDto>('local_assets_scan_directory', {
              rootDir,
            });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to scan local asset directory.');
          }
        },
        async writeManifest(rootDir, manifestJson): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            await invoke('local_assets_write_manifest', { rootDir, manifestJson });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to write asset manifest.');
          }
        },
        async rename(params): Promise<LocalAssetFileMetaDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            return await invoke<LocalAssetFileMetaDto>('local_assets_rename', {
              rootDir: params.rootDir,
              oldRelativePath: params.oldRelativePath,
              newFileName: params.newFileName,
            });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to rename local asset.');
          }
        },
        async delete(rootDir, relativePath): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            await invoke('local_assets_delete', { rootDir, relativePath });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to delete local asset.');
          }
        },
        async openExternal(rootDir, relativePath): Promise<void> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            await invoke('local_assets_open_external', { rootDir, relativePath });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to open local asset.');
          }
        },
        async backupDirectory(
          rootDir,
          destDir,
        ): Promise<LocalAssetBackupResultDto> {
          const { invoke } = await import('@tauri-apps/api/core');
          try {
            return await invoke<LocalAssetBackupResultDto>('local_assets_backup_directory', {
              rootDir,
              destDir,
            });
          } catch (err) {
            throw err instanceof Error
              ? err
              : new Error(typeof err === 'string' && err ? err : 'Failed to back up local asset directory.');
          }
        },
      },
    },
    filesystem: {
      async saveFile(options: SaveFileOptions): Promise<SaveFileResult> {
        const [{ save }, { writeFile }] = await Promise.all([
          import('@tauri-apps/plugin-dialog'),
          import('@tauri-apps/plugin-fs'),
        ]);

        const extMatch = /\.([A-Za-z0-9]+)$/.exec(options.defaultFileName);
        const defaultExt = extMatch?.[1]?.toLowerCase();
        const targetPath = await save({
          defaultPath: options.defaultFileName,
          filters: options.filters
            ? options.filters.map((f) => ({
                name: f.name,
                extensions: [...f.extensions],
              }))
            : defaultExt
              ? [{ name: `${defaultExt.toUpperCase()} File`, extensions: [defaultExt] }]
              : undefined,
        });

        if (!targetPath) {
          return { saved: false };
        }

        let bytes: Uint8Array;
        if (options.data instanceof Blob) {
          bytes = new Uint8Array(await options.data.arrayBuffer());
        } else if (typeof options.data === 'string') {
          bytes = new TextEncoder().encode(options.data);
        } else {
          bytes = new Uint8Array(options.data);
        }

        await writeFile(targetPath, bytes);
        return { saved: true, path: targetPath };
      },

      async pickFiles(options): Promise<File[]> {
        const [{ open }, { readFile }] = await Promise.all([
          import('@tauri-apps/plugin-dialog'),
          import('@tauri-apps/plugin-fs'),
        ]);

        const selected = await open({
          multiple: options?.multiple ?? true,
          directory: false,
          filters: options?.extensions?.length
            ? [
                {
                  name: options.filterName ?? 'Supported Files',
                  extensions: [...options.extensions],
                },
              ]
            : undefined,
        });

        if (!selected) return [];
        const paths = Array.isArray(selected) ? selected : [selected];
        const files: File[] = [];

        for (const filePath of paths) {
          const bytes = await readFile(filePath);
          const name = filePath.split(/[/\\]/).pop() ?? 'imported-file';
          files.push(new File([new Uint8Array(bytes)], name));
        }

        return files;
      },

      async pickDirectoryFiles(): Promise<File[] | null> {
        const [{ open }, { readDir, readFile }] = await Promise.all([
          import('@tauri-apps/plugin-dialog'),
          import('@tauri-apps/plugin-fs'),
        ]);

        const selected = await open({
          multiple: false,
          directory: true,
        });
        if (!selected || Array.isArray(selected)) {
          return null;
        }

        const rootName = selected.split(/[/\\]/).filter(Boolean).pop() ?? 'import';
        const collected: File[] = [];
        const MAX_DEPTH = 8;
        const MAX_FILES = 500;
        const SKIP_DIRS = new Set(['.git', 'node_modules', 'target', 'dist']);

        const walk = async (
          dirPath: string,
          relSegments: string[],
          depth: number,
        ): Promise<void> => {
          if (depth > MAX_DEPTH || collected.length >= MAX_FILES) return;
          const entries = await readDir(dirPath);
          for (const entry of entries) {
            if (collected.length >= MAX_FILES) break;
            const entryName = entry.name;
            if (!entryName) continue;
            const sep = dirPath.includes('\\') ? '\\' : '/';
            const childPath = dirPath.endsWith(sep)
              ? `${dirPath}${entryName}`
              : `${dirPath}${sep}${entryName}`;

            if (entry.isDirectory) {
              if (!SKIP_DIRS.has(entryName)) {
                await walk(childPath, [...relSegments, entryName], depth + 1);
              }
              continue;
            }

            if (entry.isFile) {
              const bytes = await readFile(childPath);
              const file = new File([new Uint8Array(bytes)], entryName);
              const relPath = [rootName, ...relSegments, entryName].join('/');
              Object.defineProperty(file, 'webkitRelativePath', {
                value: relPath,
                configurable: true,
              });
              collected.push(file);
            }
          }
        };

        await walk(selected, [], 0);
        return collected;
      },

      async pickFilePaths(options): Promise<string[]> {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const selected = await open({
          multiple: options?.multiple ?? true,
          directory: false,
          ...(options?.title ? { title: options.title } : {}),
        });
        if (!selected) return [];
        return Array.isArray(selected) ? selected : [selected];
      },

      async pickDirectoryPath(title?: string): Promise<string | null> {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const selected = await open({
          multiple: false,
          directory: true,
          ...(title ? { title } : {}),
        });
        if (!selected || Array.isArray(selected)) return null;
        return selected;
      },

      async writeDirectoryEntries(directoryPath, entries): Promise<number> {
        const { mkdir, writeFile } = await import('@tauri-apps/plugin-fs');
        const sep = directoryPath.includes('\\') ? '\\' : '/';
        let count = 0;

        for (const entry of entries) {
          // AUD-033: Split on both '/' and '\\' and reject drive-letter / traversal segments.
          const rawParts = entry.relativePath
            .split(/[/\\]+/)
            .map((p) => p.trim())
            .filter(Boolean);
          if (rawParts.some((p) => p === '..' || p.includes(':') || p.includes('\0'))) {
            continue;
          }
          const safeParts = rawParts.filter((p) => p !== '.');
          if (safeParts.length === 0) continue;

          if (safeParts.length > 1) {
            const parentDir = `${directoryPath}${sep}${safeParts
              .slice(0, -1)
              .join(sep)}`;
            await mkdir(parentDir, { recursive: true });
          }

          const targetPath = `${directoryPath}${sep}${safeParts.join(sep)}`;
          await writeFile(targetPath, entry.data);
          count += 1;
        }
        return count;
      },

      async openAttachmentWithSystemApp(
        fileName: string,
        data: Blob,
      ): Promise<string> {
        const { invoke } = await import('@tauri-apps/api/core');
        const bytes = Array.from(new Uint8Array(await data.arrayBuffer()));
        return invoke<string>('desktop_open_attachment_temp', {
          fileName,
          bytes,
        });
      },

      async openInExternalEditor(
        directoryPath: string,
        editor: 'system' | 'vscode',
      ): Promise<void> {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('desktop_open_in_external_editor', {
          directoryPath,
          editor,
        });
      },
    },
  };
}
