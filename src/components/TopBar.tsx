import {BellRing, ChevronRight, Plus, ScanLine, UserCircle2} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import {FEATURES} from '@/src/config/features';
import type {OrgBillingRecord} from '@/src/lib/billing/plans';
import {SETTINGS_NAV_ITEM, SIDEBAR_SECTIONS, type NavViewId} from '@/src/types/domain';

export interface TopBarUrgentAlert {
  id: string;
  label: string;
  detail?: string;
  onClick: () => void;
}

interface TopBarProps {
  activeView: NavViewId;
  runtimeMode: 'demo' | 'supabase';
  userEmail: string;
  orgBilling?: OrgBillingRecord | null;
  actionCount?: number;
  urgentAlerts?: TopBarUrgentAlert[];
  onOpenAddInventory: () => void;
  onQuickScan?: () => void;
  onOpenActionCenter?: () => void;
  onOpenAccountModal: () => void;
}

export function TopBar({
  activeView,
  runtimeMode,
  userEmail,
  orgBilling: _orgBilling,
  actionCount = 0,
  urgentAlerts = [],
  onOpenAddInventory,
  onQuickScan,
  onOpenActionCenter,
  onOpenAccountModal,
}: TopBarProps) {
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const bellContainerRef = useRef<HTMLDivElement>(null);
  const bellButtonRef = useRef<HTMLButtonElement>(null);

  const closePopover = (returnFocus: boolean) => {
    setNotificationsOpen(false);
    if (returnFocus) {
      window.setTimeout(() => bellButtonRef.current?.focus({preventScroll: true}), 0);
    }
  };

  useEffect(() => {
    if (!notificationsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!bellContainerRef.current?.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setNotificationsOpen(false);
      bellButtonRef.current?.focus({preventScroll: true});
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [notificationsOpen]);

  let sectionLabel = 'Overview';
  let subSectionLabel: string | null = null;
  let viewLabel = 'Dashboard';
  if (activeView === 'listings_new') {
    sectionLabel = 'Sales';
    subSectionLabel = 'Listings';
    viewLabel = 'Create Listings';
  } else if (activeView === SETTINGS_NAV_ITEM.id) {
    sectionLabel = 'Workspace';
    viewLabel = SETTINGS_NAV_ITEM.label;
  } else {
    for (const sec of SIDEBAR_SECTIONS) {
      const found = sec.items.find(
        (i) => i.id === activeView && (i.id !== 'buylist' || FEATURES.buylistEnabled),
      );
      if (found) {
        sectionLabel = sec.label;
        viewLabel = found.label;
        break;
      }
    }
  }

  const addCardIsSecondary = new Set<NavViewId>([
    'listings',
    'orders',
    'price_rules',
    'csv_center',
  ]).has(activeView);
  const previewAlerts = urgentAlerts.slice(0, 3);

  return (
    <header className="sticky top-0 z-20 flex flex-nowrap items-center justify-between gap-2 sm:gap-4 bg-white/95 backdrop-blur-md border-b border-slate-200 pt-safe px-3 sm:px-6 py-2 sm:py-3 print:hidden">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline text-slate-500 whitespace-nowrap">{sectionLabel}</span>
          <span className="hidden sm:inline text-slate-300" aria-hidden="true">/</span>
          {subSectionLabel && (
            <>
              <span className="hidden sm:inline text-slate-500 whitespace-nowrap">{subSectionLabel}</span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">/</span>
            </>
          )}
          <h1 className="text-sm sm:text-base font-semibold text-slate-900 truncate">{viewLabel}</h1>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onOpenAccountModal}
          aria-label={runtimeMode === 'demo' ? 'Demo Workspace account' : `Account ${userEmail}`}
          className="inline-flex min-h-[44px] min-w-[44px] lg:min-h-[40px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
        >
          <UserCircle2 className="h-5 w-5 sm:h-4 sm:w-4 text-slate-500 shrink-0" />
          <span className="hidden md:inline">
            {runtimeMode === 'demo' ? 'Demo Workspace' : userEmail}
          </span>
        </button>

        {onQuickScan && activeView !== 'scanning' && (
          <button
            type="button"
            onClick={onQuickScan}
            aria-label="Quick Scan"
            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/70 hover:text-emerald-800 motion-safe:transition-colors motion-safe:duration-200 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
          >
            <ScanLine className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-emerald-600 shrink-0" />
            <span className="hidden sm:inline">Quick Scan</span>
          </button>
        )}

        {onOpenActionCenter && (
          <div ref={bellContainerRef} className="relative shrink-0">
            <button
              ref={bellButtonRef}
              type="button"
              onClick={() => setNotificationsOpen((prev) => !prev)}
              title={actionCount > 0 ? `Needs Attention (${actionCount})` : 'Notifications'}
              aria-label={
                actionCount > 0
                  ? `Notifications, ${actionCount} urgent ${actionCount === 1 ? 'alert' : 'alerts'}`
                  : 'Notifications'
              }
              aria-haspopup="dialog"
              aria-expanded={notificationsOpen}
              aria-current={activeView === 'action_center' ? 'page' : undefined}
              className={`relative inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-2.5 sm:px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 motion-safe:transition-colors motion-safe:duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 ${
                activeView === 'action_center'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-amber-300 hover:bg-amber-50/70 hover:text-amber-900'
              }`}
            >
              <BellRing
                className={`h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0 ${
                  activeView === 'action_center'
                    ? 'text-emerald-600'
                    : actionCount > 0
                      ? 'text-amber-600'
                      : 'text-slate-500'
                }`}
              />
              {actionCount > 0 && (
                <span className="rounded-full border border-amber-200/80 bg-amber-100 px-1.5 py-0.5 tabular-nums text-[11px] font-semibold leading-none text-amber-800">
                  {actionCount}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div
                role="dialog"
                aria-label="Notifications and urgent alerts"
                className="fixed left-3 right-3 top-[calc(3.75rem+env(safe-area-inset-top,0px))] z-50 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl md:absolute md:left-auto md:right-0 md:top-full md:mt-2 md:w-[360px] md:max-w-[calc(100vw-1.5rem)] animate-modal-in"
              >
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Needs Attention</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {actionCount} urgent {actionCount === 1 ? 'alert' : 'alerts'}
                    </div>
                  </div>
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums">
                    {actionCount}
                  </span>
                </div>

                {previewAlerts.length > 0 ? (
                  <ul className="divide-y divide-slate-100">
                    {previewAlerts.map((alert) => (
                      <li key={alert.id}>
                        <button
                          type="button"
                          onClick={() => {
                            closePopover(false);
                            alert.onClick();
                          }}
                          className="flex w-full min-h-[44px] items-start justify-between gap-2 px-4 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
                        >
                          <span className="min-w-0">
                            <span className="block text-xs font-semibold text-slate-900">
                              {alert.label}
                            </span>
                            {alert.detail && (
                              <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                                {alert.detail}
                              </span>
                            )}
                          </span>
                          <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="px-4 py-5 text-xs text-slate-500">
                    No urgent alerts right now.
                  </div>
                )}

                <div className="border-t border-slate-100 bg-slate-50/70 p-2">
                  <button
                    type="button"
                    onClick={() => {
                      closePopover(false);
                      onOpenActionCenter();
                    }}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 lg:min-h-[36px]"
                  >
                    Open Action Center
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onOpenAddInventory}
          aria-label="Add Card"
          title="Add Card"
          className={`inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-0 items-center justify-center gap-1.5 rounded-xl px-0 sm:px-4 py-2 text-xs font-semibold motion-safe:transition-all motion-safe:duration-200 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 ${
            addCardIsSecondary
              ? 'border border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-slate-50'
              : 'bg-emerald-600 text-white shadow-xs hover:bg-emerald-700 hover:shadow-sm'
          }`}
        >
          <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
          <span className="hidden sm:inline">Add Card</span>
        </button>
      </div>
    </header>
  );
}
