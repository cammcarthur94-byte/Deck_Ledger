import {BellRing, Check, ChevronRight, Plus, ScanLine, UserCircle2} from 'lucide-react';
import {useEffect, useRef, useState, type CSSProperties} from 'react';
import {FEATURES} from '@/src/config/features';
import type {OrgBillingRecord} from '@/src/lib/billing/plans';
import {SETTINGS_NAV_ITEM, SIDEBAR_SECTIONS, type NavViewId} from '@/src/types/domain';

export interface TopBarUrgentAlert {
  id: string;
  label: string;
  detail?: string;
  count?: number;
  onClick: () => void;
}

function alertKey(alert: TopBarUrgentAlert): string {
  return `${alert.id}:${alert.count ?? 1}`;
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
  onUnreadCountChange?: (count: number) => void;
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
  onUnreadCountChange,
}: TopBarProps) {
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [mobilePanelTop, setMobilePanelTop] = useState<number | null>(null);
  const [acknowledgedAlertKeys, setAcknowledgedAlertKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const headerRef = useRef<HTMLElement>(null);
  const bellContainerRef = useRef<HTMLDivElement>(null);
  const bellButtonRef = useRef<HTMLButtonElement>(null);

  const closePopover = (returnFocus: boolean) => {
    setNotificationsOpen(false);
    if (returnFocus) {
      window.setTimeout(() => bellButtonRef.current?.focus({preventScroll: true}), 0);
    }
  };

  useEffect(() => {
    setAcknowledgedAlertKeys((prev) => {
      if (prev.size === 0) return prev;
      const validKeys = new Set(urgentAlerts.map(alertKey));
      const next = new Set(Array.from(prev).filter((key) => validKeys.has(key)));
      return next.size === prev.size ? prev : next;
    });
  }, [urgentAlerts]);

  const markAlertRead = (alert: TopBarUrgentAlert) => {
    setAcknowledgedAlertKeys((prev) => {
      const next = new Set(prev);
      next.add(alertKey(alert));
      return next;
    });
  };

  useEffect(() => {
    if (!notificationsOpen) return;
    const update = () => {
      const header = headerRef.current;
      if (!header) return;
      const next = Math.round(header.getBoundingClientRect().bottom + 8);
      setMobilePanelTop((prev) => (prev === next ? prev : next));
    };
    update();
    window.addEventListener('scroll', update, {passive: true});
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [notificationsOpen]);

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
    'listings_new',
    'orders',
    'price_rules',
    'csv_center',
    'inventory',
    'locations',
    'scanning',
    'scan_sift',
    'marketplaces',
    'settings',
    'buylist',
    'pricing',
  ]).has(activeView);
  const remainingAlerts = urgentAlerts.filter(
    (alert) => !acknowledgedAlertKeys.has(alertKey(alert)),
  );
  const acknowledgedCount = urgentAlerts.reduce(
    (sum, alert) =>
      acknowledgedAlertKeys.has(alertKey(alert)) ? sum + (alert.count ?? 1) : sum,
    0,
  );
  const unreadCount =
    urgentAlerts.length === 0
      ? actionCount
      : remainingAlerts.length === 0
        ? 0
        : Math.max(0, actionCount - acknowledgedCount);
  const previewAlerts = remainingAlerts.slice(0, 3);

  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [onUnreadCountChange, unreadCount]);

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-20 flex flex-nowrap items-center justify-between gap-2 sm:gap-4 bg-white/95 backdrop-blur-md border-b border-slate-200 pt-safe px-3 sm:px-6 py-2 sm:py-3 print:hidden"
    >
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
              title={unreadCount > 0 ? `Needs Attention (${unreadCount})` : 'Notifications'}
              aria-label={
                unreadCount > 0
                  ? `Notifications, ${unreadCount} urgent ${unreadCount === 1 ? 'alert' : 'alerts'}`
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
                    : unreadCount > 0
                      ? 'text-amber-600'
                      : 'text-slate-500'
                }`}
              />
              {unreadCount > 0 && (
                <span className="rounded-full border border-amber-200/80 bg-amber-100 px-1.5 py-0.5 tabular-nums text-[11px] font-semibold leading-none text-amber-800">
                  {unreadCount}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div
                role="dialog"
                aria-label="Notifications and urgent alerts"
                style={
                  mobilePanelTop !== null
                    ? ({'--notification-panel-top': `${mobilePanelTop}px`} as CSSProperties)
                    : undefined
                }
                className="fixed left-3 right-3 top-[var(--notification-panel-top,calc(3.75rem+env(safe-area-inset-top,0px)))] z-50 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl md:absolute md:left-auto md:right-0 md:top-full md:mt-2 md:w-[360px] md:max-w-[calc(100vw-1.5rem)] animate-modal-in"
              >
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">Needs Attention</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {unreadCount} urgent {unreadCount === 1 ? 'alert' : 'alerts'}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {previewAlerts.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setAcknowledgedAlertKeys(new Set(urgentAlerts.map(alertKey)))
                        }
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 lg:min-h-[32px]"
                      >
                        Mark all read
                      </button>
                    )}
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums">
                      {unreadCount}
                    </span>
                  </div>
                </div>

                {previewAlerts.length > 0 ? (
                  <ul className="divide-y divide-slate-100">
                    {previewAlerts.map((alert) => (
                      <li key={alertKey(alert)} className="flex items-start">
                        <button
                          type="button"
                          onClick={() => {
                            closePopover(false);
                            alert.onClick();
                          }}
                          className="flex min-h-[44px] min-w-0 flex-1 items-start justify-between gap-2 px-4 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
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
                        <button
                          type="button"
                          onClick={() => markAlertRead(alert)}
                          aria-label={`Mark ${alert.label} as read`}
                          title="Mark as read"
                          className="mr-2 mt-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 lg:min-h-[32px] lg:min-w-[32px]"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="px-4 py-5 text-xs text-slate-500">
                    <div className="font-semibold text-slate-700">You&apos;re all caught up.</div>
                    <div className="mt-0.5">No urgent alerts right now.</div>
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
      </div>
    </header>
  );
}
