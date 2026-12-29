import {AlertTriangle, PauseCircle, Sparkles, Zap} from 'lucide-react';
import {FEATURES} from '@/src/config/features';
import {
  getBillingUsageSummary,
  SCAN_PACK_ADDON,
  type OrgBillingRecord,
} from '@/src/lib/billing/plans';

interface ScanQuotaBannerProps {
  billing: OrgBillingRecord;
  compact?: boolean;
  onBuyScanPack?: () => void;
  onUpgradePlan?: () => void;
  buyingPack?: boolean;
}

export function ScanQuotaBanner({
  billing,
  compact = false,
  onBuyScanPack,
  onUpgradePlan,
  buyingPack = false,
}: ScanQuotaBannerProps) {
  const summary = getBillingUsageSummary(billing);

  return (
    <div className="space-y-3">
      {!compact && (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Monthly AI Scan Allowance
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {FEATURES.buylistEnabled
                  ? 'Tracks card photos processed across Scanning and Buylist this billing cycle.'
                  : 'Tracks card photos processed during Scanning this billing cycle.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {summary.bonusBalance > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-800">
                  <Zap className="h-3 w-3" />
                  <span>{summary.bonusBalance.toLocaleString()} bonus scans</span>
                </span>
              )}
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-800">
                {summary.plan.name}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-semibold text-slate-900">
                {summary.scansUsed.toLocaleString()} / {summary.monthlyCap.toLocaleString()} scans used
              </span>
              <span
                className={`font-semibold ${
                  summary.isAt100Pct
                    ? 'text-red-700'
                    : summary.isAt80Pct
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {summary.totalRemaining.toLocaleString()} remaining · {summary.usagePct}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full rounded-full motion-safe:transition-all motion-safe:duration-200 ${
                  summary.isAt100Pct
                    ? 'bg-red-500'
                    : summary.isAt80Pct
                      ? 'bg-amber-500'
                      : 'bg-emerald-600'
                }`}
                style={{width: `${summary.usagePct}%`}}
              />
            </div>
          </div>
        </div>
      )}

      {summary.isAt80Pct && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
            <div className="text-xs text-amber-950">
              <span className="font-semibold">
                You&apos;ve used {summary.usagePct}% of your monthly scans (
                {summary.scansUsed.toLocaleString()} / {summary.monthlyCap.toLocaleString()}).
              </span>{' '}
              Add a ${SCAN_PACK_ADDON.priceUsd} pack ({SCAN_PACK_ADDON.bonusScans} scans) or upgrade anytime.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onBuyScanPack && (
              <button
                type="button"
                disabled={buyingPack}
                onClick={onBuyScanPack}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Zap className="h-3.5 w-3.5 text-amber-600" />
                <span>Buy {SCAN_PACK_ADDON.bonusScans} Scans (${SCAN_PACK_ADDON.priceUsd})</span>
              </button>
            )}
            {onUpgradePlan && (
              <button
                type="button"
                onClick={onUpgradePlan}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Upgrade Plan</span>
              </button>
            )}
          </div>
        </div>
      )}

      {summary.isPaused && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50/80 px-4 py-3.5"
        >
          <div className="flex items-start gap-2.5">
            <PauseCircle className="h-4 w-4 shrink-0 text-red-700 mt-0.5" />
            <div className="text-xs text-red-950">
              <span className="font-semibold">
                {summary.status === 'expired'
                  ? 'Your 7-day trial has ended — new AI scans are paused.'
                  : summary.status === 'past_due' || summary.status === 'canceled'
                    ? 'Subscription inactive — new AI scans are paused.'
                    : `Monthly scan limit reached (${summary.scansUsed.toLocaleString()} / ${summary.monthlyCap.toLocaleString()}) — new AI scans are paused.`}
              </span>{' '}
              Your existing inventory, orders, Pull Sheets, and analytics remain fully accessible.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onBuyScanPack && (
              <button
                type="button"
                disabled={buyingPack}
                onClick={onBuyScanPack}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Zap className="h-3.5 w-3.5 text-emerald-600" />
                <span>Buy {SCAN_PACK_ADDON.bonusScans} Scans (${SCAN_PACK_ADDON.priceUsd})</span>
              </button>
            )}
            {onUpgradePlan && (
              <button
                type="button"
                onClick={onUpgradePlan}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Upgrade Plan</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
