import { createAndroidPlatformAdapter } from './android';
import { createDesktopPlatformAdapter } from './desktop';
import { detectPlatformKind } from './runtime';
import type { PlatformAdapter } from './types';
import { createWebPlatformAdapter } from './web';

let cachedPlatform: PlatformAdapter | null = null;

/**
 * Returns the active runtime `PlatformAdapter` singleton (`desktop`, `android`, or `web`).
 */
export function getPlatform(): PlatformAdapter {
  if (cachedPlatform) {
    return cachedPlatform;
  }

  const kind = detectPlatformKind();
  if (kind === 'desktop') {
    cachedPlatform = createDesktopPlatformAdapter();
  } else if (kind === 'android') {
    cachedPlatform = createAndroidPlatformAdapter();
  } else {
    cachedPlatform = createWebPlatformAdapter();
  }

  return cachedPlatform;
}

/**
 * Clears the cached platform singleton (intended for unit tests only).
 */
export function resetPlatformForTests(): void {
  cachedPlatform = null;
}

export {
  detectPlatformKind,
  getPlatformRuntimeInfo,
  isAllowedExternalUrl,
  isTauriDesktop,
} from './runtime';
export type {
  AuthPlatformAdapter,
  DesktopActionKind,
  DesktopLoopbackSession,
  DesktopNativeAdapter,
  DesktopOAuthCallbackPayload,
  DesktopOAuthPath,
  DesktopShortcutAction,
  DesktopShortcutBindingResult,
  DesktopShortcutConfig,
  FilesystemPlatformAdapter,
  LifecyclePlatformAdapter,
  LocalAttachmentDataDto,
  LocalAttachmentMetaDto,
  LocalBackupEntry,
  LocalBackupWriteResult,
  LocalCodeRunRequest,
  LocalCodeRunResult,
  LocalCreateNoteInput,
  LocalDesktopLanguage,
  LocalFolderDto,
  LocalNoteDto,
  LocalNoteUpdateResult,
  LocalToolchainInfo,
  LocalToolchainOverrides,
  LocalWorkspaceAdapter,
  LocalWorkspaceEntityTable,
  LocalWorkspaceFsEvent,
  LocalWorkspaceInfo,
  LocalWorkspaceReconcileSummary,
  NotificationPlatformAdapter,
  PlatformAdapter,
  PlatformKind,
  PlatformNotificationPermission,
  PlatformRuntimeInfo,
  SaveFileOptions,
  SaveFileResult,
} from './types';
