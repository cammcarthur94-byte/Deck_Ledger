import {ArrowLeft, Check, CreditCard, ShieldCheck, Sparkles, Zap} from 'lucide-react';
import {useState} from 'react';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  BILLING_PLANS,
  PAID_SUBSCRIPTION_PLANS,
  SCAN_PACK_ADDON,
  type BillingInterval,
  type BillingPlanId,
  type OrgBillingRecord,
} from '@/src/lib/billing/plans';

interface PricingViewProps {
  billing: OrgBillingRecord;
  onStartCheckout: (params: {
    purchaseType: 'subscription' | 'scan_pack_250';
    planId?: BillingPlanId;
    interval?: BillingInterval;
  }) => Promise<void>;
  onOpenPortal: () => Promise<void>;
  onBackToSettings: () => void;
}

export function PricingView({
  billing,
  onStartCheckout,
  onOpenPortal,
  onBackToSettings,
}: PricingViewProps) {
  const {pushToast} = useToast();
  const [interval, setInterval] = useState<BillingInterval>('monthly');
  const [loadingTarget, setLoadingTarget] = useState<string | null>(null);
  const trialPlan = BILLING_PLANS[0];

  const handleCheckout = async (params: {
    purchaseType: 'subscription' | 'scan_pack_250';
    planId?: BillingPlanId;
  }) => {
    const key =
      params.purchaseType === 'scan_pack_250'
        ? 'scan_pack_250'
        : `${params.planId ?? 'shop_pro'}_${interval}`;
    setLoadingTarget(key);
    try {
      await onStartCheckout({
        purchaseType: params.purchaseType,
        planId: params.planId,
        interval,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not start checkout',
        description: err instanceof Error ? err.message : 'Please try again in a moment.',
      });
    } finally {
      setLoadingTarget(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBackToSettings}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Billing &amp; Usage</span>
          </button>
          <h2 className="text-lg font-bold text-slate-900">
            Simple, predictable plans for card shops
          </h2>
          <p className="text-xs text-slate-500">
            All 12 TCG &amp; sports games included · No long-term contracts · Upgrade or cancel anytime
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Monthly / Annual Sliding Toggle */}
          <div className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setInterval('monthly')}
              className={`min-h-[36px] rounded-full px-3.5 py-1 text-xs font-semibold motion-safe:transition-colors ${
                interval === 'monthly'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setInterval('annual')}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-semibold motion-safe:transition-colors ${
                interval === 'annual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Annual</span>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                Save ~20%
              </span>
            </button>
          </div>

          {billing.stripe_customer_id && (
            <button
              type="button"
              onClick={() => void onOpenPortal()}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <CreditCard className="h-3.5 w-3.5 text-slate-600" />
              <span>Manage Subscription</span>
            </button>
          )}
        </div>
      </div>

      {/* 3 Main Subscription Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        {PAID_SUBSCRIPTION_PLANS.map((plan) => {
          const isCurrent = billing.plan_id === plan.id && billing.status === 'active';
          const priceUsd =
            interval === 'annual' ? plan.annualMonthlyPriceUsd : plan.monthlyPriceUsd;
          const btnKey = `${plan.id}_${interval}`;
          return (
            <div
              key={plan.id}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] ${
                plan.popular
                  ? 'border-emerald-500 ring-1 ring-emerald-500/20'
                  : 'border-slate-200/80'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-slate-900">{plan.name}</h3>
                  {plan.popular && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      <Sparkles className="h-3 w-3" />
                      <span>Most Popular</span>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-500">{plan.tagline}</p>

                <div className="mt-4 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-3xl font-bold text-slate-900">US${priceUsd}</span>
                  <span className="text-xs font-medium text-slate-500">/mo</span>
                  {interval === 'annual' && (
                    <span className="ml-1 text-[11px] text-emerald-700 font-semibold">
                      (US${plan.annualBilledUsd}/yr)
                    </span>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs tabular-nums">
                  <div>
                    <div className="text-[11px] text-slate-500">Monthly Scans</div>
                    <div className="font-bold text-slate-900">
                      {plan.monthlyScanCap.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Team Seats</div>
                    <div className="font-bold text-slate-900">{plan.seats}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Channels</div>
                    <div className="font-bold text-slate-900">{plan.channelsLabel}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Active Cards</div>
                    <div className="font-bold text-slate-900">
                      {plan.activeCardsCap.toLocaleString()}
                    </div>
                  </div>
                </div>

                <ul className="mt-4 space-y-2 text-xs text-slate-600">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent || loadingTarget !== null}
                onClick={() => void handleCheckout({purchaseType: 'subscription', planId: plan.id})}
                className={`mt-6 w-full min-h-[44px] rounded-xl px-4 py-2.5 text-xs font-semibold motion-safe:transition-colors ${
                  isCurrent
                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                    : plan.popular
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                } disabled:opacity-60`}
              >
                {loadingTarget === btnKey
                  ? 'Opening checkout...'
                  : isCurrent
                    ? 'Current Plan'
                    : `Choose ${plan.name}`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Horizontal Callout Strip: 7-Day Trial & $5 Scan Pack */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-900">{trialPlan.name}</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                US$0 · 7 days
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {trialPlan.monthlyScanCap} scans (hard cap) · {trialPlan.seats} seat ·{' '}
              {trialPlan.channelsLabel} · Up to {trialPlan.activeCardsCap} active cards.
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-600">
            {billing.plan_id === 'trial' ? 'Active on new workspaces' : 'Included on signup'}
          </span>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-emerald-700" />
              <span className="text-sm font-bold text-slate-900">{SCAN_PACK_ADDON.name}</span>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-emerald-800">
                US${SCAN_PACK_ADDON.priceUsd} one-time
              </span>
            </div>
            <p className="text-xs text-slate-600">{SCAN_PACK_ADDON.description}</p>
          </div>
          <button
            type="button"
            disabled={loadingTarget !== null}
            onClick={() => void handleCheckout({purchaseType: 'scan_pack_250'})}
            className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>
              {loadingTarget === 'scan_pack_250'
                ? 'Opening...'
                : `Buy ${SCAN_PACK_ADDON.bonusScans} Scans ($${SCAN_PACK_ADDON.priceUsd})`}
            </span>
          </button>
        </div>
      </div>

      <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
        <ShieldCheck className="h-4 w-4 text-emerald-600" />
        <span>
          Payments processed securely by Stripe. Existing inventory, orders, and Pull Sheets remain accessible even if a scan cap is reached.
        </span>
      </div>
    </div>
  );
}
