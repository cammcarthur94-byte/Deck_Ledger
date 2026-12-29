import {AlertTriangle, Boxes, Plus, Sparkles} from 'lucide-react';
import {
  getInventoryUsageSummary,
  INVENTORY_PACK_ADDON,
  type OrgBillingRecord,
} from '@/src/lib/billing/plans';

interface InventoryQuotaBannerProps {
  billing: OrgBillingRecord;
  currentInventoryCount: number;
  compact?: boolean;
  onUpgradePlan?: () => void;
  onAddInventoryPack?: () => void;
  addingPack?: boolean;
}

export function InventoryQuotaBanner({
  billing,
  currentInventoryCount,
  compact = false,
  onUpgradePlan,
  onAddInventoryPack,
  addingPack = false,
}: InventoryQuotaBannerProps) {
  const summary = getInventoryUsageSummary(billing, currentInventoryCount);

  if (compact && !summary.isAt90Pct && !summary.isAtLimit) {
    return null;
  }

  return (
    <div className="space-y-3">
      {!compact && (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Active Inventory Slots
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tracks active inventory records across your workspace. Stack +50k slot packs anytime.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {summary.entitlements.inventoryPackQty > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-800">
                  <Plus className="h-3 w-3" />
                  <span>
                    +{(summary.entitlements.inventoryPackQty * INVENTORY_PACK_ADDON.slotIncrement).toLocaleString()} add-on slots
                  </span>
                </span>
              )}
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-800">
                {summary.entitlements.plan.name}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-semibold text-slate-900">
                {summary.limit === null
                  ? `${summary.used.toLocaleString()} active items · Unlimited`
                  : `${summary.used.toLocaleString()} / ${summary.limit.toLocaleString()} inventory slots used`}
              </span>
              {summary.limit !== null && summary.remaining !== null && (
                <span
                  className={`font-semibold ${
                    summary.isAtLimit
                      ? 'text-red-700'
                      : summary.isAt90Pct
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {summary.remaining.toLocaleString()} remaining · {summary.usagePct}%
                </span>
              )}
            </div>
            {summary.limit !== null && (
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full motion-safe:transition-all motion-safe:duration-200 ${
                    summary.isAtLimit
                      ? 'bg-red-500'
                      : summary.isAt90Pct
                        ? 'bg-amber-500'
                        : 'bg-emerald-600'
                  }`}
                  style={{width: `${summary.usagePct}%`}}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {(summary.isAt90Pct || summary.isAtLimit) && summary.limit !== null && (
        <div
          role={summary.isAtLimit ? 'alert' : 'status'}
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 ${
            summary.isAtLimit
              ? 'border-red-200 bg-red-50/80'
              : 'border-amber-200 bg-amber-50/80'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {summary.isAtLimit ? (
              <Boxes className="h-4 w-4 shrink-0 text-red-700 mt-0.5" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
            )}
            <div className={`text-xs ${summary.isAtLimit ? 'text-red-950' : 'text-amber-950'}`}>
              <span className="font-semibold tabular-nums">
                You&apos;re using {summary.used.toLocaleString()} of {summary.limit.toLocaleString()} inventory slots
              </span>{' '}
              — upgrade to Scale or add +50k slots.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onAddInventoryPack && (
              <button
                type="button"
                disabled={addingPack}
                onClick={onAddInventoryPack}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-emerald-600" />
                <span>Add +50k Slots (+${INVENTORY_PACK_ADDON.priceUsd}/mo)</span>
              </button>
            )}
            {onUpgradePlan && (
              <button
                type="button"
                onClick={onUpgradePlan}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>View Plans</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
