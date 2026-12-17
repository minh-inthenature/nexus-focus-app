import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import {
  CheckSquare,
  ChevronDown,
  FileText,
  Folder,
  Pin,
  X,
} from 'lucide-react';
import {
  QUICK_NOTE_UNCATEGORIZED_SENTINEL,
  useNotesStore,
} from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import {
  extractAllTaskGroups,
  getOffsetDateString,
  getTodayDateString,
  parseQuickAddTaskInput,
} from '@/features/tasks/utils/taskFilters';
import { cn } from '@/utils/cn';
import { MobileFolderPickerSheet } from './MobileFolderPickerSheet';

export interface MobileQuickCaptureSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenNote: (noteId: string) => void;
}

type CaptureTab = 'note' | 'task';
type QuickScheduleChoice = 'today' | 'tomorrow' | 'backlog';

function resolveDefaultQuickNoteFolder(params: {
  folders: ReadonlyArray<{ id: string; name: string }>;
  defaultQuickNoteFolderId: string | null;
  selectedFolderFilterId: string | null;
  lastQuickNoteFolderId: string | null;
}): string | null {
  const {
    folders,
    defaultQuickNoteFolderId,
    selectedFolderFilterId,
    lastQuickNoteFolderId,
  } = params;

  const hasFolder = (id: string | null): id is string =>
    Boolean(id && folders.some((f) => f.id === id));

  if (defaultQuickNoteFolderId) {
    if (defaultQuickNoteFolderId === QUICK_NOTE_UNCATEGORIZED_SENTINEL) {
      return null;
    }
    if (hasFolder(defaultQuickNoteFolderId)) {
      return defaultQuickNoteFolderId;
    }
  }

  if (hasFolder(selectedFolderFilterId)) {
    return selectedFolderFilterId;
  }

  if (lastQuickNoteFolderId) {
    if (lastQuickNoteFolderId === QUICK_NOTE_UNCATEGORIZED_SENTINEL) {
      return null;
    }
    if (hasFolder(lastQuickNoteFolderId)) {
      return lastQuickNoteFolderId;
    }
  }

  const inboxFolder = folders.find(
    (f) => f.name.trim().toLowerCase() === 'inbox',
  );
  return inboxFolder?.id ?? null;
}

/**
 * Spacious Google Keep–style Quick Note modal & Quick Task sheet launched from
 * the mobile `+` FAB. Tracks `window.visualViewport` so the bottom toolbar and
 * Save buttons stay visible above the mobile virtual keyboard.
 */
