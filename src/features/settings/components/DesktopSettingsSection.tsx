import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  BellRing,
  Cloud,
  Code2,
  FolderOpen,
  FolderPlus,
  HardDrive,
  HardDriveDownload,
  Keyboard,
  Laptop,
  Monitor,
  Power,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import {
  getPlatform,
  type DesktopShortcutAction,
  type LocalBackupEntry,
  type LocalToolchainInfo,
} from '@/platform';
import {
  exportVaultToFolder,
  inspectBackupArchive,
  listFolders,
  restoreBackupArchive,
  runLocalAutoBackupNow,
  type BackupRestoreMode,
  type FolderRecord,
  type ParsedBackupInspection,
} from '@/services';
import {
  useDesktopSettingsStore,
  type AutoBackupSchedule,
  type NotificationCategory,
} from '@/stores/useDesktopSettingsStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { cn } from '@/utils/cn';

const SHORTCUT_FIELDS: readonly {
  readonly action: DesktopShortcutAction;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    action: 'openNexus',
    label: 'Open / Focus Nexus',
    description: 'Restore and focus the main Nexus window from anywhere.',
  },
  {
    action: 'quickNote',
    label: 'Open Quick Note',
    description: 'Launch the lightweight Quick Note capture window.',
  },
  {
    action: 'toggleFocus',
    label: 'Start / Pause Focus Timer',
    description: 'Toggle the active Focus session timer.',
  },
  {
    action: 'globalSearch',
    label: 'Open Global Search',
    description: 'Focus Nexus and open the Command Palette.',
  },
];

const NOTIFICATION_CATEGORY_FIELDS: readonly {
  readonly key: NotificationCategory;
  readonly label: string;
}[] = [
  { key: 'tasks', label: 'Task deadlines' },
  { key: 'calendar', label: 'Calendar reminders' },
  { key: 'focus', label: 'Focus session completion' },
  { key: 'habits', label: 'Daily habit reminders' },
  { key: 'syncErrors', label: 'Important sync failures' },
];

function SettingsSwitch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer',
        checked ? 'border-primary bg-primary' : 'border-border bg-muted',
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 rounded-full bg-background shadow-sm transition-transform',
          checked ? 'translate-x-6' : 'translate-x-1',
        )}
      />
    </button>
  );
}

/**
 * Desktop-only settings panel rendered exclusively inside the Tauri 2 runtime.
 * Hidden automatically on Web/PWA and Capacitor Android.
 */
