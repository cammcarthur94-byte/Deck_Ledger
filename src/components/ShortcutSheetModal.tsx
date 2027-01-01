import {Keyboard} from 'lucide-react';
import {Button} from '@/src/components/ui/Button';
import {Modal} from '@/src/components/ui/Modal';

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
  if (!open) {
    return null;
  }

  const config = SCREEN_CONFIG[screen];
  const groups: ShortcutGroup[] = [config.specificGroup, SHARED_NAVIGATION_GROUP];

  return (
    <Modal
      onClose={onClose}
      ariaLabel={config.title}
      title={
        <span className="flex items-center gap-2">
          <Keyboard className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{config.title}</span>
        </span>
      }
      subtitle={config.subtitle}
      closeButtonLabel="Close keyboard shortcuts"
      maxWidth="max-w-xl"
      mobileSheet
      bodyClassName="space-y-5 px-4 py-5 sm:px-6"
      footer={
        <div className="flex justify-end">
          <Button onClick={onClose} className="w-full sm:w-auto">
            Done
          </Button>
        </div>
      }
    >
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
    </Modal>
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
      <Button
        variant={enabled ? 'soft' : 'secondary'}
        size="compact"
        onClick={() => onToggleEnabled(!enabled)}
        aria-pressed={enabled}
        icon={<Keyboard className="h-3.5 w-3.5 shrink-0" />}
      >
        <span>Keyboard Shortcuts: {enabled ? 'On' : 'Off'}</span>
      </Button>

      <Button
        variant="secondary"
        size="compact"
        onClick={onOpenSheet}
        className="px-2.5"
      >
        <span>Press</span>
        <kbd className="inline-flex items-center justify-center rounded border border-slate-300 bg-slate-50 px-1.5 py-0 font-mono-tabular text-[11px] font-semibold text-slate-700">
          ?
        </kbd>
        <span>for shortcuts</span>
      </Button>
    </div>
  );
}
