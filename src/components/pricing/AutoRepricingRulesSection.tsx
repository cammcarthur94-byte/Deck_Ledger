import {Check, ChevronDown, Eye, Play, Plus, ShieldAlert, Trash2} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {PriceRulePreviewStrip} from '@/src/components/pricing/PriceRulePreviewStrip';
import {useToast} from '@/src/components/ui/ToastProvider';
import {getOrgCurrencyContext} from '@/src/lib/currency';
import {
  buildPreviewBrackets,
  buildPriceRulePreview,
  createPriceRuleEvaluator,
} from '@/src/lib/pricing/priceRulePreview';
import type {RepricingCandidate} from '@/src/lib/repricingEngine';
import type {
  AgingUnsoldTier,
  AgingUnsoldTriggerConfig,
  MarketDeltaTriggerConfig,
  MarketDriftTriggerConfig,
  PriceRule,
  PriceRuleApprovalMode,
  PriceRuleTriggerType,
  TenantWorkspace,
} from '@/src/types/domain';

function FieldLabel({label, tip}: {label: string; tip: string}) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [coords, setCoords] = useState<{top: number; left: number} | null>(null);

  const showTip = () => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 224;
    const clampedLeft = Math.max(
      12,
      Math.min(window.innerWidth - width - 12, rect.left + rect.width / 2 - width / 2),
    );
    setCoords({top: rect.top - 8, left: clampedLeft});
  };

  const hideTip = () => setCoords(null);

  return (
    <div className="flex items-center gap-1 mb-1">
      <span className="font-semibold text-slate-700">{label}</span>
      <button
        ref={btnRef}
        type="button"
        aria-label={`${label}: ${tip}`}
        onMouseEnter={showTip}
        onMouseLeave={hideTip}
        onFocus={showTip}
        onBlur={hideTip}
        className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-300 bg-white text-[9px] font-bold text-slate-500 hover:border-slate-400 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
      >
        ?
      </button>
      {coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            role="tooltip"
            style={{top: coords.top, left: coords.left}}
            className="pointer-events-none fixed z-[100] w-56 -translate-y-full rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-normal text-white shadow-lg leading-snug"
          >
            {tip}
          </span>,
          document.body,
        )}
    </div>
  );
}

