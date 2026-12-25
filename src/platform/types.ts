export type PlatformKind = 'web' | 'android' | 'desktop';

export type DesktopOAuthPath =
  | '/auth/callback'
  | '/auth/google-drive/callback'
  | '/auth/google-calendar/callback';

export interface DesktopOAuthCallbackPayload {
  readonly sessionId: string;
  readonly path: string;
  readonly code: string | null;
  readonly state: string | null;
  readonly error: string | null;
  readonly errorDescription: string | null;
}

export interface DesktopLoopbackSession {
  readonly sessionId: string;
  readonly port: number;
  readonly redirectUri: string;
  waitForCallback(): Promise<DesktopOAuthCallbackPayload>;
  cancel(): Promise<void>;
}

export interface PlatformRuntimeInfo {
  readonly kind: PlatformKind;
  readonly isDesktop: boolean;
  readonly isAndroid: boolean;
  readonly isWeb: boolean;
  readonly supportsServiceWorker: boolean;
}

export interface AuthPlatformAdapter {
  openExternalAuthUrl(url: string): Promise<void>;
  closeExternalAuthBrowser(): Promise<void>;
  registerNativeOAuthListener(
    onCallbackUrl: (url: string) => void | Promise<void>,
  ): () => void;
  startDesktopLoopback?(
    expectedPath: DesktopOAuthPath,
    timeoutMs?: number,
  ): Promise<DesktopLoopbackSession>;
}

export interface LifecyclePlatformAdapter {
  configureNativeChrome(): Promise<void>;
  registerServiceWorkerIfSupported(): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  installExternalLinkHandler(): () => void;
  installBeforeCloseHandler(handler: () => Promise<void>): () => void;
}

export type PlatformNotificationPermission =
  | 'granted'
  | 'denied'
  | 'default'
  | 'unsupported';

export interface NotificationPlatformAdapter {
  isSupported(): boolean;
  getPermission(): Promise<PlatformNotificationPermission>;
  requestPermission(): Promise<PlatformNotificationPermission>;
  showNotification(payload: {
    readonly title: string;
    readonly body: string;
    readonly routeOnClick?: string;
  }): Promise<boolean>;
  scheduleNotification?(payload: {
    readonly id: number;
    readonly title: string;
    readonly body: string;
    readonly atMs: number;
    readonly routeOnClick?: string;
  }): Promise<boolean>;
  cancelScheduledNotification?(id: number): Promise<void>;
  registerClickListener?(handler: (route: string) => void): () => void;
}

export interface SaveFileOptions {
  readonly defaultFileName: string;
  readonly data: Blob | Uint8Array | string;
  readonly mimeType?: string;
  readonly filters?: ReadonlyArray<{
    readonly name: string;
    readonly extensions: readonly string[];
  }>;
}

export interface SaveFileResult {
  readonly saved: boolean;
  readonly path?: string;
}

export interface FilesystemPlatformAdapter {
  saveFile(options: SaveFileOptions): Promise<SaveFileResult>;
  pickFiles(options?: {
    readonly multiple?: boolean;
    readonly extensions?: readonly string[];
    readonly filterName?: string;
  }): Promise<File[]>;
  pickFilePaths?(options?: {
    readonly title?: string;
    readonly multiple?: boolean;
  }): Promise<string[]>;
  pickDirectoryFiles(): Promise<File[] | null>;
  pickDirectoryPath(title?: string): Promise<string | null>;
  writeDirectoryEntries?(
    directoryPath: string,
    entries: ReadonlyArray<{
      readonly relativePath: string;
      readonly data: Uint8Array;
    }>,
  ): Promise<number>;
  openAttachmentWithSystemApp?(
    fileName: string,
    data: Blob,
  ): Promise<string>;
  openInExternalEditor?(
    directoryPath: string,
    editor: 'system' | 'vscode',
  ): Promise<void>;
}

export type LocalDesktopLanguage = 'c' | 'cpp' | 'python';

export interface LocalToolchainOverrides {
  readonly cCompiler?: string;
  readonly cppCompiler?: string;
  readonly pythonPath?: string;
}

export interface LocalToolchainInfo {
  readonly language: LocalDesktopLanguage;
  readonly available: boolean;
  readonly executable: string | null;
  readonly version: string | null;
}

export interface LocalCodeRunRequest {
  readonly runId: string;
  readonly language: LocalDesktopLanguage;
  readonly code: string;
  readonly stdin?: string;
  readonly timeoutMs?: number;
  readonly overrides?: LocalToolchainOverrides;
}

export interface LocalCodeRunResult {
  readonly ok: boolean;
  readonly stage: 'compile' | 'run' | 'network';
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly signal?: string | null;
  readonly durationMs: number;
  readonly languageVersion?: string | null;
  readonly error?: string | null;
}

export interface LocalBackupEntry {
  readonly fileName: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly modifiedMs: number;
}

