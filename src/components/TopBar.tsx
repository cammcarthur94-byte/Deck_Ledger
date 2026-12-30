import {BellRing, Menu, Plus, ScanLine, UserCircle2, Zap} from 'lucide-react';
import {FEATURES} from '@/src/config/features';
import {
  getBillingUsageSummary,
  type OrgBillingRecord,
} from '@/src/lib/billing/plans';
import {SETTINGS_NAV_ITEM, SIDEBAR_SECTIONS, type NavViewId} from '@/src/types/domain';

interface TopBarProps {
  activeView: NavViewId;
  runtimeMode: 'demo' | 'supabase';
  userEmail: string;
  orgBilling?: OrgBillingRecord | null;
  actionCount?: number;
  onOpenMobileMenu: () => void;
  onOpenAddInventory: () => void;
  onQuickScan?: () => void;
  onOpenActionCenter?: () => void;
  onOpenAccountModal: () => void;
}

export function TopBar({
  activeView,
  runtimeMode,
  userEmail,
  orgBilling,
  actionCount = 0,
  onOpenMobileMenu,
  onOpenAddInventory,
  onQuickScan,
  onOpenActionCenter,
  onOpenAccountModal,
}: TopBarProps) {
  const scanSummary = orgBilling ? getBillingUsageSummary(orgBilling) : null;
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

  return (
    <header className="sticky top-0 z-20 flex flex-nowrap items-center justify-between gap-2 sm:gap-4 bg-white/95 backdrop-blur-md border-b border-slate-200 pt-safe px-3 sm:px-6 py-2 sm:py-3 print:hidden">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="md:hidden inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 motion-safe:transition-colors motion-safe:duration-150"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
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
        {scanSummary && (
          <button
            type="button"
            onClick={onOpenAccountModal}
            title={`${scanSummary.scansUsed.toLocaleString()} / ${scanSummary.monthlyCap.toLocaleString()} monthly scans used${scanSummary.bonusBalance > 0 ? ` + ${scanSummary.bonusBalance.toLocaleString()} bonus` : ''}`}
            aria-label={`${scanSummary.totalRemaining.toLocaleString()} scans remaining`}
            className={`hidden sm:inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold tabular-nums whitespace-nowrap motion-safe:transition-colors ${
              scanSummary.isPaused || scanSummary.totalRemaining === 0
                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                : scanSummary.isAt80Pct
                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-emerald-200/80 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/70'
            }`}
          >
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span>{scanSummary.totalRemaining.toLocaleString()} scans left</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenAccountModal}
          aria-label={runtimeMode === 'demo' ? 'Demo Workspace account' : `Account ${userEmail}`}
          className="inline-flex min-h-[44px] min-w-[44px] lg:min-h-[40px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap shrink-0"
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
            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/70 hover:text-emerald-800 motion-safe:transition-colors motion-safe:duration-200 whitespace-nowrap shrink-0"
          >
            <ScanLine className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-emerald-600 shrink-0" />
            <span className="hidden sm:inline">Quick Scan</span>
          </button>
        )}

        {onOpenActionCenter && (
          <button
            type="button"
            onClick={onOpenActionCenter}
            title={actionCount > 0 ? `Action Center (${actionCount})` : 'Action Center'}
            aria-label={actionCount > 0 ? `Action Center (${actionCount} items)` : 'Action Center'}
            aria-current={activeView === 'action_center' ? 'page' : undefined}
            className={`relative inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-2.5 sm:px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 motion-safe:transition-colors motion-safe:duration-200 ${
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
        )}

        <button
          type="button"
          onClick={onOpenAddInventory}
          className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 sm:px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 hover:shadow-sm motion-safe:transition-all motion-safe:duration-200 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
          <span>Add Card</span>
        </button>
      </div>
    </header>
  );
}
