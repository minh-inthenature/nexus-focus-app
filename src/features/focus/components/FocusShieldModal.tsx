import { useState, type FormEvent } from 'react';
import {
  Check,
  Globe,
  Lock,
  Plus,
  Shield,
  ShieldOff,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  FOCUS_BLOCKLIST_PRESETS,
  type FocusBlockerPermissionStatus,
  type FocusBlocklistItemRecord,
  type FocusBlocklistPresetId,
} from '@/services';
import { cn } from '@/utils/cn';
import {
  FOCUS_SHIELD_PRESET_META,
  type FocusShieldPreset,
} from '../stores/useFocusStore';

const PRESET_ORDER: readonly FocusShieldPreset[] = [
  'strict',
  'distractions_off',
  'gentle',
  'off',
];

export interface FocusShieldModalProps {
  open: boolean;
  onClose: () => void;
  preset: FocusShieldPreset;
  strictLockIn: boolean;
  osBlockingEnabled: boolean;
  blockerSupported: boolean;
  blockerPermission: FocusBlockerPermissionStatus;
  blocklistItems: readonly FocusBlocklistItemRecord[];
  onSelectPreset: (preset: FocusShieldPreset) => void;
  onToggleStrictLockIn: (enabled: boolean) => void;
  onToggleOsBlocking: (enabled: boolean) => void;
  onRequestBlockerPermission: () => Promise<void> | void;
  onAddBlockItem: (label: string) => Promise<void> | void;
  onToggleBlockItem: (id: string) => Promise<void> | void;
  onRemoveBlockItem: (id: string) => Promise<void> | void;
  onApplyBlocklistPreset: (presetId: FocusBlocklistPresetId) => Promise<void> | void;
}

/**
 * Responsive Focus Shield & Blocklist management sheet backed by IndexedDB +
 * Supabase sync. Renders as a centered dialog on Desktop and bottom sheet on Mobile.
 */