export interface LocalBackupWriteResult {
  readonly writtenPath: string;
  readonly prunedCount: number;
}

export type DesktopShortcutAction =
  | 'openNexus'
  | 'quickNote'
  | 'toggleFocus'
  | 'globalSearch';

export interface DesktopShortcutConfig {
  readonly openNexus?: string | null;
  readonly quickNote?: string | null;
  readonly toggleFocus?: string | null;
  readonly globalSearch?: string | null;
}

export interface DesktopShortcutBindingResult {
  readonly action: DesktopShortcutAction;
  readonly accelerator: string;
  readonly ok: boolean;
  readonly error: string | null;
}

export type DesktopActionKind =
  | 'toggle_focus'
  | 'open_search'
  | 'quick_note_saved'
  | 'request_quit';

export type LocalWorkspaceEntityTable =
  | 'tasks'
  | 'calendar_events'
  | 'habits'
  | 'habit_logs'
  | 'focus_sessions'
  | 'skills'
  | 'skill_topics';

export interface LocalWorkspaceInfo {
  readonly id: string;
  readonly name: string;
  readonly rootPath: string;
  readonly schemaVersion: number;
  readonly createdAt: string;
  readonly noteCount: number;
  readonly folderCount: number;
}

export interface LocalWorkspaceReconcileSummary {
  readonly addedFolders: number;
  readonly removedFolders: number;
  readonly addedNotes: number;
  readonly updatedNotes: number;
  readonly removedNotes: number;
}