export function MobileQuickCaptureSheet({
  open,
  onClose,
  onOpenNote,
}: MobileQuickCaptureSheetProps) {
  const folders = useNotesStore((s) => s.folders);
  const selectedFolderFilterId = useNotesStore((s) => s.selectedFolderFilterId);
  const defaultQuickNoteFolderId = useNotesStore(
    (s) => s.defaultQuickNoteFolderId,
  );
  const lastQuickNoteFolderId = useNotesStore((s) => s.lastQuickNoteFolderId);
  const setDefaultQuickNoteFolderId = useNotesStore(
    (s) => s.setDefaultQuickNoteFolderId,
  );
  const setLastQuickNoteFolderId = useNotesStore(
    (s) => s.setLastQuickNoteFolderId,
  );
  const notesInitialized = useNotesStore((s) => s.initialized);
  const initNotes = useNotesStore((s) => s.initialize);
  const createNote = useNotesStore((s) => s.createNote);

  const tasks = useTasksStore((s) => s.tasks);
  const tasksInitialized = useTasksStore((s) => s.initialized);
  const initTasks = useTasksStore((s) => s.initialize);
  const createTask = useTasksStore((s) => s.createTask);

  const [mode, setMode] = useState<CaptureTab>('note');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quick Note fields
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteType, setNoteType] = useState<'markdown' | 'text'>('markdown');
  const [noteFolderId, setNoteFolderId] = useState<string | null>(null);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  // Quick Task fields
  const [taskTitle, setTaskTitle] = useState('');
  const [scheduleChoice, setScheduleChoice] =
    useState<QuickScheduleChoice>('today');
  const [taskGroup, setTaskGroup] = useState('');

  // Track visualViewport for virtual keyboard safety on mobile webviews
  const [viewportMetrics, setViewportMetrics] = useState<{
    height: number;
    offsetTop: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    if (!notesInitialized) void initNotes();
    if (!tasksInitialized) void initTasks();
  }, [open, notesInitialized, initNotes, tasksInitialized, initTasks]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setNoteFolderId(
      resolveDefaultQuickNoteFolder({
        folders,
        defaultQuickNoteFolderId,
        selectedFolderFilterId,
        lastQuickNoteFolderId,
      }),
    );
  }, [
    open,
    folders,
    defaultQuickNoteFolderId,
    selectedFolderFilterId,
    lastQuickNoteFolderId,
  ]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      setViewportMetrics(null);
      return;
    }

    const vv = window.visualViewport;
    if (!vv) return;

    const updateViewport = () => {
      setViewportMetrics({
        height: vv.height,
        offsetTop: vv.offsetTop,
      });
    };

    updateViewport();
    vv.addEventListener('resize', updateViewport);
    vv.addEventListener('scroll', updateViewport);
    return () => {
      vv.removeEventListener('resize', updateViewport);
      vv.removeEventListener('scroll', updateViewport);
    };
  }, [open]);

  const activeFolderName = useMemo(() => {
    if (!noteFolderId) return 'Uncategorized';
    return folders.find((f) => f.id === noteFolderId)?.name ?? 'Uncategorized';
  }, [folders, noteFolderId]);

  const isPinnedDefault = useMemo(() => {
    if (!defaultQuickNoteFolderId) return false;
    const currentKey = noteFolderId ?? QUICK_NOTE_UNCATEGORIZED_SENTINEL;
    return defaultQuickNoteFolderId === currentKey;
  }, [defaultQuickNoteFolderId, noteFolderId]);

  if (!open) return null;

  const existingGroups = extractAllTaskGroups(tasks);

  const resetFields = () => {
    setNoteTitle('');
    setNoteBody('');
    setNoteType('markdown');
    setFolderPickerOpen(false);
    setTaskTitle('');
    setTaskGroup('');
    setScheduleChoice('today');
    setErrorMsg(null);
  };

  const handleClose = () => {
    resetFields();
    onClose();
  };

  const saveQuickNote = async (openAfterSave: boolean) => {
    const trimmedTitle = noteTitle.trim();
    const trimmedBody = noteBody.trim();
    if (!trimmedTitle && !trimmedBody) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const derivedTitle =
        trimmedTitle ||
        trimmedBody.split(/\r?\n/)[0]?.slice(0, 48).trim() ||
        'Quick Note';

      const created = await createNote({
        title: derivedTitle,
        content: trimmedBody,
        type: noteType,
        folderId: noteFolderId,
      });
      setLastQuickNoteFolderId(
        noteFolderId ?? QUICK_NOTE_UNCATEGORIZED_SENTINEL,
      );
      resetFields();
      if (openAfterSave) {
        onOpenNote(created.id);
      } else {
        onClose();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save quick note.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTask = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseQuickAddTaskInput(taskTitle);
    if (!parsed.title) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const today = getTodayDateString();
      const tomorrow = getOffsetDateString(1);
      const dueDate =
        scheduleChoice === 'today'
          ? today
          : scheduleChoice === 'tomorrow'
            ? tomorrow
            : undefined;
      const resolvedGroup = taskGroup.trim() || parsed.group;

      await createTask({
        title: parsed.title,
        dueDate,
        isBacklog: scheduleChoice === 'backlog',
        group: resolvedGroup,
        priority: 'medium',
      });
      handleClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to create task.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePinDefault = (folderKey: string) => {
    if (defaultQuickNoteFolderId === folderKey) {
      setDefaultQuickNoteFolderId(null);
    } else {
      setDefaultQuickNoteFolderId(folderKey);
    }
  };

  const viewportStyle: CSSProperties | undefined = viewportMetrics
    ? {
        height: `${viewportMetrics.height}px`,
        top: `${viewportMetrics.offsetTop}px`,
      }
    : undefined;

  const canSaveNote = !saving && Boolean(noteTitle.trim() || noteBody.trim());

  if (mode === 'note') {
    return (
      <div
        className="fixed inset-x-0 top-0 z-50 flex h-dvh flex-col bg-[#0D1210] text-[#E4E8E6] transition-[opacity,transform] duration-150"
        style={viewportStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Quick capture"
        data-testid="mobile-quick-note-modal"
      >
        {/* Top Bar */}
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[#1E2623]/80 bg-[#0A0E0C] px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5">
          <div className="inline-flex rounded-xl border border-[#1E2623] bg-[#0D1210] p-1">
            <button
              type="button"
              onClick={() => setMode('note')}
              className="flex items-center gap-1.5 rounded-lg bg-[#18221E] px-3 py-1.5 text-xs font-medium text-[#8AB8A3] transition-colors"
            >
              <FileText className="h-3.5 w-3.5" />
              Quick Note
            </button>
            <button
              type="button"
              onClick={() => setMode('task')}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[#7E8B85] transition-colors"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              Quick Task
            </button>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close quick capture"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-[#7E8B85] active:bg-[#18221E]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Seamless Google Keep–style Borderless Editor */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-4 pb-4">
          {errorMsg ? (
            <p
              role="alert"
              className="mb-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {errorMsg}
            </p>
          ) : null}

          <input
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Title"
            aria-label="Quick note title"
            className="w-full shrink-0 bg-transparent text-xl font-semibold tracking-tight text-[#E4E8E6] placeholder:text-[#55635C] outline-none"
          />

          <textarea
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder="Note"
            aria-label="Quick note body"
            autoFocus
            className="mt-3 w-full flex-1 min-h-[160px] resize-none bg-transparent text-[15px] leading-relaxed text-[#D7DFDC] placeholder:text-[#55635C] outline-none"
          />
        </div>

        {/* Compact Bottom Toolbar (always docked above virtual keyboard) */}
        <div className="shrink-0 space-y-2.5 border-t border-[#1E2623] bg-[#0A0E0C] px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between gap-2">
            {/* Format Toggle */}
            <div className="inline-flex items-center rounded-lg border border-[#1E2623] bg-[#0D1210] p-0.5">
              {(
                [
                  { id: 'markdown', label: 'Markdown (.md)' },
                  { id: 'text', label: 'Text (.txt)' },
                ] as const
              ).map((kind) => (
                <button
                  key={kind.id}
                  type="button"
                  onClick={() => setNoteType(kind.id)}
                  aria-pressed={noteType === kind.id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                    noteType === kind.id
                      ? 'bg-[#18221E] text-[#8AB8A3]'
                      : 'text-[#7E8B85]',
                  )}
                >
                  {kind.label}
                </button>
              ))}
            </div>

            {/* Folder Selector Pill */}
            <button
              type="button"
              onClick={() => setFolderPickerOpen(true)}
              aria-label="Select note folder"
              className="inline-flex max-w-[165px] items-center gap-1.5 rounded-full border border-[#1E2623] bg-[#111614] px-2.5 py-1.5 text-[11px] font-medium text-[#8AB8A3] active:bg-[#18221E]"
            >
              <Folder className="h-3 w-3 shrink-0" />
              <span className="truncate">{activeFolderName}</span>
              {isPinnedDefault ? (
                <Pin className="h-2.5 w-2.5 shrink-0 fill-[#8AB8A3]/40 text-[#8AB8A3]" />
              ) : null}
              <ChevronDown className="h-3 w-3 shrink-0 text-[#7E8B85]" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canSaveNote}
              onClick={() => void saveQuickNote(false)}
              className="h-10 flex-1 rounded-xl border border-[#1E2623] bg-[#18221E] text-xs font-semibold text-[#8AB8A3] active:bg-[#1F2C27] disabled:opacity-40"
            >
              {saving ? 'Saving…' : 'Save Note'}
            </button>
            <button
              type="button"
              disabled={!canSaveNote}
              onClick={() => void saveQuickNote(true)}
              className="h-10 flex-1 rounded-xl bg-[#d97757] text-xs font-semibold text-[#0A0E0C] active:bg-[#c56749] disabled:opacity-40"
            >
              Save &amp; Open
            </button>
          </div>
        </div>

        <MobileFolderPickerSheet
          open={folderPickerOpen}
          title="Save Note to Folder"
          selectedFolderId={noteFolderId}
          pinnedDefaultFolderId={defaultQuickNoteFolderId}
          onTogglePinDefault={handleTogglePinDefault}
          onSelect={(folderId) => {
            setNoteFolderId(folderId);
            setLastQuickNoteFolderId(
              folderId ?? QUICK_NOTE_UNCATEGORIZED_SENTINEL,
            );
          }}
          onClose={() => setFolderPickerOpen(false)}
        />
      </div>
    );
  }

  return (
    <div
      className="fixed inset-x-0 top-0 z-50 flex h-dvh flex-col justify-end bg-[#050706]/75 backdrop-blur-xs"
      style={viewportStyle}
      role="dialog"
      aria-modal="true"
      aria-label="Quick capture"
      onClick={handleClose}
    >
      <div
        className="w-full rounded-t-2xl border-t border-[#1E2623] bg-[#121715] px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#2A332F]" />

        {/* Mode Switcher */}
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border border-[#1E2623] bg-[#0D1210] p-1">
            <button
              type="button"
              onClick={() => setMode('note')}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[#7E8B85] transition-colors"
            >
              <FileText className="h-3.5 w-3.5" />
              Quick Note
            </button>
            <button
              type="button"
              onClick={() => setMode('task')}
              className="flex items-center gap-1.5 rounded-lg bg-[#d97757]/15 px-3 py-1.5 text-xs font-medium text-[#f0a287] transition-colors"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              Quick Task
            </button>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close quick capture"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSaveTask(e)} className="space-y-3">
          {errorMsg ? (
            <p
              role="alert"
              className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {errorMsg}
            </p>
          ) : null}

          <input
            type="text"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            placeholder="What needs to be done?"
            aria-label="Quick task title"
            autoFocus
            className="h-10 w-full rounded-xl border border-[#1E2623] bg-[#0D1210] px-3 text-sm text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#d97757]/60"
          />

          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'tomorrow', label: 'Tomorrow' },
                { id: 'backlog', label: 'Backlog' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScheduleChoice(opt.id)}
                className={cn(
                  'flex-1 rounded-lg border py-2 text-xs font-medium transition-colors',
                  scheduleChoice === opt.id
                    ? 'border-[#d97757]/50 bg-[#d97757]/15 text-[#f0a287]'
                    : 'border-[#1E2623] bg-[#0D1210] text-[#7E8B85]',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div>
            <input
              type="text"
              list="mobile-quick-task-groups"
              value={taskGroup}
              onChange={(e) => setTaskGroup(e.target.value)}
              placeholder="Group / category (optional)…"
              aria-label="Task group"
              className="h-10 w-full rounded-xl border border-[#1E2623] bg-[#0D1210] px-3 text-sm text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#d97757]/60"
            />
            <datalist id="mobile-quick-task-groups">
              {existingGroups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>

          <button
            type="submit"
            disabled={saving || !taskTitle.trim()}
            className="h-10 w-full rounded-xl bg-[#d97757] text-xs font-semibold text-[#0A0E0C] disabled:opacity-40"
          >
            {saving ? 'Adding…' : 'Add Task'}
          </button>
        </form>
      </div>
    </div>
  );
}
