import {Keyboard, X} from 'lucide-react';
import {useEffect} from 'react';

export type HotkeyScreenId = 'scanning' | 'scan_sift' | 'buylist';

interface ShortcutEntry {
  keys: string[];
  label: string;
  note?: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutEntry[];
}

const SHARED_NAVIGATION_GROUP: ShortcutGroup = {
  title: 'Navigation & General',
  items: [
    {keys: ['/'], label: 'Focus the page search bar'},
    {keys: ['↓', 'J'], label: 'Move highlight down one row'},
    {keys: ['↑', 'K'], label: 'Move highlight up one row'},
    {keys: ['?'], label: 'Open or close this shortcuts guide'},
    {keys: ['Esc'], label: 'Close open popups or leave the current text field'},
  ],
};

const SCREEN_CONFIG: Record<
  HotkeyScreenId,
  {title: string; subtitle: string; specificGroup: ShortcutGroup}
> = {
  scanning: {
    title: 'Scanning Queue Shortcuts',
    subtitle: 'Review card finishes, conditions, and approvals without leaving the keyboard.',
    specificGroup: {
      title: 'Review Queue Actions',
      items: [
        {keys: ['N'], label: 'Set Finish to Normal'},
        {keys: ['H'], label: 'Set Finish to Holo'},
        {
          keys: ['R'],
          label: 'Set Finish to Reverse Holo',
          note: 'Only applies when valid for the card game',
        },
        {keys: ['E'], label: 'Set Finish to Etched'},
        {keys: ['1', '–', '5'], label: 'Set Condition (1 NM · 2 LP · 3 MP · 4 HP · 5 DMG)'},
        {keys: ['Enter'], label: 'Mark active card reviewed and jump to the next unreviewed card'},
        {keys: ['S'], label: 'Skip and remove active card (includes Undo)'},
      ],
    },
  },
  scan_sift: {
    title: 'Scan & Sift Bin Shortcuts',
    subtitle: 'Switch sorting bins and route scanned cards in one keystroke.',
    specificGroup: {
      title: 'Bin Navigator Actions',
      items: [
        {keys: ['[', ']'], label: 'Switch to previous or next Bin tab'},
        {keys: ['←', '→'], label: 'Switch between Bin tabs (including Manual Review)'},
        {keys: ['A'], label: 'Add active card to Inventory'},
        {keys: ['L'], label: 'Add & List active card to selected channels'},
        {keys: ['B'], label: 'Mark active card as Bulk'},
        {keys: ['S'], label: 'Skip active card'},
        {keys: ['Enter'], label: 'Confirm primary action and move to the next card in the bin'},
      ],
    },
  },
  buylist: {
    title: 'Buylist & Trade-In Shortcuts',
    subtitle: 'Process counter trade-in stacks rapidly with automatic offer updates.',
    specificGroup: {
      title: 'Counter Quote Actions',
      items: [
        {keys: ['A'], label: 'Accept active card and advance to next row'},
        {keys: ['X'], label: 'Decline active card and advance to next row'},
        {
          keys: ['1', '–', '5'],
          label: 'Set Condition (1 NM · 2 LP · 3 MP · 4 HP · 5 DMG)',
          note: 'Recalculates offer unless manually locked',
        },
        {keys: ['+', '-'], label: 'Increase or decrease quantity (minimum 1)'},
        {keys: ['Shift', 'Enter'], label: 'Open Complete Intake & Add to Inventory confirmation'},
      ],
    },
  },
};

interface ShortcutSheetModalProps {
  open: boolean;
  screen: HotkeyScreenId;
  onClose: () => void;
}

export function ShortcutSheetModal({open, screen, onClose}: ShortcutSheetModalProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const config = SCREEN_CONFIG[screen];
  const groups: ShortcutGroup[] = [config.specificGroup, SHARED_NAVIGATION_GROUP];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4 overscroll-contain-strict"
      role="dialog"
      aria-modal="true"
      aria-label={config.title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="animate-sheet-up sm:animate-modal-in w-full sm:max-w-xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden pb-safe">
        <div className="shrink-0 border-b border-slate-200 px-4 sm:px-6 pt-2.5 sm:pt-4 pb-3.5">
          <div aria-hidden="true" className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-emerald-600 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900">{config.title}</h2>
              </div>
              <p className="mt-1 text-sm text-slate-600 leading-relaxed">{config.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close keyboard shortcuts"
              className="inline-flex min-h-[44px] min-w-[44px] -mr-2 -mt-1 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors shrink-0"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain-strict px-4 sm:px-6 py-5 space-y-5">
          {groups.map((group) => (
            <div key={group.title} className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-500">{group.title}</h3>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900">{item.label}</div>
                      {item.note && (
                        <div className="text-xs text-slate-500 mt-0.5">{item.note}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.keys.map((k, idx) =>
                        k === '–' ? (
                          <span key={`${k}-${idx}`} className="text-xs text-slate-400">
                            –
                          </span>
                        ) : (
                          <kbd
                            key={`${k}-${idx}`}
                            className="inline-flex min-w-[26px] items-center justify-center rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono-tabular text-xs font-semibold text-slate-700 shadow-2xs whitespace-nowrap"
                          >
                            {k}
                          </kbd>
                        ),
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <p className="text-xs text-slate-500 leading-relaxed">
            Shortcuts pause automatically while you type in any search bar, form field, or popup, and browser commands like Cmd/Ctrl+F always work normally.
          </p>
        </div>

        <div className="shrink-0 flex items-center justify-end border-t border-slate-200 bg-slate-50/70 px-4 sm:px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] rounded-lg bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

interface HotkeyToolbarControlsProps {
  enabled: boolean;
  onToggleEnabled: (next: boolean) => void;
  onOpenSheet: () => void;
}

export function HotkeyToolbarControls({
  enabled,
  onToggleEnabled,
  onOpenSheet,
}: HotkeyToolbarControlsProps) {
  return (
    <div className="desktop-shortcut-hint hidden md:flex flex-wrap items-center gap-2 shrink-0">
      <button
        type="button"
        onClick={() => onToggleEnabled(!enabled)}
        aria-pressed={enabled}
        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 ${
          enabled
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/70'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
        }`}
      >
        <Keyboard className="h-3.5 w-3.5 shrink-0" />
        <span>Keyboard Shortcuts: {enabled ? 'On' : 'Off'}</span>
      </button>

      <button
        type="button"
        onClick={onOpenSheet}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
      >
        <span>Press</span>
        <kbd className="inline-flex items-center justify-center rounded border border-slate-300 bg-slate-50 px-1.5 py-0 font-mono-tabular text-[11px] font-semibold text-slate-700">
          ?
        </kbd>
        <span>for shortcuts</span>
      </button>
    </div>
  );
}