export function FocusShieldModal({
  open,
  onClose,
  preset,
  strictLockIn,
  osBlockingEnabled,
  blockerSupported,
  blockerPermission,
  blocklistItems,
  onSelectPreset,
  onToggleStrictLockIn,
  onToggleOsBlocking,
  onRequestBlockerPermission,
  onAddBlockItem,
  onToggleBlockItem,
  onRemoveBlockItem,
  onApplyBlocklistPreset,
}: FocusShieldModalProps) {
  const isMobile = useMediaQuery('(max-width: 639px)');
  const [newItem, setNewItem] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const enabledCount = blocklistItems.filter((item) => item.enabled).length;

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newItem.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onAddBlockItem(trimmed);
      setNewItem('');
    } finally {
      setSubmitting(false);
    }
  };

  const body = (
    <div className="space-y-5 overflow-y-auto px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
      {/* Shield Presets */}
      <div className="space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
          Shield Mode
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PRESET_ORDER.map((id) => {
            const meta = FOCUS_SHIELD_PRESET_META[id];
            const selected = preset === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectPreset(id)}
                data-testid={`shield-preset-${id}`}
                className={cn(
                  'flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors cursor-pointer',
                  selected
                    ? 'border-[#8FB580]/60 bg-[#8FB580]/12 text-[#E4E8E6]'
                    : 'border-[#232E29] bg-[#111614] text-[#9BA8A2] hover:border-[#2F3D37] hover:text-[#E4E8E6]',
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    {id === 'off' ? (
                      <ShieldOff
                        className={cn(
                          'h-3.5 w-3.5',
                          selected ? 'text-[#8FB580]' : 'text-[#7E8B85]',
                        )}
                        aria-hidden="true"
                      />
                    ) : (
                      <Shield
                        className={cn(
                          'h-3.5 w-3.5',
                          selected ? 'text-[#8FB580]' : 'text-[#7E8B85]',
                        )}
                        aria-hidden="true"
                      />
                    )}
                    <span>{meta.label}</span>
                  </span>
                  {selected ? (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#8FB580] text-[#0B110D]">
                      <Check className="h-2.5 w-2.5 stroke-[3]" aria-hidden="true" />
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] leading-snug text-[#7E8B85]">
                  {meta.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Strict Lock-In Toggle */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-[#232E29] bg-[#111614] px-3.5 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <Lock
            className={cn(
              'mt-0.5 h-4 w-4 shrink-0',
              strictLockIn ? 'text-[#8FB580]' : 'text-[#7E8B85]',
            )}
            aria-hidden="true"
          />
          <div>
            <p className="text-xs font-semibold text-[#E4E8E6]">
              Strict Lock-In
            </p>
            <p className="text-[11px] text-[#7E8B85]">
              Hold 3s or type confirmation phrase to exit early.
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={strictLockIn}
          aria-label="Toggle Strict Lock-In"
          onClick={() => onToggleStrictLockIn(!strictLockIn)}
          className={cn(
            'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer',
            strictLockIn
              ? 'border-[#8FB580] bg-[#8FB580]'
              : 'border-[#232E29] bg-[#0D1210]',
          )}
        >
          <span
            className={cn(
              'inline-block h-3.5 w-3.5 rounded-full transition-transform',
              strictLockIn
                ? 'translate-x-4 bg-[#0B110D]'
                : 'translate-x-0.5 bg-[#7E8B85]',
            )}
          />
        </button>
      </div>

      {/* OS-Level Blocking Bridge */}
      <div className="space-y-2 rounded-xl border border-[#232E29] bg-[#111614] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Shield
              className={cn(
                'h-4 w-4 shrink-0',
                blockerSupported && osBlockingEnabled && blockerPermission.granted
                  ? 'text-[#8FB580]'
                  : 'text-[#7E8B85]',
              )}
              aria-hidden="true"
            />
            <span className="text-xs font-semibold text-[#E4E8E6]">
              OS-Level Blocking
            </span>
            {blockerSupported ? (
              <span
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[10px] font-medium',
                  blockerPermission.granted
                    ? 'border-[#8FB580]/40 bg-[#8FB580]/12 text-[#8FB580]'
                    : 'border-[#D4846A]/40 bg-[#D4846A]/12 text-[#D4846A]',
                )}
              >
                {blockerPermission.granted ? 'Active' : 'Permission needed'}
              </span>
            ) : (
              <span className="rounded-full border border-[#232E29] bg-[#0D1210] px-2 py-0.5 text-[10px] font-medium text-[#7E8B85]">
                Web fallback
              </span>
            )}
          </div>

          <button
            type="button"
            role="switch"
            disabled={!blockerSupported}
            aria-checked={blockerSupported && osBlockingEnabled}
            aria-label="Toggle OS-level distraction blocking"
            data-testid="focus-os-blocking-toggle"
            onClick={() => onToggleOsBlocking(!osBlockingEnabled)}
            className={cn(
              'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
              blockerSupported && osBlockingEnabled
                ? 'border-[#8FB580] bg-[#8FB580]'
                : 'border-[#232E29] bg-[#0D1210]',
            )}
          >
            <span
              className={cn(
                'inline-block h-3.5 w-3.5 rounded-full transition-transform',
                blockerSupported && osBlockingEnabled
                  ? 'translate-x-4 bg-[#0B110D]'
                  : 'translate-x-0.5 bg-[#7E8B85]',
              )}
            />
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-[#7E8B85]">
          {blockerSupported
            ? blockerPermission.reason ??
              'Use native device permissions to enforce your blocklist during Focus Lock-In.'
            : 'Browsers cannot block other OS apps directly. Nexus protects your session with Strict Lock-In, Tab Title countdown, Leave-page warning, and Notifications.'}
        </p>

        {blockerSupported && osBlockingEnabled && !blockerPermission.granted ? (
          <button
            type="button"
            onClick={() => void onRequestBlockerPermission()}
            className="inline-flex items-center rounded-full bg-[#D4846A] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#0B110D] transition-opacity hover:opacity-90 cursor-pointer"
          >
            Enable Blocking Permissions
          </button>
        ) : null}
      </div>

      {/* Quick Blocklist Presets */}
      <div className="space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
          Quick Presets
        </p>
        <div className="flex flex-wrap gap-1.5">
          {FOCUS_BLOCKLIST_PRESETS.map((quickPreset) => (
            <button
              key={quickPreset.id}
              type="button"
              data-testid={`blocklist-preset-${quickPreset.id}`}
              onClick={() => void onApplyBlocklistPreset(quickPreset.id)}
              className="inline-flex items-center gap-1 rounded-full border border-[#8FB580]/40 bg-[#8FB580]/10 px-3 py-1.5 text-[11px] font-medium text-[#8FB580] transition-colors hover:bg-[#8FB580]/20 cursor-pointer"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>{quickPreset.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Synced Blocklist Entries */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
            Apps &amp; Domains
          </p>
          <span className="text-[11px] tabular-nums text-[#8FB580]">
            {enabledCount} active · synced
          </span>
        </div>

        <form onSubmit={(e) => void handleAdd(e)} className="flex items-center gap-2">
          <input
            type="text"
            value={newItem}
            onChange={(e) => setNewItem(e.target.value)}
            placeholder="Add app, website, or domain..."
            aria-label="Add app, website, or domain to blocklist"
            data-testid="blocklist-add-input"
            className="min-w-0 flex-1 rounded-full border border-[#232E29] bg-[#111614] px-3.5 py-2 text-xs text-[#E4E8E6] placeholder:text-[#7E8B85] focus:border-[#8FB580]/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newItem.trim() || submitting}
            aria-label="Add blocklist item"
            data-testid="blocklist-add-submit"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#8FB580]/50 bg-[#8FB580]/15 text-[#8FB580] transition-colors hover:bg-[#8FB580]/25 disabled:opacity-40 cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        {blocklistItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#232E29] bg-[#0D1210] px-4 py-4 text-center text-xs text-[#7E8B85]">
            No blocked items yet. Tap a Quick Preset above or add a domain.
          </div>
        ) : (
          <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
            {blocklistItems.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#232E29] bg-[#111614] px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {item.kind === 'app' ? (
                    <Smartphone
                      className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Globe
                      className="h-3.5 w-3.5 shrink-0 text-[#8FB580]"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={cn(
                      'truncate text-xs font-medium',
                      item.enabled ? 'text-[#E4E8E6]' : 'text-[#7E8B85] line-through',
                    )}
                  >
                    {item.label}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.enabled}
                    aria-label={`Toggle ${item.label}`}
                    onClick={() => void onToggleBlockItem(item.id)}
                    className={cn(
                      'relative inline-flex h-4 w-7 items-center rounded-full border transition-colors cursor-pointer',
                      item.enabled
                        ? 'border-[#8FB580] bg-[#8FB580]'
                        : 'border-[#232E29] bg-[#0D1210]',
                    )}
                  >
                    <span
                      className={cn(
                        'inline-block h-2.5 w-2.5 rounded-full transition-transform',
                        item.enabled
                          ? 'translate-x-3.5 bg-[#0B110D]'
                          : 'translate-x-0.5 bg-[#7E8B85]',
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRemoveBlockItem(item.id)}
                    aria-label={`Remove ${item.label}`}
                    className="flex h-6 w-6 items-center justify-center rounded-full text-[#7E8B85] transition-colors hover:bg-[#1D2421] hover:text-[#D4846A] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <button
        type="button"
        onClick={onClose}
        className="w-full rounded-full bg-[#8FB580] py-2.5 text-xs font-semibold uppercase tracking-[0.1em] text-[#0B110D] transition-colors hover:bg-[#9CC18E] cursor-pointer"
      >
        Done
      </button>
    </div>
  );

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex',
        isMobile ? 'items-end justify-center' : 'items-center justify-center p-4',
      )}
      role="dialog"
      aria-modal="true"
      aria-label="Focus Shield settings"
      data-testid="focus-shield-modal"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/65 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <div
        className={cn(
          'relative flex w-full flex-col overflow-hidden border border-[#232E29] bg-[#151C19] shadow-2xl',
          isMobile
            ? 'max-h-[88vh] rounded-t-2xl pb-[max(0.5rem,env(safe-area-inset-bottom))]'
            : 'max-h-[88vh] max-w-md rounded-2xl',
        )}
      >
        {isMobile ? (
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
            <span className="h-1 w-9 rounded-full bg-[#2F3D37]" />
          </div>
        ) : null}
        <div className="flex items-center justify-between border-b border-[#1E2623] px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#8FB580]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[#E4E8E6]">
              Focus Shield
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Focus Shield"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#232E29] bg-[#0D1210] text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {body}
      </div>
    </div>
  );
}