export interface LocalFolderDto {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly relPath: string;
  readonly skillId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LocalNoteDto {
  readonly id: string;
  readonly folderId: string | null;
  readonly relPath: string;
  readonly title: string;
  readonly content: string;
  readonly type: 'markdown' | 'code' | 'canvas' | 'text';
  readonly language: string | null;
  readonly isFavorite: boolean;
  readonly isDaily: boolean;
  readonly dailyDate: string | null;
  readonly revision: number;
  readonly mtimeMs: number;
  readonly contentHash: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface LocalCreateNoteInput {
  readonly folderId: string | null;
  readonly title: string;
  readonly content: string;
  readonly type?: 'markdown' | 'code' | 'canvas' | 'text';
  readonly language?: string | null;
  readonly isDaily?: boolean;
  readonly dailyDate?: string | null;
}

export interface LocalNoteUpdateResult {
  readonly status: 'ok' | 'conflict';
  readonly note: LocalNoteDto;
  readonly diskContent: string | null;
  readonly diskHash: string | null;
  readonly diskMtimeMs: number | null;
}

export interface LocalAttachmentMetaDto {
  readonly id: string;
  readonly noteId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly relPath: string;
  readonly createdAt: string;
}

export interface LocalAttachmentDataDto {
  readonly meta: LocalAttachmentMetaDto;
  readonly base64Data: string;
}

export interface LocalWorkspaceFsEvent {
  readonly workspaceId: string;
  readonly kind: string;
  readonly paths: readonly string[];
}

export interface LocalWorkspaceAdapter {
  create(rootPath: string, name?: string): Promise<LocalWorkspaceInfo>;
  open(rootPath: string): Promise<LocalWorkspaceInfo>;
  close(): Promise<void>;
  reconcile(): Promise<LocalWorkspaceReconcileSummary>;
  startWatch(): Promise<void>;
  stopWatch(): Promise<void>;
  listenFsEvents(
    handler: (event: LocalWorkspaceFsEvent) => void | Promise<void>,
  ): () => void;
  listFolders(): Promise<LocalFolderDto[]>;
  createFolder(name: string, parentId?: string | null): Promise<LocalFolderDto>;
  renameFolder(folderId: string, newName: string): Promise<LocalFolderDto>;
  deleteFolder(
    folderId: string,
    mode: 'delete_all' | 'move_to_root',
  ): Promise<void>;
  setFolderSkill(
    folderId: string,
    skillId: string | null,
  ): Promise<LocalFolderDto>;
  listNotes(): Promise<LocalNoteDto[]>;
  getNote(noteId: string): Promise<LocalNoteDto | null>;
  createNote(input: LocalCreateNoteInput): Promise<LocalNoteDto>;
  updateNoteContent(
    noteId: string,
    content: string,
    options?: { readonly expectedHash?: string; readonly force?: boolean },
  ): Promise<LocalNoteUpdateResult>;
  renameNote(noteId: string, newTitle: string): Promise<LocalNoteDto>;
  moveNote(
    noteId: string,
    targetFolderId: string | null,
  ): Promise<LocalNoteDto>;
  updateNoteMeta(
    noteId: string,
    patch: { readonly isFavorite?: boolean; readonly language?: string },
  ): Promise<LocalNoteDto>;
  deleteNote(noteId: string): Promise<void>;
  saveAttachment(params: {
    readonly noteId: string;
    readonly fileName: string;
    readonly mimeType: string;
    readonly base64Data: string;
  }): Promise<LocalAttachmentMetaDto>;
  getAttachment(attachmentId: string): Promise<LocalAttachmentDataDto | null>;
  listAttachmentsForNote(noteId: string): Promise<LocalAttachmentMetaDto[]>;
  deleteAttachment(attachmentId: string): Promise<void>;
  listEntities(table: LocalWorkspaceEntityTable): Promise<string[]>;
  upsertEntity(params: {
    readonly table: LocalWorkspaceEntityTable;
    readonly id: string;
    readonly parentId?: string | null;
    readonly updatedAt: string;
    readonly payloadJson: string;
  }): Promise<void>;
  deleteEntity(table: LocalWorkspaceEntityTable, id: string): Promise<void>;
}

export interface LocalAssetFileMetaDto {
  readonly relativePath: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly modifiedAt: string;
}

export interface LocalAssetStatDto {
  readonly relativePath: string;
  readonly exists: boolean;
  readonly sizeBytes: number;
  readonly modifiedAt: string | null;
}

export interface LocalAssetScanResultDto {
  readonly files: LocalAssetFileMetaDto[];
  readonly manifestJson: string | null;
}

export interface LocalAssetBackupResultDto {
  readonly backupPath: string;
  readonly fileCount: number;
  readonly totalBytes: number;
}

export interface DesktopLocalAssetsAdapter {
  getDefaultDir(): Promise<string>;
  importFile(params: {
    readonly rootDir: string;
    readonly sourcePath: string;
    readonly targetSubdir: string;
    readonly suggestedName?: string;
  }): Promise<LocalAssetFileMetaDto>;
  saveBytes(params: {
    readonly rootDir: string;
    readonly targetSubdir: string;
    readonly fileName: string;
    readonly bytes: Uint8Array;
  }): Promise<LocalAssetFileMetaDto>;
  readBytes(params: {
    readonly rootDir: string;
    readonly relativePath: string;
    readonly maxBytes?: number;
  }): Promise<Uint8Array>;
  statBatch(
    rootDir: string,
    relativePaths: readonly string[],
  ): Promise<LocalAssetStatDto[]>;
  scanDirectory(rootDir: string): Promise<LocalAssetScanResultDto>;
  writeManifest(rootDir: string, manifestJson: string): Promise<void>;
  rename(params: {
    readonly rootDir: string;
    readonly oldRelativePath: string;
    readonly newFileName: string;
  }): Promise<LocalAssetFileMetaDto>;
  delete(rootDir: string, relativePath: string): Promise<void>;
  openExternal(rootDir: string, relativePath: string): Promise<void>;
  backupDirectory(
    rootDir: string,
    destDir: string,
  ): Promise<LocalAssetBackupResultDto>;
}

export interface DesktopNativeAdapter {
  updateTrayState(params: {
    readonly syncLabel: string;
    readonly focusRunning: boolean;
  }): Promise<void>;
  setWindowBehavior(params: { readonly minimizeToTray: boolean }): Promise<void>;
  openQuickNoteWindow(): Promise<void>;
  closeCurrentWindow(): Promise<void>;
  quitApp(): Promise<void>;
  syncGlobalShortcuts(
    config: DesktopShortcutConfig,
  ): Promise<DesktopShortcutBindingResult[]>;
  getAutostartEnabled(): Promise<boolean>;
  setAutostartEnabled(enabled: boolean): Promise<void>;
  emitQuickNoteSaved(): Promise<void>;
  listenDesktopActions(
    handler: (action: DesktopActionKind) => void | Promise<void>,
  ): () => void;
  detectToolchains(
    overrides?: LocalToolchainOverrides,
  ): Promise<LocalToolchainInfo[]>;
  runLocalCode(request: LocalCodeRunRequest): Promise<LocalCodeRunResult>;
  cancelLocalCode(runId: string): Promise<void>;
  writeLocalBackup(params: {
    readonly directory: string;
    readonly fileName: string;
    readonly bytes: Uint8Array;
    readonly retentionCount: number;
  }): Promise<LocalBackupWriteResult>;
  listLocalBackups(directory: string): Promise<LocalBackupEntry[]>;
  readLocalBackupFile(filePath: string, fileName: string): Promise<File>;
  readonly localWorkspace?: LocalWorkspaceAdapter;
  readonly localAssets?: DesktopLocalAssetsAdapter;
}

export interface PlatformAdapter {
  readonly kind: PlatformKind;
  readonly runtime: PlatformRuntimeInfo;
  readonly auth: AuthPlatformAdapter;
  readonly lifecycle: LifecyclePlatformAdapter;
  readonly notifications: NotificationPlatformAdapter;
  readonly filesystem: FilesystemPlatformAdapter;
  readonly desktop?: DesktopNativeAdapter;
}
