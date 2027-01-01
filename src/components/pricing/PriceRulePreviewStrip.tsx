import {formatMoney} from '@/src/lib/currency';
import type {
  PriceRulePreviewSample,
  PriceRulePreviewSummary,
} from '@/src/lib/pricing/priceRulePreview';
import type {SupportedCurrency} from '@/src/types/domain';

export interface PriceRulePreviewStripProps {
  preview: PriceRulePreviewSummary;
  currency: SupportedCurrency;
}

function formatPreviewMoney(amount: number, currency: SupportedCurrency): string {
  if (!Number.isFinite(amount)) return '—';
  return formatMoney(amount, currency) ?? `${currency} ${amount.toFixed(2)}`;
}

function formatDeltaPill(sample: PriceRulePreviewSample): string {
  if (sample.guardrail === 'floor') return 'Floor applied';
  if (sample.guardrail === 'ceiling') return 'Capped';
  if (!Number.isFinite(sample.deltaPct)) return '—';
  const rounded = Math.round(sample.deltaPct);
  if (rounded > 0) return `+${rounded}%`;
  if (rounded < 0) return `${rounded}%`;
  return '0%';
}

export function PriceRulePreviewStrip({
  preview,
  currency,
}: PriceRulePreviewStripProps) {
  const coreSamples = preview.samples.filter((sample) => sample.label !== 'Bracket Edge');
  const boundarySamples = preview.samples.filter((sample) => sample.label === 'Bracket Edge');
  const zeroLabel = formatMoney(0, currency) ?? '$0.00';

  const renderTile = (sample: PriceRulePreviewSample, index: number) => {
    const marketLabel = formatPreviewMoney(sample.marketPrice, currency);
    const calculatedLabel = sample.isInvalid
      ? zeroLabel
      : formatPreviewMoney(sample.calculatedPrice, currency);
    return (
      <div
        key={`${sample.label}-${sample.marketPrice}-${index}`}
        data-testid="price-rule-preview-tile"
        className={`rounded-xl border p-3 tabular-nums ${
          sample.isInvalid
            ? 'border-red-300 bg-red-50 text-red-700'
            : 'border-slate-200 bg-slate-50/70 text-slate-900'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <span
            className={`text-[11px] font-semibold uppercase tracking-wide ${
              sample.isInvalid ? 'text-red-700' : 'text-slate-500'
            }`}
          >
            {sample.label}
          </span>
          {sample.isInvalid ? (
            <span className="rounded-full border border-red-200 bg-white/70 px-2 py-0.5 text-[10px] font-semibold text-red-700">
              Invalid
            </span>
          ) : (
            <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
              {formatDeltaPill(sample)}
            </span>
          )}
        </div>
        {sample.appliedBracket && (
          <div
            className={`mt-0.5 truncate text-[10px] ${
              sample.isInvalid ? 'text-red-600' : 'text-slate-500'
            }`}
            title={sample.appliedBracket}
          >
            {sample.appliedBracket}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-baseline gap-1 text-xs">
          <span className={sample.isInvalid ? 'text-red-600' : 'text-slate-500'}>
            Market {marketLabel}
          </span>
          <span aria-hidden="true" className={sample.isInvalid ? 'text-red-500' : 'text-slate-400'}>
            →
          </span>
          <span className="text-sm font-semibold tabular-nums">{calculatedLabel}</span>
        </div>
        {sample.isInvalid && (
          <div className="mt-1.5 text-[11px] font-semibold text-red-700">
            Calculates to {zeroLabel}
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Live rule examples"
      className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-slate-900">Live rule examples</h4>
          <p className="text-[11px] text-slate-500">
            Sample market price → price this rule sets
          </p>
        </div>
        {preview.hasZeroOrNegative && (
          <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700">
            Save blocked
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {coreSamples.map(renderTile)}
      </div>

      {boundarySamples.length > 0 && (
        <details className="rounded-xl border border-slate-200 bg-slate-50/50">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px]">
            <span>Bracket edge previews ({boundarySamples.length})</span>
            <span className="text-[11px] font-medium text-slate-500">Show checks</span>
          </summary>
          <div className="grid grid-cols-1 gap-2 border-t border-slate-200 p-3 sm:grid-cols-3">
            {boundarySamples.map(renderTile)}
          </div>
        </details>
      )}

      {preview.hasZeroOrNegative && preview.warningMessage && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
          {preview.warningMessage}
        </p>
      )}
    </section>
  );
}
