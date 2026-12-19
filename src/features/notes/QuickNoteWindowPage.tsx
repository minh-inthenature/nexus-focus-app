import { useCallback, useEffect, useState } from 'react';
import { Check, Folder, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getPlatform } from '@/platform';
import {
  createNote,
  listFolders,
  syncEngine,
  type FolderRecord,
} from '@/services';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';

/**
 * Lightweight Quick Note capture window sharing Nexus's primary Dexie
 * `nexus_db` database and sync outbox without creating a separate note store.
 */
export function QuickNoteWindowPage() {
  const defaultFolderId = useDesktopSettingsStore(
    (s) => s.quickNoteDefaultFolderId,
  );
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [folderId, setFolderId] = useState<string>(defaultFolderId ?? '');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listFolders()
      .then((rows) => {
        setFolders(rows);
        if (defaultFolderId && rows.some((f) => f.id === defaultFolderId)) {
          setFolderId(defaultFolderId);
        }
      })
      .catch(() => undefined);
  }, [defaultFolderId]);

  const closeWindow = useCallback(async () => {
    const platform = getPlatform();
    if (platform.runtime.isDesktop && platform.desktop) {
      await platform.desktop.closeCurrentWindow().catch(() => undefined);
    }
  }, []);

  const handleSave = useCallback(async () => {
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (!trimmedTitle && !trimmedContent) {
      setError('Enter a note title or body before saving.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const derivedTitle =
        trimmedTitle ||
        trimmedContent
          .split('\n')[0]
          ?.replace(/^#+\s*/, '')
          .slice(0, 64)
          .trim() ||
        'Quick Note';

      await createNote({
        title: derivedTitle,
        content,
        folderId: folderId || null,
        type: 'markdown',
      });

      syncEngine.scheduleDebouncedSync('local_edit');

      if (typeof BroadcastChannel !== 'undefined') {
        try {
          const ch = new BroadcastChannel('nexus-vault-updates');
          ch.postMessage({ type: 'quick_note_saved' });
          ch.close();
        } catch {
          // Ignore BroadcastChannel unavailability
        }
      }

      const platform = getPlatform();
      if (platform.runtime.isDesktop && platform.desktop) {
        await platform.desktop.emitQuickNoteSaved().catch(() => undefined);
        await closeWindow();
        return;
      }

      setTitle('');
      setContent('');
      setSavedNotice(`Saved "${derivedTitle}"`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save quick note.',
      );
    } finally {
      setSaving(false);
    }
  }, [closeWindow, content, folderId, title]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        void handleSave();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        void closeWindow();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeWindow, handleSave]);

  return (
    <main className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card/80 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
          <h1 className="text-sm font-medium tracking-tight">Quick Note</h1>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Folder className="h-3.5 w-3.5" aria-hidden="true" />
            <select
              aria-label="Target folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">Vault Root</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </label>

          {getPlatform().runtime.isDesktop ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close Quick Note"
              onClick={() => void closeWindow()}
              className="h-7 w-7"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-4">
        <input
          type="text"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            setSavedNotice(null);
          }}
          placeholder="Note title (optional)…"
          autoFocus
          className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm font-medium text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />

        <textarea
          value={content}
          onChange={(e) => {
            setContent(e.target.value);
            setSavedNotice(null);
          }}
          placeholder="Capture Markdown thoughts, tasks, or snippets…"
          className="min-h-0 w-full flex-1 resize-none rounded-md border border-border bg-card p-3 font-mono text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />

        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : savedNotice ? (
          <p className="text-xs text-emerald-500">{savedNotice}</p>
        ) : null}
      </div>

      <footer className="flex items-center justify-between border-t border-border bg-card/60 px-4 py-2.5">
        <span className="text-[11px] text-muted-foreground">
          Ctrl/Cmd+Enter to save · Esc to close
        </span>
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{saving ? 'Saving…' : 'Save Note'}</span>
        </Button>
      </footer>
    </main>
  );
}
