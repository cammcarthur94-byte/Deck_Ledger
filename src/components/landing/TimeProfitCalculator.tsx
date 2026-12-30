import {ArrowRight, Clock, ShieldCheck} from 'lucide-react';
import {useState} from 'react';

interface TimeProfitCalculatorProps {
  onStartSaving: () => void;
}

export function TimeProfitCalculator({onStartSaving}: TimeProfitCalculatorProps) {
  const [cardsPerMonth, setCardsPerMonth] = useState(600);
  const [channelsCount, setChannelsCount] = useState(3);

  // Conservative estimate: manual entry, pricing, & cross-listing (~2.8 min/card + 0.35 min per extra channel)
  // vs DeckLedger batch scanning + auto-pricing + multi-channel sync (~0.4 min/card)
  const manualMinutesPerCard = 2.8 + Math.max(0, channelsCount - 1) * 0.35;
  const deckledgerMinutesPerCard = 0.4;
  const hoursSaved = Math.max(
    1,
    Math.round(((manualMinutesPerCard - deckledgerMinutesPerCard) * cardsPerMonth) / 60),
  );

  // Protected margin: floor guardrails + fee/shipping accuracy (~$0.42/card + $0.06/extra channel)
  const protectedMarginPerCard = 0.42 + Math.max(0, channelsCount - 1) * 0.06;
  const protectedMarginMonthly = Math.round(cardsPerMonth * protectedMarginPerCard);

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-[0_12px_36px_-12px_rgba(15,23,42,0.08)]">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
              Interactive ROI Estimator
            </span>
            <h3 className="mt-3 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-[1.15]">
              See how much time and margin you recover every month.
            </h3>
            <p className="mt-2 max-w-[65ch] text-sm text-slate-600 leading-[1.6]">
              Adjust your monthly volume and active storefronts to estimate time saved vs. manual spreadsheets and single-channel repricing.
            </p>
          </div>

          <div className="space-y-5">
            <div>
              <div className="flex items-center justify-between text-sm font-semibold text-slate-900 mb-2">
                <label htmlFor="calc-cards-slider">Cards listed per month</label>
                <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 tabular-nums text-emerald-700">
                  {cardsPerMonth.toLocaleString('en-US')} cards
                </span>
              </div>
              <input
                id="calc-cards-slider"
                type="range"
                min={100}
                max={5000}
                step={50}
                value={cardsPerMonth}
                onChange={(e) => setCardsPerMonth(Number(e.target.value))}
                className="h-2.5 w-full cursor-pointer appearance-none rounded-full bg-slate-200 accent-emerald-600"
              />
              <div className="mt-1 flex justify-between text-[11px] text-slate-500 tabular-nums">
                <span>100</span>
                <span>2,500</span>
                <span>5,000</span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-sm font-semibold text-slate-900 mb-2">
                <label htmlFor="calc-channels-slider">Channels sold on</label>
                <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 tabular-nums text-emerald-700">
                  {channelsCount} {channelsCount === 1 ? 'channel' : 'channels'}
                </span>
              </div>
              <input
                id="calc-channels-slider"
                type="range"
                min={1}
                max={8}
                step={1}
                value={channelsCount}
                onChange={(e) => setChannelsCount(Number(e.target.value))}
                className="h-2.5 w-full cursor-pointer appearance-none rounded-full bg-slate-200 accent-emerald-600"
              />
              <div className="mt-1 flex justify-between text-[11px] text-slate-500 tabular-nums">
                <span>1 channel</span>
                <span>4 channels</span>
                <span>8 channels</span>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-6 space-y-5">
          <div className="space-y-4">
            <div className="rounded-xl border border-white bg-white p-4 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <Clock className="h-4 w-4 text-emerald-600" />
                <span>Estimated Time Saved</span>
              </div>
              <div className="mt-1.5 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl font-extrabold tabular-nums text-slate-900">
                {hoursSaved.toLocaleString('en-US')} hrs
                <span className="text-sm font-semibold text-slate-500"> / month</span>
              </div>
            </div>

            <div className="rounded-xl border border-white bg-white p-4 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>Protected Margin</span>
              </div>
              <div className="mt-1.5 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl font-extrabold tabular-nums text-emerald-700">
                ${protectedMarginMonthly.toLocaleString('en-US')}
                <span className="text-sm font-semibold text-slate-500"> / month</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Estimated from ~2 min saved per card and 3% margin protection via floor guardrails.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onStartSaving}
            className="w-full inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 motion-safe:transition-colors"
          >
            <span>Start Saving Time</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
