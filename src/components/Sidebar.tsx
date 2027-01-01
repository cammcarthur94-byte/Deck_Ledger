import {
  Activity,
  BarChart3,
  BellRing,
  Boxes,
  Camera,
  CreditCard,
  Eraser,
  FileSpreadsheet,
  Filter,
  HandCoins,
  HelpCircle,
  History,
  Layers,
  LayoutDashboard,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Tag,
  X,
  Zap,
} from 'lucide-react';
import {useEffect, useRef, useState, type ComponentType, type TouchEvent} from 'react';
import {FEATURES} from '@/src/config/features';
import {
  getBillingPlanConfig,
  getBillingUsageSummary,
  toBillingPlanId,
  type OrgBillingRecord,
} from '@/src/lib/billing/plans';
import {
  SETTINGS_NAV_ITEM,
  SIDEBAR_SECTIONS,
  type NavViewId,
  type PlanTier,
} from '@/src/types/domain';

interface SidebarProps {
  activeView: NavViewId;
  onSelectView: (view: NavViewId) => void;
  orgName: string;
  planTier: PlanTier;
  actionCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  orgBilling?: OrgBillingRecord | null;
  onOpenAccountModal?: () => void;
  tabletExpanded?: boolean;
  onToggleTabletExpanded?: () => void;
}

const VIEW_ICONS: Record<NavViewId, ComponentType<{className?: string}>> = {
  dashboard: LayoutDashboard,
  action_center: BellRing,
  analytics: BarChart3,
  scanning: Camera,
  scan_sift: Filter,
  scan_history: History,
  inventory: Boxes,
  locations: MapPin,
  csv_center: FileSpreadsheet,
  inventory_cleanup: Eraser,
  listings: Tag,
  listings_new: Tag,
  orders: ShoppingCart,
  buylist: HandCoins,
  price_rules: SlidersHorizontal,
  marketplaces: Store,
  activity_log: Activity,
  settings: Settings,
  pricing: CreditCard,
  help_support: HelpCircle,
};

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1';
const QUICK_TOOL_IDS = new Set<NavViewId>([
  'price_rules',
  'marketplaces',
  'csv_center',
  'locations',
]);
const ALL_NAV_ITEMS = SIDEBAR_SECTIONS.flatMap((section) => section.items);
const QUICK_TOOL_ITEMS = (['price_rules', 'marketplaces', 'csv_center', 'locations'] as NavViewId[])
  .map((id) => ALL_NAV_ITEMS.find((item) => item.id === id))
  .filter((item): item is NonNullable<typeof item> => Boolean(item));

