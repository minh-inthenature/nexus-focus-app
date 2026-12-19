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
