import {ArrowLeft, Check, CreditCard, Mail, ShieldCheck, Sparkles, Zap} from 'lucide-react';
import {useState} from 'react';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  BILLING_PLANS,
  PAID_SUBSCRIPTION_PLANS,
  SCAN_PACK_1000_ADDON,
  SCAN_PACK_ADDON,
  type BillingInterval,
  type BillingPlanId,
  type OrgBillingRecord,
} from '@/src/lib/billing/plans';

interface PricingViewProps {
  billing: OrgBillingRecord;
  onStartCheckout: (params: {
    purchaseType: 'subscription' | 'scan_pack_250' | 'scan_pack_1000' | 'inventory_pack_50k';
    planId?: BillingPlanId;
    interval?: BillingInterval;
    quantity?: number;
  }) => Promise<void>;
  onOpenPortal: () => Promise<void>;
  onBackToSettings: () => void;
}

const VALUE_PILLS = [
  'All games included on every plan',
  'Generous monthly AI scans',
  'CSV Hub & Scan & Sift included',
];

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

  const handleOpenPortal = async () => {
    setLoadingTarget('portal');
    try {
      await onOpenPortal();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not open billing portal',
        description: err instanceof Error ? err.message : 'Please try again in a moment.',
      });
    } finally {
      setLoadingTarget(null);
    }
  };

  const handleCheckout = async (params: {
    purchaseType: 'subscription' | 'scan_pack_250' | 'scan_pack_1000';
    planId?: BillingPlanId;
  }) => {
    const key =
      params.purchaseType === 'subscription'
        ? `${params.planId ?? 'shop_pro'}_${interval}`
        : params.purchaseType;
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
      {/* Top Headline & 3-Point Value Bar */}
      <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={onBackToSettings}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Billing &amp; Usage</span>
            </button>
            <h2 className="text-xl font-bold text-slate-900">
              Simple, transparent pricing across 4 clear plans
            </h2>
            <p className="text-xs text-slate-500">
              Paid-only plans with a 7-day / 50-scan trial to start · No long-term contracts · Upgrade or cancel anytime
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
                disabled={loadingTarget !== null}
                onClick={() => void handleOpenPortal()}
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CreditCard className="h-3.5 w-3.5 text-slate-600" />
                <span>{loadingTarget === 'portal' ? 'Opening...' : 'Manage Subscription'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {VALUE_PILLS.map((pill) => (
            <span
              key={pill}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-3 py-1 text-xs font-semibold text-emerald-800"
            >
              <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span>{pill}</span>
            </span>
          ))}
        </div>
      </div>

      {/* 4-Column Pricing Card Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch">
        {PAID_SUBSCRIPTION_PLANS.map((plan) => {
          const isCurrent = billing.plan_id === plan.id && billing.status === 'active';
          const priceUsd =
            interval === 'annual' ? plan.annualMonthlyPriceUsd : plan.monthlyPriceUsd;
          const btnKey = `${plan.id}_${interval}`;
          return (
            <div
              key={plan.id}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] ${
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
                      (US${plan.annualBilledUsd.toLocaleString()}/yr)
                    </span>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs tabular-nums">
                  <div>
                    <div className="text-[11px] text-slate-500">Inventory</div>
                    <div className="font-bold text-slate-900">
                      {plan.activeCardsCap === null
                        ? 'Unlimited'
                        : plan.activeCardsCap.toLocaleString()}
                    </div>
                  </div>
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
                    <div className="text-[11px] text-slate-500">Live Sync</div>
                    <div className="font-bold text-slate-900">{plan.channelsLabel}</div>
                  </div>
                </div>

                <ul className="mt-4 space-y-2 text-xs text-slate-600">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                  {plan.comingSoonFeatures?.map((feat) => (
                    <li key={feat} className="flex items-start justify-between gap-2 text-slate-500">
                      <span className="flex items-start gap-2">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-slate-400 mt-0.5" />
                        <span>{feat}</span>
                      </span>
                      <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600 whitespace-nowrap">
                        Coming Soon
                      </span>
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

      <p className="rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-2.5 text-center text-xs text-slate-600 tabular-nums">
        <strong className="font-semibold text-slate-800">
          CSV exports &amp; templates for every marketplace are included on all plans
        </strong>
        , while live automated sync &amp; oversell protection follow the{' '}
        <span className="font-semibold text-slate-800">2 / 4 / All / All + priority</span> limits.
      </p>

      {/* Add-Ons & Enterprise Footer Strip */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">Extra Scan Packs</h3>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                {trialPlan.name}: {trialPlan.monthlyScanCap} scans · 7 days
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Stackable one-time rollover scan banks that never expire mid-month.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            <button
              type="button"
              disabled={loadingTarget !== null}
              onClick={() => void handleCheckout({purchaseType: 'scan_pack_250'})}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <span>
                {loadingTarget === 'scan_pack_250'
                  ? 'Opening...'
                  : `+${SCAN_PACK_ADDON.bonusScans.toLocaleString()} scans ($${SCAN_PACK_ADDON.priceUsd})`}
              </span>
            </button>
            <button
              type="button"
              disabled={loadingTarget !== null}
              onClick={() => void handleCheckout({purchaseType: 'scan_pack_1000'})}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <span>
                {loadingTarget === 'scan_pack_1000'
                  ? 'Opening...'
                  : `+${SCAN_PACK_1000_ADDON.bonusScans.toLocaleString()} scans ($${SCAN_PACK_1000_ADDON.priceUsd})`}
              </span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3.5 text-xs">
          <div className="text-slate-700">
            <span className="font-semibold text-slate-900">
              Need multi-branch or custom migration?
            </span>{' '}
            Our onboarding team can import existing catalogs and configure multi-location workflows.
          </div>
          <a
            href="mailto:sales@deckledger.com?subject=DeckLedger%20Custom%20Migration%20Inquiry"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Mail className="h-3.5 w-3.5 text-emerald-600" />
            <span>Contact Sales</span>
          </a>
        </div>
      </div>

      <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
        <ShieldCheck className="h-4 w-4 text-emerald-600" />
        <span>
          Payments processed securely by Stripe. Existing inventory, orders, and Pull Sheets remain accessible even if a cap is reached.
        </span>
      </div>
    </div>
  );
}
