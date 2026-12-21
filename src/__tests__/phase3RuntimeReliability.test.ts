import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Phase 3 runtime reliability regressions', () => {
  it('AUD-011: runs Tauri code runner and toolchain detection off the async executor with capped async stdin', () => {
    const codeRunner = readRepoFile('src-tauri/src/code_runner.rs');
    expect(codeRunner).toContain('const MAX_STDIN_BYTES: usize = 1024 * 1024;');
    expect(codeRunner).toContain('pub async fn desktop_detect_toolchains(');
    expect(codeRunner).toContain('pub async fn desktop_run_local_code(');
    expect(codeRunner).toContain('tauri::async_runtime::spawn_blocking');
    expect(codeRunner).toContain('Uuid::new_v4().simple()');
    expect(codeRunner).toContain('std::thread::spawn(move ||');
    expect(codeRunner).not.toContain('static RUN_SEQ:');
  });

  it('AUD-016: gates Cloud boot effects on pendingInitialRestore and hides main window to tray when enabled', () => {
    const workspaceStore = readRepoFile('src/stores/useWorkspaceStore.ts');
    expect(workspaceStore).toContain('readonly pendingInitialRestore: boolean;');
    expect(workspaceStore).toContain(
      'pendingInitialRestore: getPlatform().runtime.isDesktop,',
    );
    expect(workspaceStore).toContain(
      'set({ isRestoring: false, pendingInitialRestore: false });',
    );

    const appProviders = readRepoFile('src/app/providers/AppProviders.tsx');
    expect(appProviders).toContain(
      "window.location.pathname === '/quick-note'",
    );
    expect(appProviders).toContain(
      'if (isQuickNoteWindow || pendingInitialRestore)',
    );

    const desktop = readRepoFile('src/platform/desktop.ts');
    expect(desktop).toContain("appWindow.label === 'main'");
    expect(desktop).toContain('useDesktopSettingsStore.getState().minimizeToTray');
    expect(desktop).toContain('await appWindow.hide();');
    expect(desktop).toContain('closing = false;');
  });

  it('AUD-035: adds route errorElement, deduplicates AuthCallbackPage redirects, and hardens OAuthConsentPage', () => {
    const router = readRepoFile('src/app/router.tsx');
    expect(router).toContain('errorElement: <RouteErrorFallback />');
    expect(router).toContain('function RouteErrorFallback()');

    const authCallback = readRepoFile('src/features/auth/AuthCallbackPage.tsx');
    expect(
      authCallback.match(/nexus_post_login_redirect/g)?.length ?? 0,
    ).toBeLessThanOrEqual(2);
    expect(authCallback).toContain(
      'window.history.replaceState({}, \'\', window.location.pathname);',
    );

    const consent = readRepoFile('src/features/auth/OAuthConsentPage.tsx');
    expect(consent).toContain('function isSafeHttpRedirect(rawUrl: string)');
    expect(consent).toContain('if (!isSafeHttpRedirect(data.redirect_url))');
    expect(consent).toContain(
      'if (!isSafeHttpRedirect(result.data.redirect_url))',
    );
    expect(consent).toContain('finally {');
    expect(consent).toContain('setLoading(false);');
    expect(consent).toContain('break-all text-right font-mono');
  });

  it('AUD-036: scopes async asset writes to targetScopeKey and clears folder selection when last folder is deleted', () => {
    const localAssets = readRepoFile('src/stores/useLocalAssetsStore.ts');
    expect(localAssets).toContain('targetScopeKey?: string,');
    expect(localAssets).toContain('scopeKey === state.activeScopeKey');
    expect(localAssets).toContain('writeBucket({ rootDir: defaultDir }, scopeKey);');
    expect(localAssets).toContain('writeBucket({ assets: nextAssets }, scopeKey);');

    const notesStore = readRepoFile('src/features/notes/stores/useNotesStore.ts');
    expect(notesStore).not.toContain('if (isolated && folders.length > 0 && !isolatedExists)');
    expect(notesStore).not.toContain('if (currentFolder && folders.length > 0 && !currentFolderExists)');
    expect(notesStore).toContain('isolatedFolderId: !isolatedExists ? null : isolated,');
    expect(notesStore).toContain('currentFolderId: !currentFolderExists ? null : currentFolder,');
  });

  it('AUD-037: guards AI streaming cleanup, resizes by longest edge, and checks notification category before marking notified', () => {
    const quickChat = readRepoFile(
      'src/features/ai-chat/components/QuickAiChatWidget.tsx',
    );
    expect(quickChat).toMatch(
      /if \(abortControllerRef\.current === controller\) \{\s*abortControllerRef\.current = null;\s*setToolActivity\(null\);\s*setStreaming\(false\);\s*\}/,
    );
    expect(quickChat).toContain('if (!pendingAiPrompt || streaming) return;');

    const imageResize = readRepoFile('src/features/ai-chat/utils/imageResize.ts');
    expect(imageResize).toContain('const maxDim = Math.max(srcWidth, srcHeight);');
    expect(imageResize).toContain("canvas.toDataURL('image/jpeg', 0.85)");

    const scheduler = readRepoFile('src/hooks/useNotificationScheduler.ts');
    expect(scheduler).toContain('isDesktopLocalWorkspace');
    expect(scheduler).toContain(
      "isNotificationCategoryEnabled('tasks') && !hasBeenNotified(key, nowMs)",
    );
    expect(scheduler).toContain(
      "isNotificationCategoryEnabled('calendar') && !hasBeenNotified(key, nowMs)",
    );
    expect(scheduler).toContain(
      "isNotificationCategoryEnabled('habits') && !hasBeenNotified(habitKey, nowMs)",
    );
    expect(scheduler).toContain(
      "isNotificationCategoryEnabled('syncErrors') && !hasBeenNotified(syncKey, nowMs)",
    );
  });
});