export interface AutoRepricingRuleFormProps {
  workspace: TenantWorkspace;
  categories: string[];
  initialPreset?: 'aging' | 'market_drop';
  onSavePriceRule: (rule: PriceRule) => Promise<void>;
  onCancel?: () => void;
  onCreated?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function AutoRepricingRuleForm({
  workspace,
  categories,
  initialPreset = 'aging',
  onSavePriceRule,
  onCancel,
  onCreated,
  onDirtyChange,
}: AutoRepricingRuleFormProps) {
  const {pushToast} = useToast();
  const [name, setName] = useState(
    initialPreset === 'market_drop' ? 'Market Drop Match' : 'Slow-Mover Markdown',
  );
  const [priority, setPriority] = useState(100);
  const [triggerType, setTriggerType] = useState<PriceRuleTriggerType>(
    initialPreset === 'market_drop' ? 'market_delta_pct' : 'aging_unsold',
  );
  const [approvalMode, setApprovalMode] = useState<PriceRuleApprovalMode>('queue');

  const [tiers, setTiers] = useState<AgingUnsoldTier[]>([
    {days: 30, adjustment_type: 'pct_vs_market', value: -10},
    {days: 60, adjustment_type: 'pct_vs_market', value: -20},
  ]);
  const [agingBase, setAgingBase] = useState<'market_price' | 'initial_list_price'>('market_price');

  const [deltaDirection, setDeltaDirection] = useState<'down' | 'up' | 'both'>('down');
  const [deltaThresholdPct, setDeltaThresholdPct] = useState(10);
  const [deltaAction, setDeltaAction] = useState<'match_market' | 'pct_vs_market'>('match_market');
  const [deltaActionValue, setDeltaActionValue] = useState(0);

  const [scopeGame, setScopeGame] = useState('All');
  const [scopeSet, setScopeSet] = useState('');
  const [scopeCondition, setScopeCondition] = useState('All');
  const [scopeMinMarket, setScopeMinMarket] = useState('');
  const [scopeMaxMarket, setScopeMaxMarket] = useState('');
  const [excludeBulk, setExcludeBulk] = useState(true);

  const [minFloor, setMinFloor] = useState('0.50');
  const [minMarginPct, setMinMarginPct] = useState('15');
  const [maxDropPct, setMaxDropPct] = useState('25');
  const [cooldownDays, setCooldownDays] = useState('7');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [saving, setSaving] = useState(false);

  const formSignature = useMemo(
    () =>
      JSON.stringify({
        name,
        priority,
        triggerType,
        approvalMode,
        tiers,
        agingBase,
        deltaDirection,
        deltaThresholdPct,
        deltaAction,
        deltaActionValue,
        scopeGame,
        scopeSet,
        scopeCondition,
        scopeMinMarket,
        scopeMaxMarket,
        excludeBulk,
        minFloor,
        minMarginPct,
        maxDropPct,
        cooldownDays,
      }),
    [
      name,
      priority,
      triggerType,
      approvalMode,
      tiers,
      agingBase,
      deltaDirection,
      deltaThresholdPct,
      deltaAction,
      deltaActionValue,
      scopeGame,
      scopeSet,
      scopeCondition,
      scopeMinMarket,
      scopeMaxMarket,
      excludeBulk,
      minFloor,
      minMarginPct,
      maxDropPct,
      cooldownDays,
    ],
  );
  const initialFormSignatureRef = useRef(formSignature);
  useEffect(() => {
    onDirtyChange?.(formSignature !== initialFormSignatureRef.current);
  }, [formSignature, onDirtyChange]);
  useEffect(() => {
    return () => onDirtyChange?.(false);
  }, [onDirtyChange]);

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  const rulePreview = useMemo(() => {
    const triggerConfig: AgingUnsoldTriggerConfig | MarketDeltaTriggerConfig | MarketDriftTriggerConfig =
      triggerType === 'aging_unsold'
        ? {
            tiers: tiers
              .filter((t) => Number.isFinite(t.days) && t.days > 0)
              .sort((a, b) => a.days - b.days),
            base: agingBase,
          }
        : triggerType === 'market_delta_pct'
          ? {
              direction: deltaDirection,
              threshold_pct: Math.max(1, deltaThresholdPct),
              action: deltaAction,
              value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
            }
          : {
              threshold_pct: Math.max(1, deltaThresholdPct),
              action: deltaAction,
              value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
            };
    const parsedFloor = Number.parseFloat(minFloor);
    const parsedMargin = Number.parseFloat(minMarginPct);
    const parsedMaxDrop = Number.parseFloat(maxDropPct);
    const parsedCooldown = Number.parseInt(cooldownDays, 10);
    const draftRule: PriceRule = {
      id: 'preview-rule',
      org_id: workspace.organization.id,
      name: name.trim() || 'Preview Rule',
      is_active: true,
      priority: Number.isFinite(priority) ? priority : 100,
      trigger_type: triggerType,
      scope: {exclude_bulk: excludeBulk},
      trigger_config: triggerConfig,
      approval_mode: approvalMode,
      guardrails: {
        min_price_floor: Number.isFinite(parsedFloor) ? parsedFloor : 0.25,
        min_margin_over_cost_pct: Number.isFinite(parsedMargin) ? parsedMargin : null,
        max_single_drop_pct: Number.isFinite(parsedMaxDrop) ? parsedMaxDrop : 25,
        cooldown_days: Number.isFinite(parsedCooldown) ? parsedCooldown : 7,
        min_delta_amount: 0.1,
        min_delta_pct: 2,
        rounding_mode: 'nickel',
      },
      created_at: '',
      updated_at: '',
    };
    const brackets = buildPreviewBrackets([
      {id: 'min-market', label: 'Min market', value: Number.parseFloat(scopeMinMarket) || null},
      {id: 'max-market', label: 'Max market', value: Number.parseFloat(scopeMaxMarket) || null},
      {id: 'min-floor', label: 'Min floor', value: Number.parseFloat(minFloor) || null},
    ]);
    return buildPriceRulePreview({
      evaluate: createPriceRuleEvaluator({
        rule: draftRule,
        currency: currencyCtx.baseCurrency,
      }),
      currency: currencyCtx.baseCurrency,
      brackets,
    });
  }, [
    workspace.organization.id,
    name,
    priority,
    triggerType,
    approvalMode,
    tiers,
    agingBase,
    deltaDirection,
    deltaThresholdPct,
    deltaAction,
    deltaActionValue,
    excludeBulk,
    scopeMinMarket,
    scopeMaxMarket,
    minFloor,
    minMarginPct,
    maxDropPct,
    cooldownDays,
    currencyCtx.baseCurrency,
  ]);

  const handleCreateRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    if (rulePreview.hasZeroOrNegative) {
      pushToast({
        tone: 'error',
        title: 'Cannot save this rule',
        description:
          rulePreview.warningMessage ??
          'Adjust the rule so every sample stays above $0.00.',
      });
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const triggerConfig:
        | AgingUnsoldTriggerConfig
        | MarketDeltaTriggerConfig
        | MarketDriftTriggerConfig =
        triggerType === 'aging_unsold'
          ? {
              tiers: tiers
                .filter((t) => Number.isFinite(t.days) && t.days > 0)
                .sort((a, b) => a.days - b.days),
              base: agingBase,
            }
          : triggerType === 'market_delta_pct'
            ? {
                direction: deltaDirection,
                threshold_pct: Math.max(1, deltaThresholdPct),
                action: deltaAction,
                value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
              }
            : {
                threshold_pct: Math.max(1, deltaThresholdPct),
                action: deltaAction,
                value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
              };

      const parsedMinMkt = Number.parseFloat(scopeMinMarket);
      const parsedMaxMkt = Number.parseFloat(scopeMaxMarket);
      const parsedFloor = Number.parseFloat(minFloor);
      const parsedMargin = Number.parseFloat(minMarginPct);
      const parsedMaxDrop = Number.parseFloat(maxDropPct);
      const parsedCooldown = Number.parseInt(cooldownDays, 10);

      const newRule: PriceRule = {
        id: crypto.randomUUID(),
        org_id: workspace.organization.id,
        name: name.trim(),
        is_active: true,
        priority: Number.isFinite(priority) ? priority : 100,
        trigger_type: triggerType,
        scope: {
          games: scopeGame !== 'All' ? [scopeGame] : undefined,
          set_names: scopeSet.trim() ? [scopeSet.trim()] : undefined,
          conditions: scopeCondition !== 'All' ? [scopeCondition] : undefined,
          min_market_price: Number.isFinite(parsedMinMkt) ? parsedMinMkt : null,
          max_market_price: Number.isFinite(parsedMaxMkt) ? parsedMaxMkt : null,
          exclude_bulk: excludeBulk,
        },
        trigger_config: triggerConfig,
        approval_mode: approvalMode,
        guardrails: {
          min_price_floor: Number.isFinite(parsedFloor) ? parsedFloor : 0.25,
          min_margin_over_cost_pct: Number.isFinite(parsedMargin) ? parsedMargin : null,
          max_single_drop_pct: Number.isFinite(parsedMaxDrop) ? parsedMaxDrop : 25,
          cooldown_days: Number.isFinite(parsedCooldown) ? parsedCooldown : 7,
          min_delta_amount: 0.1,
          min_delta_pct: 2,
          rounding_mode: 'nickel',
        },
        created_at: now,
        updated_at: now,
      };

      await onSavePriceRule(newRule);
      onCreated?.();
      pushToast({
        tone: 'success',
        title: `Created rule "${newRule.name}"`,
        description:
          approvalMode === 'queue'
            ? 'Matches will be queued in Action Center → Pending Price Changes.'
            : 'Safe matches will auto-apply; large drops still require approval.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleCreateRule}
      className="space-y-3.5 text-xs"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <FieldLabel
            label="Rule Name"
            tip="A short label to identify this rule in your list and price logs (e.g., Slow-Mover Markdown)."
          />
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          />
        </div>
        <div>
          <FieldLabel
            label="Trigger Type"
            tip="What starts a price change — either unsold days (Aging Unsold) or a market price shift."
          />
          <select
            value={triggerType}
            onChange={(e) => setTriggerType(e.target.value as PriceRuleTriggerType)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          >
            <option value="aging_unsold">Aging Unsold (Tiered Markdowns)</option>
            <option value="market_delta_pct">Market % Change</option>
            <option value="market_drift">Market Drift</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <FieldLabel
            label="Priority"
            tip="Decides which rule wins when multiple match one card. Lower numbers run first (e.g., 10 beats 100)."
          />
          <input
            type="number"
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value))}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums"
          />
        </div>
        <div>
          <FieldLabel
            label="Approval Mode"
            tip="Queue for Approval sends changes to Action Center for review; Auto-Apply updates prices right away."
          />
          <select
            value={approvalMode}
            onChange={(e) => setApprovalMode(e.target.value as PriceRuleApprovalMode)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
          >
            <option value="queue">Queue for Approval</option>
            <option value="auto">Auto-Apply</option>
          </select>
        </div>
      </div>

      {triggerType === 'aging_unsold' ? (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-slate-800">Aging Tiers</span>
              <p className="text-[11px] text-slate-500">
                Use negative % to discount; only the highest matching tier applies.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1">
                <span className="text-slate-600">Base:</span>
                <select
                  value={agingBase}
                  onChange={(e) =>
                    setAgingBase(e.target.value as 'market_price' | 'initial_list_price')
                  }
                  aria-label="Aging tier base price"
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                >
                  <option value="market_price">Market Price</option>
                  <option value="initial_list_price">Initial List Price</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() =>
                  setTiers((prev) => [
                    ...prev,
                    {days: 90, adjustment_type: 'pct_vs_market', value: -25},
                  ])
                }
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-semibold text-emerald-700 hover:bg-emerald-50"
              >
                + Add Tier
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            {tiers.map((tier, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2">
                <span className="text-slate-600">After</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={tier.days}
                  onChange={(e) =>
                    setTiers((prev) =>
                      prev.map((t, i) =>
                        i === idx ? {...t, days: Number(e.target.value)} : t,
                      ),
                    )
                  }
                  className="w-24 min-w-[88px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-base sm:text-sm tabular-nums"
                />
                <span className="text-slate-600">days →</span>
                <select
                  value={tier.adjustment_type}
                  onChange={(e) =>
                    setTiers((prev) =>
                      prev.map((t, i) =>
                        i === idx
                          ? {
                              ...t,
                              adjustment_type: e.target.value as 'pct_vs_market' | 'flat_vs_market',
                            }
                          : t,
                      ),
                    )
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1"
                >
                  <option value="pct_vs_market">% vs Base</option>
                  <option value="flat_vs_market">$ vs Base</option>
                </select>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.5"
                  value={tier.value}
                  onChange={(e) =>
                    setTiers((prev) =>
                      prev.map((t, i) =>
                        i === idx ? {...t, value: Number(e.target.value)} : t,
                      ),
                    )
                  }
                  className="w-24 min-w-[88px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-base sm:text-sm tabular-nums"
                />
                {tiers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setTiers((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-rose-600 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
          {triggerType === 'market_delta_pct' && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Direction</label>
              <select
                value={deltaDirection}
                onChange={(e) => setDeltaDirection(e.target.value as 'down' | 'up' | 'both')}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
              >
                <option value="down">Market Drops ≥</option>
                <option value="up">Market Rises ≥</option>
                <option value="both">Moves Either Way ≥</option>
              </select>
            </div>
          )}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Threshold %</label>
            <input
              type="number"
              min={1}
              value={deltaThresholdPct}
              onChange={(e) => setDeltaThresholdPct(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Action</label>
            <select
              value={deltaAction}
              onChange={(e) => setDeltaAction(e.target.value as 'match_market' | 'pct_vs_market')}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
            >
              <option value="match_market">Match Market</option>
              <option value="pct_vs_market">Market ± Y%</option>
            </select>
          </div>
          {deltaAction === 'pct_vs_market' && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Offset %</label>
              <input
                type="number"
                step="0.5"
                value={deltaActionValue}
                onChange={(e) => setDeltaActionValue(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
              />
            </div>
          )}
        </div>
      )}

      <PriceRulePreviewStrip preview={rulePreview} currency={currencyCtx.baseCurrency} />

      {/* Collapsible Scope Filters & Guardrails */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setFiltersExpanded((v) => !v)}
          aria-expanded={filtersExpanded}
          className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-slate-50"
        >
          <div className="min-w-0">
            <span className="font-semibold text-slate-800">Filters &amp; Guardrails</span>
            <span className="ml-2 text-[11px] text-slate-500">
              {scopeGame === 'All' ? 'All Games' : scopeGame} · Floor ${minFloor || '0.25'} · Max drop{' '}
              {maxDropPct || '25'}% · {cooldownDays || '7'}d cooldown
              {excludeBulk ? ' · Bulk excluded' : ''}
            </span>
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-slate-400 motion-safe:transition-transform ${
              filtersExpanded ? 'rotate-180' : ''
            }`}
          />
        </button>

        {filtersExpanded && (
          <div className="border-t border-slate-200 p-3.5 space-y-3 bg-slate-50/40">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Scope Filters
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <FieldLabel
                    label="Game"
                    tip="Limits this rule to one trading card game, or leave on All Games to apply everywhere."
                  />
                  <select
                    value={scopeGame}
                    onChange={(e) => setScopeGame(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    <option value="All">All Games</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <FieldLabel
                    label="Set Filter"
                    tip="Optional set name or code (e.g., Evolving Skies or 30C) to target a specific set only."
                  />
                  <input
                    type="text"
                    placeholder="e.g. Evolving Skies, 30C"
                    value={scopeSet}
                    onChange={(e) => setScopeSet(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <FieldLabel
                    label="Condition"
                    tip="Limits this rule to one condition (e.g., NM, LP), or leave on All."
                  />
                  <select
                    value={scopeCondition}
                    onChange={(e) => setScopeCondition(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    <option value="All">All</option>
                    <option value="NM">NM</option>
                    <option value="LP">LP</option>
                    <option value="MP">MP</option>
                    <option value="HP">HP</option>
                  </select>
                </div>
                <div>
                  <FieldLabel
                    label="Min Market $"
                    tip="Skips cards whose market price is below this amount. Leave blank for no minimum."
                  />
                  <input
                    type="number"
                    step="0.01"
                    placeholder="No min"
                    value={scopeMinMarket}
                    onChange={(e) => setScopeMinMarket(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <FieldLabel
                    label="Max Market $"
                    tip="Skips cards whose market price is above this amount. Leave blank to include high-value cards."
                  />
                  <input
                    type="number"
                    step="0.01"
                    placeholder="No max"
                    value={scopeMaxMarket}
                    onChange={(e) => setScopeMaxMarket(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Guardrails
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <FieldLabel
                    label="Min Price Floor $"
                    tip="The lowest price this rule is allowed to set, no matter how big the discount."
                  />
                  <input
                    type="number"
                    step="0.05"
                    value={minFloor}
                    onChange={(e) => setMinFloor(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <FieldLabel
                    label="Min Margin % Over Cost"
                    tip="Keeps prices at least this % above your recorded purchase cost/cost basis (when one exists)."
                  />
                  <input
                    type="number"
                    step="1"
                    value={minMarginPct}
                    onChange={(e) => setMinMarginPct(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <FieldLabel
                    label="Max Single Drop %"
                    tip="Safety cap: if a single drop is larger than this %, the change is forced to Queue for Approval even on auto rules."
                  />
                  <input
                    type="number"
                    step="1"
                    value={maxDropPct}
                    onChange={(e) => setMaxDropPct(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <FieldLabel
                    label="Cooldown (Days)"
                    tip="Minimum wait time before this card can be repriced again by automatic rules."
                  />
                  <input
                    type="number"
                    min={0}
                    value={cooldownDays}
                    onChange={(e) => setCooldownDays(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 tabular-nums"
                  />
                </div>
              </div>
              <label className="mt-2.5 inline-flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={excludeBulk}
                  onChange={(e) => setExcludeBulk(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Exclude bulk items</span>
                <span
                  title="Skips cards marked as bulk so low-value bulk stock stays out of your repricing queue."
                  className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-300 bg-white text-[9px] font-bold text-slate-500"
                >
                  ?
                </span>
              </label>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={saving || rulePreview.hasZeroOrNegative}
          title={
            rulePreview.hasZeroOrNegative
              ? 'Fix the $0.00 price example before saving.'
              : undefined
          }
          className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
        >
          <Check className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save Rule'}</span>
        </button>
      </div>
    </form>
  );
}

interface AutoRepricingRulesSectionProps {
  workspace: TenantWorkspace;
  categories: string[];
  onSavePriceRule: (rule: PriceRule) => Promise<void>;
  onDeletePriceRule: (ruleId: string) => Promise<void>;
  onEvaluatePriceRules: (dryRun: boolean) => Promise<{
    queuedCount: number;
    autoAppliedCount: number;
    candidates: RepricingCandidate[];
  }>;
}

export function AutoRepricingRulesSection({
  workspace,
  categories,
  onSavePriceRule,
  onDeletePriceRule,
  onEvaluatePriceRules,
}: AutoRepricingRulesSectionProps) {
  const {pushToast} = useToast();
  const rules = workspace.priceRules ?? [];

  const [builderOpen, setBuilderOpen] = useState(false);
  const [name, setName] = useState('Slow-Mover Markdown');
  const [priority, setPriority] = useState(100);
  const [triggerType, setTriggerType] = useState<PriceRuleTriggerType>('aging_unsold');
  const [approvalMode, setApprovalMode] = useState<PriceRuleApprovalMode>('queue');

  // Aging config
  const [tiers, setTiers] = useState<AgingUnsoldTier[]>([
    {days: 30, adjustment_type: 'pct_vs_market', value: -10},
    {days: 60, adjustment_type: 'pct_vs_market', value: -20},
  ]);
  const [agingBase, setAgingBase] = useState<'market_price' | 'initial_list_price'>('market_price');

  // Market delta config
  const [deltaDirection, setDeltaDirection] = useState<'down' | 'up' | 'both'>('down');
  const [deltaThresholdPct, setDeltaThresholdPct] = useState(10);
  const [deltaAction, setDeltaAction] = useState<'match_market' | 'pct_vs_market'>('match_market');
  const [deltaActionValue, setDeltaActionValue] = useState(0);

  // Scope
  const [scopeGame, setScopeGame] = useState('All');
  const [scopeSet, setScopeSet] = useState('');
  const [scopeCondition, setScopeCondition] = useState('All');
  const [scopeMinMarket, setScopeMinMarket] = useState('');
  const [scopeMaxMarket, setScopeMaxMarket] = useState('');
  const [excludeBulk, setExcludeBulk] = useState(true);

  // Guardrails
  const [minFloor, setMinFloor] = useState('0.50');
  const [minMarginPct, setMinMarginPct] = useState('15');
  const [maxDropPct, setMaxDropPct] = useState('25');
  const [cooldownDays, setCooldownDays] = useState('7');

  const [saving, setSaving] = useState(false);
  const [evaluating, setEvaluating] = useState<'dry' | 'run' | null>(null);
  const [dryRunPreview, setDryRunPreview] = useState<{
    queuedCount: number;
    autoAppliedCount: number;
    candidates: RepricingCandidate[];
  } | null>(null);

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  const rulePreview = useMemo(() => {
    const triggerConfig: AgingUnsoldTriggerConfig | MarketDeltaTriggerConfig | MarketDriftTriggerConfig =
      triggerType === 'aging_unsold'
        ? {
            tiers: tiers
              .filter((t) => Number.isFinite(t.days) && t.days > 0)
              .sort((a, b) => a.days - b.days),
            base: agingBase,
          }
        : triggerType === 'market_delta_pct'
          ? {
              direction: deltaDirection,
              threshold_pct: Math.max(1, deltaThresholdPct),
              action: deltaAction,
              value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
            }
          : {
              threshold_pct: Math.max(1, deltaThresholdPct),
              action: deltaAction,
              value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
            };
    const parsedFloor = Number.parseFloat(minFloor);
    const parsedMargin = Number.parseFloat(minMarginPct);
    const parsedMaxDrop = Number.parseFloat(maxDropPct);
    const parsedCooldown = Number.parseInt(cooldownDays, 10);
    const draftRule: PriceRule = {
      id: 'preview-rule',
      org_id: workspace.organization.id,
      name: name.trim() || 'Preview Rule',
      is_active: true,
      priority: Number.isFinite(priority) ? priority : 100,
      trigger_type: triggerType,
      scope: {exclude_bulk: excludeBulk},
      trigger_config: triggerConfig,
      approval_mode: approvalMode,
      guardrails: {
        min_price_floor: Number.isFinite(parsedFloor) ? parsedFloor : 0.25,
        min_margin_over_cost_pct: Number.isFinite(parsedMargin) ? parsedMargin : null,
        max_single_drop_pct: Number.isFinite(parsedMaxDrop) ? parsedMaxDrop : 25,
        cooldown_days: Number.isFinite(parsedCooldown) ? parsedCooldown : 7,
        min_delta_amount: 0.1,
        min_delta_pct: 2,
        rounding_mode: 'nickel',
      },
      created_at: '',
      updated_at: '',
    };
    const brackets = buildPreviewBrackets([
      {id: 'min-market', label: 'Min market', value: Number.parseFloat(scopeMinMarket) || null},
      {id: 'max-market', label: 'Max market', value: Number.parseFloat(scopeMaxMarket) || null},
      {id: 'min-floor', label: 'Min floor', value: Number.parseFloat(minFloor) || null},
    ]);
    return buildPriceRulePreview({
      evaluate: createPriceRuleEvaluator({
        rule: draftRule,
        currency: currencyCtx.baseCurrency,
      }),
      currency: currencyCtx.baseCurrency,
      brackets,
    });
  }, [
    workspace.organization.id,
    name,
    priority,
    triggerType,
    approvalMode,
    tiers,
    agingBase,
    deltaDirection,
    deltaThresholdPct,
    deltaAction,
    deltaActionValue,
    excludeBulk,
    scopeMinMarket,
    scopeMaxMarket,
    minFloor,
    minMarginPct,
    maxDropPct,
    cooldownDays,
    currencyCtx.baseCurrency,
  ]);

  const handleCreateRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    if (rulePreview.hasZeroOrNegative) {
      pushToast({
        tone: 'error',
        title: 'Cannot save this rule',
        description:
          rulePreview.warningMessage ??
          'Adjust the rule so every sample stays above $0.00.',
      });
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const triggerConfig:
        | AgingUnsoldTriggerConfig
        | MarketDeltaTriggerConfig
        | MarketDriftTriggerConfig =
        triggerType === 'aging_unsold'
          ? {
              tiers: tiers
                .filter((t) => Number.isFinite(t.days) && t.days > 0)
                .sort((a, b) => a.days - b.days),
              base: agingBase,
            }
          : triggerType === 'market_delta_pct'
            ? {
                direction: deltaDirection,
                threshold_pct: Math.max(1, deltaThresholdPct),
                action: deltaAction,
                value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
              }
            : {
                threshold_pct: Math.max(1, deltaThresholdPct),
                action: deltaAction,
                value: deltaAction === 'pct_vs_market' ? deltaActionValue : 0,
              };

      const parsedMinMkt = Number.parseFloat(scopeMinMarket);
      const parsedMaxMkt = Number.parseFloat(scopeMaxMarket);
      const parsedFloor = Number.parseFloat(minFloor);
      const parsedMargin = Number.parseFloat(minMarginPct);
      const parsedMaxDrop = Number.parseFloat(maxDropPct);
      const parsedCooldown = Number.parseInt(cooldownDays, 10);

      const newRule: PriceRule = {
        id: crypto.randomUUID(),
        org_id: workspace.organization.id,
        name: name.trim(),
        is_active: true,
        priority: Number.isFinite(priority) ? priority : 100,
        trigger_type: triggerType,
        scope: {
          games: scopeGame !== 'All' ? [scopeGame] : undefined,
          set_names: scopeSet.trim() ? [scopeSet.trim()] : undefined,
          conditions: scopeCondition !== 'All' ? [scopeCondition] : undefined,
          min_market_price: Number.isFinite(parsedMinMkt) ? parsedMinMkt : null,
          max_market_price: Number.isFinite(parsedMaxMkt) ? parsedMaxMkt : null,
          exclude_bulk: excludeBulk,
        },
        trigger_config: triggerConfig,
        approval_mode: approvalMode,
        guardrails: {
          min_price_floor: Number.isFinite(parsedFloor) ? parsedFloor : 0.25,
          min_margin_over_cost_pct: Number.isFinite(parsedMargin) ? parsedMargin : null,
          max_single_drop_pct: Number.isFinite(parsedMaxDrop) ? parsedMaxDrop : 25,
          cooldown_days: Number.isFinite(parsedCooldown) ? parsedCooldown : 7,
          min_delta_amount: 0.1,
          min_delta_pct: 2,
          rounding_mode: 'nickel',
        },
        created_at: now,
        updated_at: now,
      };

      await onSavePriceRule(newRule);
      setBuilderOpen(false);
      pushToast({
        tone: 'success',
        title: `Created rule "${newRule.name}"`,
        description:
          approvalMode === 'queue'
            ? 'Matches will be queued in Action Center → Pending Price Changes.'
            : 'Safe matches will auto-apply; large drops still require approval.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRun = async (dryRun: boolean) => {
    setEvaluating(dryRun ? 'dry' : 'run');
    try {
      const res = await onEvaluatePriceRules(dryRun);
      if (dryRun) {
        setDryRunPreview(res);
      } else {
        setDryRunPreview(null);
        pushToast({
          tone: 'success',
          title: 'Repricing rules evaluated',
          description: `${res.queuedCount} queued for approval · ${res.autoAppliedCount} auto-applied.`,
        });
      }
    } finally {
      setEvaluating(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Automatic Repricing Rules ({rules.length})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Schedule-ready aging markdowns and market-change reactions with safety guardrails.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={evaluating !== null || rules.length === 0}
            onClick={() => void handleRun(true)}
            className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Eye className="h-3.5 w-3.5 text-slate-500" />
            <span>{evaluating === 'dry' ? 'Previewing...' : 'Preview Changes'}</span>
          </button>
          <button
            type="button"
            disabled={evaluating !== null || rules.length === 0}
            onClick={() => void handleRun(false)}
            className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{evaluating === 'run' ? 'Running...' : 'Run Rules Now'}</span>
          </button>
          <button
            type="button"
            onClick={() => setBuilderOpen((v) => !v)}
            className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Auto Rule</span>
          </button>
        </div>
      </div>

      {dryRunPreview && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-indigo-950">
              Impact Preview: {dryRunPreview.candidates.length} proposed{' '}
              {dryRunPreview.candidates.length === 1 ? 'change' : 'changes'} ({dryRunPreview.queuedCount}{' '}
              queued · {dryRunPreview.autoAppliedCount} auto)
            </span>
            <button
              type="button"
              onClick={() => setDryRunPreview(null)}
              className="text-indigo-700 font-semibold hover:underline"
            >
              Dismiss
            </button>
          </div>
          {dryRunPreview.candidates.slice(0, 5).map((c) => {
            const item = workspace.inventoryItems.find((i) => i.id === c.inventoryItemId);
            return (
              <div
                key={c.inventoryItemId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 px-3 py-1.5 border border-indigo-100"
              >
                <span className="font-medium text-slate-900">
                  {item?.title ?? c.inventoryItemId} ·{' '}
                  <span className="text-slate-500 font-normal">{c.reason}</span>
                </span>
                <span className="tabular-nums font-semibold text-slate-900">
                  ${c.oldPrice.toFixed(2)} → ${c.proposedPrice.toFixed(2)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {builderOpen && (
        <form
          onSubmit={handleCreateRule}
          className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Rule Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                A short label to identify this rule in your list and price logs (e.g., Slow-Mover Markdown).
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Trigger Type</label>
              <select
                value={triggerType}
                onChange={(e) => setTriggerType(e.target.value as PriceRuleTriggerType)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="aging_unsold">Aging Unsold (Tiered Markdowns)</option>
                <option value="market_delta_pct">Market % Change</option>
                <option value="market_drift">Market Drift</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                What starts a price change — either unsold days (Aging Unsold) or a market price shift.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Priority</label>
                <input
                  type="number"
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums"
                />
                <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                  Decides which rule wins when multiple match one card. Lower numbers run first (e.g., 10 beats 100).
                </p>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Approval Mode</label>
                <select
                  value={approvalMode}
                  onChange={(e) => setApprovalMode(e.target.value as PriceRuleApprovalMode)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="queue">Queue for Approval</option>
                  <option value="auto">Auto-Apply</option>
                </select>
                <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                  Queue for Approval sends changes to Action Center for review; Auto-Apply updates prices right away.
                </p>
              </div>
            </div>
          </div>

          {triggerType === 'aging_unsold' ? (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">Aging Tiers (Highest matching tier applies)</span>
                <div className="flex items-center gap-2">
                  <label className="text-slate-600">Base:</label>
                  <select
                    value={agingBase}
                    onChange={(e) =>
                      setAgingBase(e.target.value as 'market_price' | 'initial_list_price')
                    }
                    className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
                  >
                    <option value="market_price">Market Price</option>
                    <option value="initial_list_price">Initial List Price</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setTiers((prev) => [
                        ...prev,
                        {days: 90, adjustment_type: 'pct_vs_market', value: -25},
                      ])
                    }
                    className="rounded-lg border border-slate-200 px-2 py-1 font-semibold text-emerald-700 hover:bg-emerald-50"
                  >
                    + Add Tier
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                Base: The starting price discounts calculate from (usually Market Price, so tiers don&apos;t compound off past markdowns).
              </p>
              <div className="space-y-2">
                {tiers.map((tier, idx) => (
                  <div key={idx} className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-600">After</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      value={tier.days}
                      onChange={(e) =>
                        setTiers((prev) =>
                          prev.map((t, i) =>
                            i === idx ? {...t, days: Number(e.target.value)} : t,
                          ),
                        )
                      }
                      className="w-24 min-w-[88px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-base sm:text-sm tabular-nums"
                    />
                    <span className="text-slate-600">days →</span>
                    <select
                      value={tier.adjustment_type}
                      onChange={(e) =>
                        setTiers((prev) =>
                          prev.map((t, i) =>
                            i === idx
                              ? {
                                  ...t,
                                  adjustment_type: e.target.value as 'pct_vs_market' | 'flat_vs_market',
                                }
                              : t,
                          ),
                        )
                      }
                      className="rounded-lg border border-slate-200 px-2 py-1"
                    >
                      <option value="pct_vs_market">% vs Base</option>
                      <option value="flat_vs_market">$ vs Base</option>
                    </select>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.5"
                      value={tier.value}
                      onChange={(e) =>
                        setTiers((prev) =>
                          prev.map((t, i) =>
                            i === idx ? {...t, value: Number(e.target.value)} : t,
                          ),
                        )
                      }
                      className="w-24 min-w-[88px] rounded-lg border border-slate-200 px-2 py-1 text-base sm:text-sm tabular-nums"
                    />
                    {tiers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setTiers((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-rose-600 hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                How long a card sits unsold before triggering, and the adjustment (use a minus sign like -10 to discount). Only the highest matching tier applies.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 rounded-xl border border-slate-200 bg-white p-3">
              {triggerType === 'market_delta_pct' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Direction</label>
                  <select
                    value={deltaDirection}
                    onChange={(e) => setDeltaDirection(e.target.value as 'down' | 'up' | 'both')}
                    className="w-full rounded-lg border border-slate-200 px-2 py-1.5"
                  >
                    <option value="down">Market Drops ≥</option>
                    <option value="up">Market Rises ≥</option>
                    <option value="both">Moves Either Way ≥</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Threshold %</label>
                <input
                  type="number"
                  min={1}
                  value={deltaThresholdPct}
                  onChange={(e) => setDeltaThresholdPct(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Action</label>
                <select
                  value={deltaAction}
                  onChange={(e) => setDeltaAction(e.target.value as 'match_market' | 'pct_vs_market')}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5"
                >
                  <option value="match_market">Match Market</option>
                  <option value="pct_vs_market">Market ± Y%</option>
                </select>
              </div>
              {deltaAction === 'pct_vs_market' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Offset %</label>
                  <input
                    type="number"
                    step="0.5"
                    value={deltaActionValue}
                    onChange={(e) => setDeltaActionValue(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 px-2 py-1.5 tabular-nums"
                  />
                </div>
              )}
            </div>
          )}

          <PriceRulePreviewStrip preview={rulePreview} currency={currencyCtx.baseCurrency} />

          {/* Scope & Guardrails */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Game</label>
              <select
                value={scopeGame}
                onChange={(e) => setScopeGame(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5"
              >
                <option value="All">All Games</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Limits this rule to one trading card game, or leave on All Games to apply everywhere.
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Set Filter</label>
              <input
                type="text"
                placeholder="Optional"
                value={scopeSet}
                onChange={(e) => setScopeSet(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Optional set name or code (e.g., Evolving Skies or 30C) to target a specific set only.
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Condition</label>
              <select
                value={scopeCondition}
                onChange={(e) => setScopeCondition(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5"
              >
                <option value="All">All</option>
                <option value="NM">NM</option>
                <option value="LP">LP</option>
                <option value="MP">MP</option>
                <option value="HP">HP</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Limits this rule to one condition (e.g., NM, LP), or leave on All.
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Min Market $</label>
              <input
                type="number"
                step="0.01"
                placeholder="Any"
                value={scopeMinMarket}
                onChange={(e) => setScopeMinMarket(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Skips cards whose market price is below this amount. Leave blank for no minimum.
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Max Market $</label>
              <input
                type="number"
                step="0.01"
                placeholder="Any"
                value={scopeMaxMarket}
                onChange={(e) => setScopeMaxMarket(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Skips cards whose market price is above this amount. Leave blank to include high-value cards.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Min Price Floor $</label>
              <input
                type="number"
                step="0.05"
                value={minFloor}
                onChange={(e) => setMinFloor(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                The lowest price this rule is allowed to set, no matter how big the discount.
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Min Margin % Over Cost</label>
              <input
                type="number"
                step="1"
                value={minMarginPct}
                onChange={(e) => setMinMarginPct(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Keeps prices at least this % above your recorded purchase cost/cost basis (when one exists).
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Max Single Drop %</label>
              <input
                type="number"
                step="1"
                value={maxDropPct}
                onChange={(e) => setMaxDropPct(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Safety cap: if a single drop is larger than this %, the change is forced to Queue for Approval even on auto rules.
              </p>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Cooldown (Days)</label>
              <input
                type="number"
                min={0}
                value={cooldownDays}
                onChange={(e) => setCooldownDays(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 tabular-nums"
              />
              <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                Minimum wait time before this card can be repriced again by automatic rules.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              <label className="inline-flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={excludeBulk}
                  onChange={(e) => setExcludeBulk(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Exclude bulk items</span>
              </label>
              <p className="mt-0.5 text-[11px] text-slate-500 leading-snug">
                Skips cards marked as bulk so low-value bulk stock stays out of your repricing queue.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBuilderOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || rulePreview.hasZeroOrNegative}
                title={
                  rulePreview.hasZeroOrNegative
                    ? 'Fix the $0.00 price example before saving.'
                    : undefined
                }
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save Rule'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {rules.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-500">
          No automatic repricing rules yet. Create an aging markdown or market-change rule above.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
          {rules.map((rule) => (
            <div
              key={rule.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs bg-white"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{rule.name}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">
                    Priority {rule.priority}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      rule.approval_mode === 'auto'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {rule.approval_mode === 'auto' ? 'Auto-Apply' : 'Queue for Approval'}
                  </span>
                </div>
                <div className="text-slate-500 flex flex-wrap items-center gap-2">
                  <span>
                    {rule.trigger_type === 'aging_unsold'
                      ? `Aging tiers (${(rule.trigger_config as AgingUnsoldTriggerConfig).tiers?.length ?? 0})`
                      : rule.trigger_type === 'market_delta_pct'
                        ? `Market ${(rule.trigger_config as MarketDeltaTriggerConfig).direction} ≥ ${(rule.trigger_config as MarketDeltaTriggerConfig).threshold_pct}%`
                        : `Market drift ≥ ${(rule.trigger_config as MarketDriftTriggerConfig).threshold_pct}%`}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldAlert className="h-3 w-3 text-slate-400" />
                    Max drop {rule.guardrails?.max_single_drop_pct ?? 25}% · Cooldown{' '}
                    {rule.guardrails?.cooldown_days ?? 7}d
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onSavePriceRule({...rule, is_active: !rule.is_active})}
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${
                    rule.is_active
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                  }`}
                >
                  {rule.is_active ? 'Active' : 'Paused'}
                </button>
                <button
                  type="button"
                  onClick={() => void onDeletePriceRule(rule.id)}
                  aria-label={`Delete ${rule.name}`}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