export function Sidebar({
  activeView,
  onSelectView,
  orgName,
  planTier,
  actionCount,
  mobileOpen,
  onCloseMobile,
  orgBilling,
  onOpenAccountModal,
  tabletExpanded = false,
  onToggleTabletExpanded,
}: SidebarProps) {
  const scanSummary = orgBilling ? getBillingUsageSummary(orgBilling) : null;
  const planLabel = planTier.charAt(0).toUpperCase() + planTier.slice(1);
  const touchStartXRef = useRef<number | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const onCloseMobileRef = useRef(onCloseMobile);
  onCloseMobileRef.current = onCloseMobile;
  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && localStorage.getItem('deckledger_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('deckledger_sidebar_collapsed', desktopCollapsed ? '1' : '0');
    } catch {
      // Non-fatal
    }
  }, [desktopCollapsed]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousBodyOverflow =
      typeof document !== 'undefined' ? document.body.style.overflow : '';
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }
    const getFocusable = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter(
        (element) =>
          !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true',
      );
    const focusTimer = window.setTimeout(() => {
      const target = getFocusable()[0] ?? drawerRef.current;
      target?.focus({preventScroll: true});
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseMobileRef.current();
        return;
      }
      if (event.key !== 'Tab' || !drawerRef.current) return;
      const focusables = getFocusable();
      if (focusables.length === 0) {
        event.preventDefault();
        drawerRef.current.focus({preventScroll: true});
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !drawerRef.current.contains(active)) {
          event.preventDefault();
          last.focus({preventScroll: true});
        }
      } else if (active === last || !drawerRef.current.contains(active)) {
        event.preventDefault();
        first.focus({preventScroll: true});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      if (typeof document !== 'undefined') {
        document.body.style.overflow = previousBodyOverflow;
      }
      if (previousFocus?.isConnected) {
        previousFocus.focus({preventScroll: true});
      }
    };
  }, [mobileOpen]);

  const toggleDesktopCollapsed = () => setDesktopCollapsed((prev) => !prev);

  const handleDrawerTouchStart = (e: TouchEvent<HTMLElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleDrawerTouchEnd = (e: TouchEvent<HTMLElement>) => {
    const startX = touchStartXRef.current;
    const endX = e.changedTouches[0]?.clientX ?? null;
    touchStartXRef.current = null;
    if (startX !== null && endX !== null && startX - endX > 64) {
      onCloseMobile();
    }
  };

  const renderFullNav = (mode: 'desktop' | 'drawer' | 'tablet-expanded') => (
    <div
      className={`flex h-full flex-col bg-white border-r border-slate-200 ${
        mode === 'drawer' ? 'pt-safe pb-safe pl-safe pr-[env(safe-area-inset-right)]' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 min-h-[52px]">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 overflow-hidden">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
            <Layers className="h-4 w-4" />
          </div>
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
            DeckLedger
          </span>
        </div>

        {mode === 'drawer' && (
          <button
            type="button"
            onClick={onCloseMobile}
            className={`inline-flex shrink-0 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 ${FOCUS_RING}`}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        )}

        {mode === 'desktop' && (
          <button
            type="button"
            onClick={toggleDesktopCollapsed}
            className={`inline-flex shrink-0 min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors ${FOCUS_RING}`}
            aria-label="Collapse sidebar navigation"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}

        {mode === 'tablet-expanded' && onToggleTabletExpanded && (
          <button
            type="button"
            onClick={onToggleTabletExpanded}
            className={`inline-flex shrink-0 min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 ${FOCUS_RING}`}
            aria-label="Collapse sidebar to icon rail"
            title="Collapse sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70">
        {orgName ? (
          <>
            <div className="text-xs font-semibold text-slate-900 leading-snug">{orgName}</div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              <span>{getBillingPlanConfig(toBillingPlanId(planTier)).name} Plan</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span>Shop Workspace</span>
            </div>
          </>
        ) : (
          <div className="space-y-1.5 py-0.5" aria-label="Loading workspace">
            <div className="h-3.5 w-28 rounded bg-slate-200/80 animate-pulse" />
            <div className="h-3 w-36 rounded bg-slate-200/60 animate-pulse" />
          </div>
        )}
      </div>

      <nav
        className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain-strict px-3 py-2.5 space-y-3"
        aria-label="Workspace navigation"
      >
        {mode === 'drawer' && QUICK_TOOL_ITEMS.length > 0 && (
          <div>
            <div className="px-2.5 mb-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
              Quick Tools
            </div>
            <ul className="space-y-0.5 rounded-xl border border-emerald-100 bg-emerald-50/40 p-1.5">
              {QUICK_TOOL_ITEMS.map((item) => {
                const Icon = VIEW_ICONS[item.id];
                const isActive =
                  activeView === item.id ||
                  (item.id === 'listings' && activeView === 'listings_new');
                return (
                  <li key={`quick-${item.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectView(item.id);
                        onCloseMobile();
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      className={`w-full flex items-center justify-between gap-2 px-3 min-h-[44px] py-2 rounded-xl text-sm motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap ${FOCUS_RING} ${
                        isActive
                          ? 'bg-white text-emerald-700 font-semibold shadow-xs'
                          : 'font-medium text-slate-700 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            isActive ? 'text-emerald-600' : 'text-slate-500'
                          }`}
                        />
                        <span>{item.label}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {SIDEBAR_SECTIONS.map((section) => (
          <div key={section.key}>
            <div className="px-2.5 mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {section.label}
            </div>
            <ul className="space-y-0.5">
              {section.items
                .filter(
                  (item) =>
                    item.id !== 'action_center' &&
                    (item.id !== 'buylist' || FEATURES.buylistEnabled) &&
                    !(mode === 'drawer' && QUICK_TOOL_IDS.has(item.id)),
                )
                .map((item) => {
                const Icon = VIEW_ICONS[item.id];
                const isActive =
                  activeView === item.id ||
                  (item.id === 'listings' && activeView === 'listings_new');
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectView(item.id);
                        onCloseMobile();
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      className={`w-full flex items-center justify-between gap-2 px-3 rounded-xl text-sm motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap ${FOCUS_RING} ${
                        mode === 'drawer' ? 'min-h-[44px] py-2' : 'min-h-[32px] py-1.5'
                      } ${
                        isActive
                          ? 'bg-emerald-50 text-emerald-700 font-semibold'
                          : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            isActive ? 'text-emerald-600' : 'text-slate-400'
                          }`}
                        />
                        <span>{item.label}</span>
                      </span>
                      {item.id === 'action_center' && actionCount > 0 && (
                        <span className="rounded-full border border-amber-200/70 bg-amber-100 px-2 py-0.5 tabular-nums text-[11px] font-semibold leading-none text-amber-800">
                          {actionCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-slate-200/80 px-3 py-2.5 space-y-1.5">
        {scanSummary && (
          <button
            type="button"
            onClick={() => {
              if (onOpenAccountModal) {
                onOpenAccountModal();
              } else {
                onSelectView('pricing');
              }
              onCloseMobile();
            }}
            title={`${scanSummary.scansUsed.toLocaleString()} / ${scanSummary.monthlyCap.toLocaleString()} monthly scans used${scanSummary.bonusBalance > 0 ? ` + ${scanSummary.bonusBalance.toLocaleString()} bonus` : ''}`}
            aria-label={`${scanSummary.totalRemaining.toLocaleString()} scans remaining`}
            className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-semibold tabular-nums whitespace-nowrap motion-safe:transition-colors ${FOCUS_RING} ${
              scanSummary.isPaused || scanSummary.totalRemaining === 0
                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                : scanSummary.isAt80Pct
                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-emerald-200/80 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/70'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>{scanSummary.totalRemaining.toLocaleString()} scans left</span>
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onSelectView(SETTINGS_NAV_ITEM.id);
            onCloseMobile();
          }}
          className={`w-full flex items-center gap-2.5 px-3 rounded-xl text-sm motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap ${FOCUS_RING} ${
            mode === 'drawer' ? 'min-h-[44px] py-2' : 'min-h-[36px] py-1.5'
          } ${
            activeView === SETTINGS_NAV_ITEM.id
              ? 'bg-emerald-50 text-emerald-700 font-semibold'
              : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Settings
            className={`h-4 w-4 shrink-0 ${
              activeView === SETTINGS_NAV_ITEM.id ? 'text-emerald-600' : 'text-slate-400'
            }`}
          />
          <span>{SETTINGS_NAV_ITEM.label}</span>
        </button>
      </div>
    </div>
  );

  const renderRailNav = (onExpand?: () => void, ariaLabel = 'Workspace navigation') => (
    <div className="flex h-full flex-col items-center bg-white border-r border-slate-200">
      <div className="flex flex-col items-center gap-2 py-3 border-b border-slate-200 w-full">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white"
          title="DeckLedger"
        >
          <Layers className="h-4 w-4" />
        </div>
        {onExpand && (
          <button
            type="button"
            onClick={onExpand}
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors ${FOCUS_RING}`}
            aria-label="Expand sidebar navigation"
            title="Expand sidebar"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}
      </div>

      <nav
        className="flex-1 w-full overflow-y-auto overscroll-contain-strict py-3 px-2 space-y-3"
        aria-label={ariaLabel}
      >
        {SIDEBAR_SECTIONS.map((section, secIdx) => (
          <div
            key={section.key}
            className={secIdx > 0 ? 'pt-2 border-t border-slate-100' : undefined}
          >
            <ul className="flex flex-col items-center gap-1">
              {section.items
                .filter(
                  (item) =>
                    item.id !== 'action_center' &&
                    (item.id !== 'buylist' || FEATURES.buylistEnabled),
                )
                .map((item) => {
                const Icon = VIEW_ICONS[item.id];
                const isActive =
                  activeView === item.id ||
                  (item.id === 'listings' && activeView === 'listings_new');
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelectView(item.id)}
                      title={item.label}
                      aria-label={item.label}
                      aria-current={isActive ? 'page' : undefined}
                      className={`relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl motion-safe:transition-colors motion-safe:duration-150 ${FOCUS_RING} ${
                        isActive
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-5 w-5 shrink-0" />
                      {item.id === 'action_center' && actionCount > 0 && (
                        <span className="absolute right-1 top-1 min-w-[16px] rounded-full bg-amber-500 px-1 text-center tabular-nums text-[10px] font-bold leading-4 text-white">
                          {actionCount > 9 ? '9+' : actionCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 w-full border-t border-slate-200/80 py-2.5 px-2 flex flex-col items-center gap-1.5">
        {scanSummary && (
          <button
            type="button"
            onClick={() => {
              if (onOpenAccountModal) {
                onOpenAccountModal();
              } else {
                onSelectView('pricing');
              }
            }}
            title={`${scanSummary.totalRemaining.toLocaleString()} scans left`}
            aria-label={`${scanSummary.totalRemaining.toLocaleString()} scans remaining`}
            className={`inline-flex min-h-[38px] min-w-[44px] items-center justify-center rounded-xl border px-1.5 text-[10px] font-bold tabular-nums motion-safe:transition-colors ${FOCUS_RING} ${
              scanSummary.isPaused || scanSummary.totalRemaining === 0
                ? 'border-red-200 bg-red-50 text-red-700'
                : scanSummary.isAt80Pct
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-emerald-200/80 bg-emerald-50/70 text-emerald-800'
            }`}
          >
            <Zap className="h-3.5 w-3.5 shrink-0" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onSelectView(SETTINGS_NAV_ITEM.id)}
          title={SETTINGS_NAV_ITEM.label}
          aria-label={SETTINGS_NAV_ITEM.label}
          aria-current={activeView === SETTINGS_NAV_ITEM.id ? 'page' : undefined}
          className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl motion-safe:transition-colors motion-safe:duration-150 ${FOCUS_RING} ${
            activeView === SETTINGS_NAV_ITEM.id
              ? 'bg-emerald-50 text-emerald-700'
              : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Settings className="h-5 w-5 shrink-0" />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop (1280px+): collapsible between 256px sidebar and 68px icon rail */}
      <aside
        className={`hidden xl:block sticky top-0 h-screen shrink-0 overflow-x-hidden transition-[width] duration-200 ${
          desktopCollapsed ? 'w-[68px]' : 'w-64'
        }`}
      >
        {desktopCollapsed
          ? renderRailNav(toggleDesktopCollapsed, 'Collapsed workspace navigation')
          : renderFullNav('desktop')}
      </aside>

      {/* Tablet (768px–1279px): collapsible icon rail (68px) <-> expanded sidebar (256px) */}
      <aside
        className={`hidden md:block xl:hidden sticky top-0 h-screen shrink-0 overflow-x-hidden transition-[width] duration-200 ${
          tabletExpanded ? 'w-64' : 'w-[68px]'
        }`}
      >
        {tabletExpanded
          ? renderFullNav('tablet-expanded')
          : renderRailNav(onToggleTabletExpanded, 'Tablet workspace navigation')}
      </aside>

      {/* Phone (< 768px): slide-out navigation drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden overscroll-contain-strict"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside
            ref={drawerRef}
            tabIndex={-1}
            onTouchStart={handleDrawerTouchStart}
            onTouchEnd={handleDrawerTouchEnd}
            className="relative z-50 w-72 max-w-[85vw] h-[100dvh] pr-[env(safe-area-inset-right)] shadow-xl outline-none"
          >
            {renderFullNav('drawer')}
          </aside>
        </div>
      )}
    </>
  );
}