export function DesktopSettingsSection() {
  const platform = getPlatform();
  const launchAtStartup = useDesktopSettingsStore((s) => s.launchAtStartup);
  const minimizeToTray = useDesktopSettingsStore((s) => s.minimizeToTray);
  const rememberWindowState = useDesktopSettingsStore(
    (s) => s.rememberWindowState,
  );
  const quickNoteDefaultFolderId = useDesktopSettingsStore(
    (s) => s.quickNoteDefaultFolderId,
  );
  const shortcuts = useDesktopSettingsStore((s) => s.shortcuts);
  const shortcutErrors = useDesktopSettingsStore((s) => s.shortcutErrors);
  const notificationCategories = useDesktopSettingsStore(
    (s) => s.notificationCategories,
  );
  const habitReminderHour = useDesktopSettingsStore((s) => s.habitReminderHour);
  const autostartSyncing = useDesktopSettingsStore((s) => s.autostartSyncing);
  const autostartError = useDesktopSettingsStore((s) => s.autostartError);

  const localCodeExecutionEnabled = useDesktopSettingsStore(
    (s) => s.localCodeExecutionEnabled,
  );
  const cCompilerPath = useDesktopSettingsStore((s) => s.cCompilerPath);
  const cppCompilerPath = useDesktopSettingsStore((s) => s.cppCompilerPath);
  const pythonPath = useDesktopSettingsStore((s) => s.pythonPath);
  const codeExecutionTimeoutMs = useDesktopSettingsStore(
    (s) => s.codeExecutionTimeoutMs,
  );

  const autoBackupEnabled = useDesktopSettingsStore((s) => s.autoBackupEnabled);
  const autoBackupDirectory = useDesktopSettingsStore(
    (s) => s.autoBackupDirectory,
  );
  const autoBackupSchedule = useDesktopSettingsStore(
    (s) => s.autoBackupSchedule,
  );
  const autoBackupRetentionCount = useDesktopSettingsStore(
    (s) => s.autoBackupRetentionCount,
  );
  const lastAutoBackupAt = useDesktopSettingsStore((s) => s.lastAutoBackupAt);

  const setLaunchAtStartup = useDesktopSettingsStore(
    (s) => s.setLaunchAtStartup,
  );
  const setMinimizeToTray = useDesktopSettingsStore((s) => s.setMinimizeToTray);
  const setRememberWindowState = useDesktopSettingsStore(
    (s) => s.setRememberWindowState,
  );
  const setQuickNoteDefaultFolderId = useDesktopSettingsStore(
    (s) => s.setQuickNoteDefaultFolderId,
  );
  const setShortcut = useDesktopSettingsStore((s) => s.setShortcut);
  const resetShortcuts = useDesktopSettingsStore((s) => s.resetShortcuts);
  const setNotificationCategory = useDesktopSettingsStore(
    (s) => s.setNotificationCategory,
  );
  const setHabitReminderHour = useDesktopSettingsStore(
    (s) => s.setHabitReminderHour,
  );

  const setLocalCodeExecutionEnabled = useDesktopSettingsStore(
    (s) => s.setLocalCodeExecutionEnabled,
  );
  const setToolchainPath = useDesktopSettingsStore((s) => s.setToolchainPath);
  const setCodeExecutionTimeoutMs = useDesktopSettingsStore(
    (s) => s.setCodeExecutionTimeoutMs,
  );
  const setAutoBackupEnabled = useDesktopSettingsStore(
    (s) => s.setAutoBackupEnabled,
  );
  const setAutoBackupDirectory = useDesktopSettingsStore(
    (s) => s.setAutoBackupDirectory,
  );
  const setAutoBackupSchedule = useDesktopSettingsStore(
    (s) => s.setAutoBackupSchedule,
  );
  const setAutoBackupRetentionCount = useDesktopSettingsStore(
    (s) => s.setAutoBackupRetentionCount,
  );

  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [draftShortcuts, setDraftShortcuts] = useState(shortcuts);
  const [toolchains, setToolchains] = useState<LocalToolchainInfo[]>([]);
  const [detectingToolchains, setDetectingToolchains] = useState(false);

  const [localBackups, setLocalBackups] = useState<LocalBackupEntry[]>([]);
  const workspaceMode = useWorkspaceStore((s) => s.mode);
  const activeLocalWorkspace = useWorkspaceStore((s) => s.activeLocalWorkspace);
  const recentWorkspaces = useWorkspaceStore((s) => s.recentWorkspaces);
  const workspaceSwitching = useWorkspaceStore((s) => s.isSwitching);
  const workspaceError = useWorkspaceStore((s) => s.error);
  const openLocalWorkspace = useWorkspaceStore((s) => s.openLocalWorkspace);
  const createLocalWorkspace = useWorkspaceStore((s) => s.createLocalWorkspace);
  const switchToCloudWorkspace = useWorkspaceStore(
    (s) => s.switchToCloudWorkspace,
  );
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(
    null,
  );
  const [pendingInspection, setPendingInspection] =
    useState<ParsedBackupInspection | null>(null);
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>('merge');
  const [researchNotice, setResearchNotice] = useState<string | null>(null);

  useEffect(() => {
    setDraftShortcuts(shortcuts);
  }, [shortcuts]);

  const refreshLocalBackups = useCallback(
    async (dir: string | null) => {
      if (!dir || !platform.runtime.isDesktop || !platform.desktop) {
        setLocalBackups([]);
        return;
      }
      try {
        const list = await platform.desktop.listLocalBackups(dir);
        setLocalBackups(list);
      } catch {
        setLocalBackups([]);
      }
    },
    [platform.desktop, platform.runtime.isDesktop],
  );

  useEffect(() => {
    if (!platform.runtime.isDesktop) return;
    void listFolders()
      .then(setFolders)
      .catch(() => undefined);
    void refreshLocalBackups(autoBackupDirectory);
  }, [autoBackupDirectory, platform.runtime.isDesktop, refreshLocalBackups]);

  if (!platform.runtime.isDesktop) {
    return null;
  }

  const handleDetectToolchains = async () => {
    if (!platform.desktop) return;
    setDetectingToolchains(true);
    try {
      const detected = await platform.desktop.detectToolchains({
        ...(cCompilerPath.trim() ? { cCompiler: cCompilerPath.trim() } : {}),
        ...(cppCompilerPath.trim()
          ? { cppCompiler: cppCompilerPath.trim() }
          : {}),
        ...(pythonPath.trim() ? { pythonPath: pythonPath.trim() } : {}),
      });
      setToolchains(detected);
    } finally {
      setDetectingToolchains(false);
    }
  };

  const handleChooseBackupDirectory = async () => {
    const dir = await platform.filesystem.pickDirectoryPath(
      'Select Nexus Automatic Backup Folder',
    );
    if (!dir) return;
    setAutoBackupDirectory(dir);
    setBackupError(null);
    await refreshLocalBackups(dir);
  };

  const handleRunBackupNow = async () => {
    setBackupBusy(true);
    setBackupError(null);
    setBackupStatus(null);
    try {
      const { manifest, writeResult } = await runLocalAutoBackupNow();
      setBackupStatus(
        `Saved verified backup (${manifest.counts.notes} notes, ${manifest.counts.tasks} tasks, ${manifest.counts.calendarEvents} events).`,
      );
      if (writeResult.prunedCount > 0) {
        setBackupStatus((prev) =>
          `${prev ?? ''} Pruned ${writeResult.prunedCount} older snapshot(s).`,
        );
      }
      await refreshLocalBackups(autoBackupDirectory);
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'Unable to write local backup.',
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const handleInspectLocalBackup = async (entry: LocalBackupEntry) => {
    if (!platform.desktop) return;
    setBackupError(null);
    setBackupStatus(null);
    try {
      const file = await platform.desktop.readLocalBackupFile(
        entry.path,
        entry.fileName,
      );
      const inspected = await inspectBackupArchive(file);
      setPendingRestoreFile(file);
      setPendingInspection(inspected);
      setRestoreMode('merge');
    } catch (err) {
      setBackupError(
        err instanceof Error
          ? err.message
          : 'Selected backup archive failed integrity validation.',
      );
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreFile || !pendingInspection) return;
    setBackupBusy(true);
    setBackupError(null);
    try {
      const summary = await restoreBackupArchive(
        pendingRestoreFile,
        restoreMode,
      );
      await Promise.all([
        useNotesStore.getState().initialize(true),
        useTasksStore.getState().initialize(true),
        useCalendarStore.getState().initialize(true),
      ]);
      setPendingRestoreFile(null);
      setPendingInspection(null);
      setBackupStatus(
        `Restored local backup (${summary.mode}): ${summary.notesRestored} notes, ${summary.tasksRestored} tasks, ${summary.calendarEventsRestored} events.`,
      );
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'Failed to restore local backup.',
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportFolder = async () => {
    setResearchNotice(null);
    try {
      const count = await exportVaultToFolder();
      if (count > 0) {
        setResearchNotice(
          `Exported ${count} Markdown, code, canvas, and attachment file(s) to folder.`,
        );
      }
    } catch (err) {
      setResearchNotice(
        err instanceof Error ? err.message : 'Folder export failed.',
      );
    }
  };

  const handleOpenProjectDirectory = async (editor: 'system' | 'vscode') => {
    setResearchNotice(null);
    const dir = await platform.filesystem.pickDirectoryPath(
      editor === 'vscode'
        ? 'Open Project Folder in VS Code'
        : 'Open Folder in File Manager',
    );
    if (!dir || !platform.filesystem.openInExternalEditor) return;
    try {
      await platform.filesystem.openInExternalEditor(dir, editor);
    } catch (err) {
      setResearchNotice(
        err instanceof Error
          ? err.message
          : 'Unable to open folder in external application.',
      );
    }
  };

  return (
    <section
      className="space-y-3"
      aria-label="Desktop experience"
      data-testid="desktop-settings-section"
    >
      <div>
        <h2 className="text-sm font-medium text-foreground">Desktop</h2>
        <p className="text-xs text-muted-foreground">
          Configure system tray behavior, startup launch, global shortcuts,
          local code execution, automatic folder backups, and research tools.
        </p>
      </div>

      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        {/* Dual Workspace */}
        <div
          className="space-y-2.5 px-4 py-3.5"
          data-testid="desktop-workspace-settings"
        >
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              {workspaceMode === 'local' ? (
                <HardDrive className="h-4 w-4 text-primary" aria-hidden="true" />
              ) : (
                <Cloud className="h-4 w-4" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Active Workspace:{' '}
                {workspaceMode === 'local' && activeLocalWorkspace
                  ? `Local (${activeLocalWorkspace.name})`
                  : 'Cloud Workspace'}
              </p>
              <p className="truncate font-mono text-xs text-muted-foreground">
                {workspaceMode === 'local' && activeLocalWorkspace
                  ? activeLocalWorkspace.rootPath
                  : 'IndexedDB + Supabase Cloud Sync (isolated from local folders)'}
              </p>
              {workspaceError ? (
                <p className="text-xs text-destructive">{workspaceError}</p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {workspaceMode === 'local' ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={workspaceSwitching}
                onClick={() => void switchToCloudWorkspace()}
              >
                <Cloud className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Switch to Cloud Workspace
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={workspaceSwitching}
              onClick={() => {
                void platform.filesystem
                  .pickDirectoryPath('Open Local Workspace Folder')
                  .then((dir) => (dir ? openLocalWorkspace(dir) : undefined));
              }}
            >
              <FolderOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Open Local Folder…
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={workspaceSwitching}
              onClick={() => {
                void platform.filesystem
                  .pickDirectoryPath('Create Local Workspace Directory')
                  .then((dir) => (dir ? createLocalWorkspace(dir) : undefined));
              }}
            >
              <FolderPlus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Create Local Workspace…
            </Button>
          </div>

          {recentWorkspaces.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
              <span className="text-muted-foreground">Recent:</span>
              {recentWorkspaces.slice(0, 5).map((item) => (
                <button
                  key={item.rootPath}
                  type="button"
                  disabled={
                    workspaceSwitching ||
                    (workspaceMode === 'local' &&
                      activeLocalWorkspace?.rootPath === item.rootPath)
                  }
                  onClick={() => void openLocalWorkspace(item.rootPath)}
                  title={item.rootPath}
                  className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs text-foreground hover:bg-muted disabled:opacity-50 cursor-pointer"
                >
                  {item.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Startup */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              <Power className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Launch at startup
              </p>
              <p className="text-xs text-muted-foreground">
                Automatically start Nexus when you sign in to your computer.
              </p>
              {autostartError ? (
                <p className="text-xs text-destructive">{autostartError}</p>
              ) : null}
            </div>
          </div>
          <SettingsSwitch
            checked={launchAtStartup}
            disabled={autostartSyncing}
            label="Launch at startup"
            onToggle={() => void setLaunchAtStartup(!launchAtStartup)}
          />
        </div>

        {/* Minimize to Tray & Window Behavior */}
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              <Laptop className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Minimize to system tray on close
              </p>
              <p className="text-xs text-muted-foreground">
                Closing the main window keeps Nexus running in the tray for
                reminders and background sync. Use Tray → Quit Nexus to exit.
              </p>
            </div>
          </div>
          <SettingsSwitch
            checked={minimizeToTray}
            label="Minimize to system tray on close"
            onToggle={() => void setMinimizeToTray(!minimizeToTray)}
          />
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              <Monitor className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Remember window size &amp; position
              </p>
              <p className="text-xs text-muted-foreground">
                Persist window bounds across restarts (managed by the OS window
                manager on Wayland).
              </p>
            </div>
          </div>
          <SettingsSwitch
            checked={rememberWindowState}
            label="Remember window size and position"
            onToggle={() => setRememberWindowState(!rememberWindowState)}
          />
        </div>

        {/* Quick Note Default Folder */}
        <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Quick Note default folder
              </p>
              <p className="text-xs text-muted-foreground">
                Destination folder used when capturing notes from the Quick Note
                window.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Quick Note default folder"
              value={quickNoteDefaultFolderId ?? ''}
              onChange={(e) =>
                setQuickNoteDefaultFolderId(e.target.value || null)
              }
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">Vault Root</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void platform.desktop?.openQuickNoteWindow()}
            >
              Open Quick Note
            </Button>
          </div>
        </div>

        {/* Global Shortcuts */}
        <div className="space-y-3 px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
                <Keyboard className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Global keyboard shortcuts
                </p>
                <p className="text-xs text-muted-foreground">
                  Use accelerators such as{' '}
                  <code className="font-mono">CommandOrControl+Shift+N</code>.
                  OS conflicts are reported inline.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void resetShortcuts()}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset</span>
            </Button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {SHORTCUT_FIELDS.map((field) => {
              const error = shortcutErrors[field.action];
              return (
                <div
                  key={field.action}
                  className="space-y-1.5 rounded-lg border border-border bg-background/60 p-3"
                >
                  <label
                    htmlFor={`shortcut-${field.action}`}
                    className="block text-xs font-medium text-foreground"
                  >
                    {field.label}
                  </label>
                  <p className="text-[11px] text-muted-foreground">
                    {field.description}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <input
                      id={`shortcut-${field.action}`}
                      type="text"
                      value={draftShortcuts[field.action]}
                      onChange={(e) =>
                        setDraftShortcuts((prev) => ({
                          ...prev,
                          [field.action]: e.target.value,
                        }))
                      }
                      className="min-w-0 flex-1 rounded-md border border-border bg-card px-2 py-1 font-mono text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void setShortcut(
                          field.action,
                          draftShortcuts[field.action],
                        )
                      }
                    >
                      Apply
                    </Button>
                  </div>
                  {error ? (
                    <p className="text-[11px] text-destructive" role="alert">
                      {error}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Notification Categories */}
        <div className="space-y-3 px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              <BellRing className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Notification categories
              </p>
              <p className="text-xs text-muted-foreground">
                Choose which Nexus events emit native desktop alerts.
              </p>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {NOTIFICATION_CATEGORY_FIELDS.map((cat) => (
              <label
                key={cat.key}
                className="flex items-center justify-between rounded-lg border border-border bg-background/60 px-3 py-2 text-xs text-foreground cursor-pointer"
              >
                <span>{cat.label}</span>
                <input
                  type="checkbox"
                  checked={notificationCategories[cat.key]}
                  onChange={(e) =>
                    setNotificationCategory(cat.key, e.target.checked)
                  }
                  className="h-3.5 w-3.5 accent-primary"
                />
              </label>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <label htmlFor="habit-reminder-hour">
              Daily habit reminder time:
            </label>
            <select
              id="habit-reminder-hour"
              value={habitReminderHour}
              onChange={(e) => setHabitReminderHour(Number(e.target.value))}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
            >
              {Array.from({ length: 24 }, (_, hour) => (
                <option key={hour} value={hour}>
                  {String(hour).padStart(2, '0')}:00
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Local Code Execution */}
        <div className="space-y-3 px-4 py-3.5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
                <Terminal className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Local code execution (C, C++, Python)
                </p>
                <p className="text-xs text-muted-foreground">
                  Opt-in local compilation and execution in isolated temp
                  directories using installed toolchains. Code runs only when you
                  explicitly click Run and executes with your OS user permissions.
                </p>
              </div>
            </div>
            <SettingsSwitch
              checked={localCodeExecutionEnabled}
              label="Enable local code execution"
              onToggle={() =>
                setLocalCodeExecutionEnabled(!localCodeExecutionEnabled)
              }
            />
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="space-y-1">
              <label
                htmlFor="c-compiler-path"
                className="block text-[11px] font-medium text-muted-foreground"
              >
                C compiler (auto: gcc / clang)
              </label>
              <input
                id="c-compiler-path"
                type="text"
                value={cCompilerPath}
                onChange={(e) => setToolchainPath('c', e.target.value)}
                placeholder="Auto-detect"
                className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="cpp-compiler-path"
                className="block text-[11px] font-medium text-muted-foreground"
              >
                C++ compiler (auto: g++ / clang++)
              </label>
              <input
                id="cpp-compiler-path"
                type="text"
                value={cppCompilerPath}
                onChange={(e) => setToolchainPath('cpp', e.target.value)}
                placeholder="Auto-detect"
                className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="python-path"
                className="block text-[11px] font-medium text-muted-foreground"
              >
                Python interpreter (auto: python3)
              </label>
              <input
                id="python-path"
                type="text"
                value={pythonPath}
                onChange={(e) => setToolchainPath('python', e.target.value)}
                placeholder="Auto-detect"
                className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <label htmlFor="code-timeout-ms">Execution timeout:</label>
              <select
                id="code-timeout-ms"
                value={codeExecutionTimeoutMs}
                onChange={(e) =>
                  setCodeExecutionTimeoutMs(Number(e.target.value))
                }
                className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
              >
                <option value={5000}>5s</option>
                <option value={10000}>10s</option>
                <option value={20000}>20s</option>
                <option value={30000}>30s</option>
                <option value={60000}>60s</option>
              </select>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={detectingToolchains}
              onClick={() => void handleDetectToolchains()}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {detectingToolchains ? 'Detecting…' : 'Detect Toolchains'}
              </span>
            </Button>
          </div>

          {toolchains.length > 0 ? (
            <div className="grid gap-1.5 rounded-lg border border-border bg-background/60 p-2.5 text-xs sm:grid-cols-3">
              {toolchains.map((tc) => (
                <div key={tc.language} className="space-y-0.5">
                  <div className="font-medium uppercase text-foreground">
                    {tc.language}:{' '}
                    <span
                      className={
                        tc.available
                          ? 'text-emerald-500'
                          : 'text-muted-foreground'
                      }
                    >
                      {tc.available ? tc.executable : 'Not found'}
                    </span>
                  </div>
                  {tc.version ? (
                    <p className="truncate font-mono text-[10px] text-muted-foreground">
                      {tc.version}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* Automatic Local Backups */}
        <div className="space-y-3 px-4 py-3.5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
                <HardDriveDownload className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Automatic local ZIP backups
                </p>
                <p className="text-xs text-muted-foreground">
                  Periodically verify and write full ZIP backups to an approved
                  local folder. Retention always preserves at least 1 valid
                  backup.
                </p>
              </div>
            </div>
            <SettingsSwitch
              checked={autoBackupEnabled}
              label="Enable automatic local backups"
              onToggle={() => setAutoBackupEnabled(!autoBackupEnabled)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleChooseBackupDirectory()}
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Choose Backup Folder</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={backupBusy || !autoBackupDirectory}
              onClick={() => void handleRunBackupNow()}
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{backupBusy ? 'Working…' : 'Back Up Now'}</span>
            </Button>
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
              {autoBackupDirectory ?? 'No backup folder selected'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <label className="flex items-center gap-1.5">
              <span>Schedule:</span>
              <select
                aria-label="Automatic backup schedule"
                value={autoBackupSchedule}
                onChange={(e) =>
                  setAutoBackupSchedule(e.target.value as AutoBackupSchedule)
                }
                className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span>Keep last:</span>
              <input
                type="number"
                min={1}
                max={90}
                value={autoBackupRetentionCount}
                onChange={(e) =>
                  setAutoBackupRetentionCount(Number(e.target.value) || 1)
                }
                className="w-16 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
              />
              <span>backup(s)</span>
            </label>
            {lastAutoBackupAt ? (
              <span>
                Last backup: {new Date(lastAutoBackupAt).toLocaleString()}
              </span>
            ) : null}
          </div>

          {backupStatus ? (
            <p className="text-xs text-emerald-500">{backupStatus}</p>
          ) : null}
          {backupError ? (
            <p className="text-xs text-destructive" role="alert">
              {backupError}
            </p>
          ) : null}

          {localBackups.length > 0 ? (
            <div className="space-y-1.5 rounded-lg border border-border bg-background/60 p-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                Local snapshots ({localBackups.length})
              </p>
              <div className="max-h-36 space-y-1 overflow-y-auto">
                {localBackups.map((entry) => (
                  <div
                    key={entry.path}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="truncate font-mono text-[11px] text-foreground">
                      {entry.fileName}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-[11px] text-muted-foreground">
                        {Math.max(1, Math.round(entry.sizeBytes / 1024))} KB
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleInspectLocalBackup(entry)}
                      >
                        Restore…
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {pendingInspection ? (
            <div className="space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-foreground">
                <ShieldAlert className="h-4 w-4 text-amber-500" aria-hidden="true" />
                <span>
                  Confirm restore ({pendingInspection.manifest.counts.notes} notes,{' '}
                  {pendingInspection.manifest.counts.tasks} tasks,{' '}
                  {pendingInspection.manifest.counts.calendarEvents} events)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="desktop-restore-mode"
                    checked={restoreMode === 'merge'}
                    onChange={() => setRestoreMode('merge')}
                  />
                  <span>Merge with current data</span>
                </label>
                <label className="flex items-center gap-1.5 text-destructive">
                  <input
                    type="radio"
                    name="desktop-restore-mode"
                    checked={restoreMode === 'replace'}
                    onChange={() => setRestoreMode('replace')}
                  />
                  <span>Replace local workspace</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={backupBusy}
                  onClick={() => void handleConfirmRestore()}
                >
                  Confirm Restore
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPendingRestoreFile(null);
                    setPendingInspection(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Research & Vault Utilities */}
        <div className="space-y-2.5 px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 text-foreground">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Vault export &amp; research utilities
              </p>
              <p className="text-xs text-muted-foreground">
                Export your IndexedDB vault as standard Markdown/code folders or
                open external research directories without duplicating Nexus's
                database.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleExportFolder()}
            >
              Export Vault to Folder
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleOpenProjectDirectory('vscode')}
            >
              Open Folder in VS Code
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void handleOpenProjectDirectory('system')}
            >
              Open Folder in File Manager
            </Button>
          </div>
          {researchNotice ? (
            <p className="text-xs text-muted-foreground">{researchNotice}</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
