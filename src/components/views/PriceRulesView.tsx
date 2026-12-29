import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {useMemo, useRef, useState, type FormEvent} from 'react';
import {MarketplaceChannelBadge} from '@/src/components/ui/CardTableCells';
import {DataTable, type DataTableColumn} from '@/src/components/ui/DataTable';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
import {calculateListingPrice} from '@/src/lib/pricing/calculateListingPrice';
import {evaluatePriceGuard} from '@/src/lib/catalog/intelligence';
import {
  convertAmount,
  formatMoneyOrDash,
  getCurrencySymbol,
  getDisplayMarketPrice,
  getOrgCurrencyContext,
  normalizeCurrency,
  SUPPORTED_CURRENCIES,
} from '@/src/lib/currency';
import {calculatePlatformFees, ensureAllPlatformFeeConfigs} from '@/src/lib/formatters';
import {
  evaluateRepricingRuleForItem,
  getRulePlatforms,
  selectWinningRuleForListing,
} from '@/src/lib/repricing/engine';
import {CARD_LANGUAGE_OPTIONS, normalizeLanguage} from '@/src/lib/scanning/language';
import type {
  MarketplacePlatform,
  PlatformFeeConfig,
  RepricingProposal,
  RepricingRoundingMode,
  RepricingRule,
  RepricingStrategy,
  SupportedCurrency,
  TenantWorkspace,
} from '@/src/types/domain';

interface PriceRulesViewProps {
  workspace: TenantWorkspace;
  categories: string[];
  onUpdateFeeConfig: (cfg: PlatformFeeConfig) => Promise<void>;
  onSaveRepricingRule: (rule: RepricingRule) => Promise<void>;
  onDeleteRepricingRule: (ruleId: string) => Promise<void>;
  onRunRepricing: () => Promise<{
    generated: number;
    skippedManual: number;
    skippedNullMarket: number;
  }>;
  onApproveProposal: (proposalId: string) => Promise<void>;
  onRejectProposal: (proposalId: string) => Promise<void>;
  onClearManualOverride: (itemId: string) => Promise<void>;
}

const PLATFORM_NAMES: Record<MarketplacePlatform, string> = {
  ebay: 'eBay',
  shopify: 'Shopify',
  wix: 'Wix',
  square: 'Square',
  mana_pool: 'Mana Pool',
  woocommerce: 'WooCommerce',
  tcgplayer: 'TCGplayer',
  cardmarket: 'Cardmarket',
};

const STRATEGY_LABELS: Record<RepricingStrategy, string> = {
  pct_below: '% Below Market',
  pct_above: '% Above Market',
  flat_below: '$ Below Market',
  flat_above: '$ Above Market',
  match_market: 'Match Market',
  undercut_percent: 'Undercut %',
  markup_percent: 'Markup %',
  margin_floor: 'Margin Floor',
  fee_offset: 'Fee Offset (Target Net %)',
};

const ROUNDING_LABELS: Record<RepricingRoundingMode, string> = {
  charm: 'Charm (.99 / .49)',
  quarter: 'Nearest $0.25',
  nearest_dollar: 'Nearest .00',
  exact: 'Exact $0.01',
};

function formatRulePlainSummary(
  rule: RepricingRule,
  currency: SupportedCurrency,
): string {
  const targets = getRulePlatforms(rule);
  const targetLabel =
    targets.length === 0
      ? 'any channel'
      : targets
          .map((p) => (p === 'manual' ? 'In-Store' : PLATFORM_NAMES[p]))
          .join(' / ');
  const adj = Number(rule.adjustment_value) || 0;
  let formula = 'Match Market';
  if (rule.strategy === 'fee_offset') {
    formula = `Keep ${adj || 100}% Net after fees`;
  } else if (rule.strategy === 'pct_above' || rule.strategy === 'markup_percent') {
    formula = `Market × ${(1 + adj / 100).toFixed(2)}`;
  } else if (rule.strategy === 'pct_below' || rule.strategy === 'undercut_percent') {
    formula = `Market × ${(1 - adj / 100).toFixed(2)}`;
  } else if (rule.strategy === 'flat_above') {
    formula = `Market + ${formatMoneyOrDash(adj, currency)}`;
  } else if (rule.strategy === 'flat_below') {
    formula = `Market − ${formatMoneyOrDash(adj, currency)}`;
  }
  const roundText =
    rule.rounding_mode === 'nearest_dollar'
      ? '.00'
      : rule.rounding_mode === 'quarter'
        ? '$0.25'
        : rule.rounding_mode === 'exact'
          ? '$0.01'
          : '.99 / .49';
  return `If listed on ${targetLabel} → ${formula} · Floor ${formatMoneyOrDash(rule.floor_price, currency)} · Round to ${roundText}`;
}

export function PriceRulesView({
  workspace,
  categories,
  onUpdateFeeConfig,
  onSaveRepricingRule,
  onDeleteRepricingRule,
  onRunRepricing,
  onApproveProposal,
  onRejectProposal,
  onClearManualOverride,
}: PriceRulesViewProps) {
  const {showToast} = useToast();
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<'all' | MarketplacePlatform | 'manual'>('all');
  const [channelFilter, setChannelFilter] = useState<'all' | MarketplacePlatform | 'manual'>('all');
  const [category, setCategory] = useState<string>('all');
  const [conditionFilter, setConditionFilter] = useState<string>('all');
  const [languageFilter, setLanguageFilter] = useState<string>('ALL');
  const [minMarketPrice, setMinMarketPrice] = useState('');
  const [strategy, setStrategy] = useState<RepricingStrategy>('pct_above');
  const [adjustmentValue, setAdjustmentValue] = useState('15');
  const [feePctOverride, setFeePctOverride] = useState('');
  const [fixedFeeOverride, setFixedFeeOverride] = useState('');
  const [minMarginPercent, setMinMarginPercent] = useState('15');
  const [floorPrice, setFloorPrice] = useState('1.99');
  const [ceilingPrice, setCeilingPrice] = useState('');
  const [roundingMode, setRoundingMode] = useState<RepricingRoundingMode>('charm');
  const [sampleMarketInput, setSampleMarketInput] = useState('100.00');
  const [autoApply, setAutoApply] = useState(false); // Defaults to Manual Approval
  const [skipNonEnglish, setSkipNonEnglish] = useState(true);
  const [dryRunPreview, setDryRunPreview] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleNameError, setRuleNameError] = useState<string | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [evalSummary, setEvalSummary] = useState<string | null>(null);
  const [savedFeeId, setSavedFeeId] = useState<string | null>(null);
  const builderRef = useRef<HTMLFormElement | null>(null);

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );
  const pendingProposals = useMemo(
    () => workspace.repricingProposals.filter((p) => p.status === 'pending'),
    [workspace.repricingProposals],
  );
  const overriddenItems = useMemo(
    () => workspace.inventoryItems.filter((i) => i.manual_price_override),
    [workspace.inventoryItems],
  );

  const impactPreview = useMemo(() => {
    const activeRules = workspace.repricingRules.filter((r) => r.is_active);
    let wouldUpdate = 0;
    let skippedLocked = 0;
    let skippedMissing = 0;
    let skippedNonEn = 0;
    const samples: Array<{
      id: string;
      title: string;
      platform: MarketplacePlatform;
      before: number;
      after: number;
      currency: SupportedCurrency;
    }> = [];

    for (const listing of workspace.marketplaceListings) {
      if (listing.status !== 'active') {
        continue;
      }
      const item = workspace.inventoryItems.find((i) => i.id === listing.inventory_item_id);
      if (!item) {
        continue;
      }
      if (item.manual_price_override || listing.manual_price_override) {
        skippedLocked += 1;
        continue;
      }
      const lang = normalizeLanguage(item.language ?? 'EN');
      if (skipNonEnglish && lang !== 'EN' && lang !== 'UNKNOWN') {
        skippedNonEn += 1;
        continue;
      }
      const matchingRule = activeRules.find(
        (r) =>
          (!r.platform || r.platform === listing.platform) &&
          (!r.category || r.category === 'all' || r.category === 'All' || r.category === item.category),
      );
      if (!matchingRule) {
        continue;
      }
      const out = evaluateRepricingRuleForItem({
        rule: matchingRule,
        item,
        listing,
        feeConfigs: workspace.platformFeeConfigs,
        currencyContext: currencyCtx,
      });
      if (out.skippedReason === 'null_market_price') {
        skippedMissing += 1;
        continue;
      }
      if (!out.skippedReason && Math.abs(out.proposedPrice - listing.listed_price) >= 0.01) {
        wouldUpdate += 1;
        if (samples.length < 5) {
          samples.push({
            id: listing.id,
            title: item.title,
            platform: listing.platform,
            before: listing.listed_price,
            after: out.proposedPrice,
            currency: out.listingCurrency,
          });
        }
      }
    }
    return {wouldUpdate, skippedLocked, skippedMissing, skippedNonEn, samples};
  }, [
    workspace.repricingRules,
    workspace.marketplaceListings,
    workspace.inventoryItems,
    workspace.platformFeeConfigs,
    currencyCtx,
    skipNonEnglish,
  ]);

  const handleFeeUpdate = async (cfg: PlatformFeeConfig) => {
    await onUpdateFeeConfig(cfg);
    setSavedFeeId(cfg.id);
    window.setTimeout(() => {
      setSavedFeeId((prev) => (prev === cfg.id ? null : prev));
    }, 1800);
    showToast(`Saved ${PLATFORM_NAMES[cfg.platform]} Marketplace Fees.`, 'success');
  };

  const filteredRules = useMemo(() => {
    const sorted = [...workspace.repricingRules].sort((a, b) => {
      const pa = typeof a.priority === 'number' ? a.priority : 100;
      const pb = typeof b.priority === 'number' ? b.priority : 100;
      return pa - pb;
    });
    if (channelFilter === 'all') {
      return sorted;
    }
    return sorted.filter((r) => {
      const targets = getRulePlatforms(r);
      return targets.length === 0 || targets.includes(channelFilter);
    });
  }, [workspace.repricingRules, channelFilter]);

  const channelComparisonPreview = useMemo(() => {
    const sampleUsd = Math.max(1, Number.parseFloat(sampleMarketInput) || 100);
    const sampleItem = {
      id: 'sample-preview',
      org_id: workspace.organization.id,
      sku: 'SAMPLE-001',
      category: category === 'all' ? 'Pokémon' : category,
      title: 'Sample Card',
      set_name: 'Preview Set',
      card_number: '001',
      condition: conditionFilter === 'all' ? 'NM' : conditionFilter,
      finish: 'holo',
      language: 'EN',
      grading_company: null,
      grade_value: null,
      quantity: 1,
      is_bulk: false,
      cost_basis: 0,
      market_price: sampleUsd,
      market_price_usd: sampleUsd,
      source_currency: 'USD' as SupportedCurrency,
      list_price: 0,
      manual_price_override: false,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock' as const,
      notes: '',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const channels: MarketplacePlatform[] = [
      'ebay',
      'shopify',
      'square',
      'wix',
      'mana_pool',
      'woocommerce',
      'tcgplayer',
      'cardmarket',
    ];
    return channels.map((plat) => {
      const winning = selectWinningRuleForListing(
        workspace.repricingRules,
        sampleItem,
        plat,
        sampleUsd,
      );
      const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === plat);
      const listingCurrency = normalizeCurrency(feeCfg?.currency, currencyCtx.baseCurrency);
      if (!winning) {
        const convertedMarket =
          convertAmount(
            sampleUsd,
            'USD',
            listingCurrency,
            currencyCtx.fxRates,
            currencyCtx.fxBufferPct,
          ) ?? sampleUsd;
        const calc = calculatePlatformFees(plat, convertedMarket, workspace.platformFeeConfigs);
        return {
          platform: plat,
          ruleName: 'No matching rule (Market)',
          listPrice: convertedMarket,
          fees: calc.estimatedFees,
          payout: calc.estimatedEarnings,
          currency: listingCurrency,
        };
      }
      const out = evaluateRepricingRuleForItem({
        rule: winning,
        item: sampleItem,
        listing: {
          id: `preview-${plat}`,
          org_id: workspace.organization.id,
          inventory_item_id: sampleItem.id,
          connection_id: null,
          platform: plat,
          currency: listingCurrency,
          external_listing_id: null,
          status: 'active',
          listed_price: 0,
          listed_quantity: 1,
          estimated_fees: 0,
          estimated_earnings: 0,
          template_id: null,
          rendered_title: '',
          rendered_description: '',
          rendered_payload: {},
          last_synced_at: null,
          created_at: sampleItem.created_at,
          updated_at: sampleItem.updated_at,
        },
        feeConfigs: workspace.platformFeeConfigs,
        currencyContext: currencyCtx,
      });
      const calc = calculatePlatformFees(plat, out.proposedPrice, workspace.platformFeeConfigs);
      return {
        platform: plat,
        ruleName: winning.name,
        listPrice: out.proposedPrice,
        fees: calc.estimatedFees,
        payout: calc.estimatedEarnings,
        currency: out.listingCurrency,
      };
    });
  }, [
    sampleMarketInput,
    workspace.organization.id,
    workspace.repricingRules,
    workspace.platformFeeConfigs,
    category,
    conditionFilter,
    currencyCtx,
  ]);

  const ruleImpactPreview = useMemo(() => {
    const targetPlatform = platform === 'all' || platform === 'manual' ? null : platform;
    const draftRule: RepricingRule = {
      id: 'preview-rule',
      org_id: workspace.organization.id,
      name: name || 'Preview Rule',
      platform: targetPlatform,
      platforms: targetPlatform ? [targetPlatform] : [],
      category: category === 'all' ? null : category,
      set_filter: null,
      condition_filter: conditionFilter === 'all' ? null : conditionFilter,
      language_filter: languageFilter === 'ALL' ? null : languageFilter,
      min_market_price: minMarketPrice ? Number(minMarketPrice) : null,
      max_market_price: null,
      skip_non_english: skipNonEnglish,
      strategy,
      adjustment_value: Number(adjustmentValue) || 0,
      fee_percent_override: feePctOverride ? Number(feePctOverride) : null,
      fixed_fee_override: fixedFeeOverride ? Number(fixedFeeOverride) : null,
      min_margin_percent: Number(minMarginPercent) || 0,
      floor_price: Number(floorPrice) || 0.25,
      rounding_mode: roundingMode,
      priority: 100,
      auto_apply: autoApply,
      is_active: true,
      created_at: '',
      updated_at: '',
    };
    const invMap = new Map(workspace.inventoryItems.map((i) => [i.id, i]));
    let affected = 0;
    let deltaSum = 0;
    let floorBlocked = 0;
    for (const listing of workspace.marketplaceListings) {
      if (listing.status !== 'active' && listing.status !== 'draft') continue;
      if (targetPlatform && listing.platform !== targetPlatform) continue;
      const item = invMap.get(listing.inventory_item_id);
      if (!item) continue;
      const res = calculateListingPrice({
        item,
        platform: listing.platform,
        rules: [draftRule],
        feeConfigs: workspace.platformFeeConfigs,
        currencyCtx,
        targetCurrency: listing.currency ?? currencyCtx.baseCurrency,
        listing,
      });
      if (res.appliedRuleId === 'preview-rule' && res.price !== null) {
        affected += 1;
        deltaSum += res.price - listing.listed_price;
        if (res.guardrailFlags.includes('floor_clamped')) {
          floorBlocked += 1;
        }
      }
    }
    const avgDelta = affected > 0 ? deltaSum / affected : 0;
    return {affected, avgDelta, floorBlocked};
  }, [
    workspace.organization.id,
    workspace.inventoryItems,
    workspace.marketplaceListings,
    workspace.platformFeeConfigs,
    name,
    platform,
    category,
    conditionFilter,
    languageFilter,
    minMarketPrice,
    skipNonEnglish,
    strategy,
    adjustmentValue,
    feePctOverride,
    fixedFeeOverride,
    minMarginPercent,
    floorPrice,
    roundingMode,
    autoApply,
    currencyCtx,
  ]);

  const handleCreateRule = async (e: FormEvent) => {
    e.preventDefault();
    const ruleName = name.trim();
    if (!ruleName) {
      setRuleNameError('Please enter a Rule Name before saving.');
      return;
    }
    setRuleNameError(null);
    setSavingRule(true);
    try {
      const now = new Date().toISOString();
      const parsedCeil = Number.parseFloat(ceilingPrice);
      const parsedMinMkt = Number.parseFloat(minMarketPrice);
      const parsedFeePct = Number.parseFloat(feePctOverride);
      const parsedFixedFee = Number.parseFloat(fixedFeeOverride);
      await onSaveRepricingRule({
        id: crypto.randomUUID(),
        org_id: workspace.organization.id,
        name: ruleName,
        platform: platform === 'all' || platform === 'manual' ? null : platform,
        platforms: platform === 'all' ? null : [platform],
        category: category === 'all' ? null : category,
        condition_filter: conditionFilter === 'all' ? null : conditionFilter,
        language_filter: languageFilter === 'ALL' ? null : languageFilter,
        min_market_price:
          Number.isFinite(parsedMinMkt) && parsedMinMkt > 0 ? parsedMinMkt : null,
        skip_non_english: skipNonEnglish,
        strategy,
        adjustment_value: Math.max(0, Number.parseFloat(adjustmentValue) || 0),
        fee_percent_override:
          Number.isFinite(parsedFeePct) && parsedFeePct >= 0 ? parsedFeePct : null,
        fixed_fee_override:
          Number.isFinite(parsedFixedFee) && parsedFixedFee >= 0 ? parsedFixedFee : null,
        min_margin_percent: Math.max(0, Number.parseFloat(minMarginPercent) || 0),
        floor_price: Math.max(0.01, Number.parseFloat(floorPrice) || 0.99),
        ceiling_price: Number.isFinite(parsedCeil) && parsedCeil > 0 ? parsedCeil : null,
        rounding_mode: roundingMode,
        priority: (workspace.repricingRules.length + 1) * 10,
        auto_apply: autoApply,
        is_active: true,
        created_at: now,
        updated_at: now,
      });
      setName('');
      showToast(`Saved price rule "${ruleName}".`, 'success');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save price rule. Please try again.';
      showToast(message, 'error');
    } finally {
      setSavingRule(false);
    }
  };

  const handleRunEvaluation = async () => {
    setRunningEval(true);
    setEvalSummary(null);
    try {
      const summary = await onRunRepricing();
      const msg = `Updated ${summary.generated} listing(s) · Skipped ${summary.skippedManual} price-locked · ${summary.skippedNullMarket} missing market price`;
      setEvalSummary(msg);
      showToast(msg, 'success');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to run price rules. Please try again.';
      showToast(message, 'error');
    } finally {
      setRunningEval(false);
    }
  };

  const ruleColumns: DataTableColumn<RepricingRule>[] = [
    {
      id: 'name',
      header: 'Rule Name',
      accessor: (r) => r.name,
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {r.auto_apply ? 'Auto-Apply' : 'Manual Approval'} · {ROUNDING_LABELS[r.rounding_mode ?? 'charm']}
          </div>
        </div>
      ),
    },
    {
      id: 'scope',
      header: 'Channel & Game',
      accessor: (r) => `${r.platform ? PLATFORM_NAMES[r.platform] : 'All Channels'} ${r.category ?? 'All Games'}`,
      sortable: true,
      render: (r) => (
        <span className="text-xs text-slate-700 whitespace-nowrap">
          {r.platform ? PLATFORM_NAMES[r.platform] : 'All Channels'} · {r.category || 'All Games'}
        </span>
      ),
    },
    {
      id: 'strategy',
      header: 'Pricing Rule',
      accessor: (r) => `${STRATEGY_LABELS[r.strategy]} ${r.adjustment_value}`,
      sortable: true,
      render: (r) => (
        <span className="text-xs font-medium text-slate-800 whitespace-nowrap">
          {STRATEGY_LABELS[r.strategy]} ({r.adjustment_value})
        </span>
      ),
    },
    {
      id: 'guardrails',
      header: 'Floor / Ceiling',
      accessor: (r) => r.floor_price,
      sortable: true,
      align: 'right',
      render: (r) => (
        <span className="tabular-nums text-xs text-slate-700 whitespace-nowrap">
          {formatMoneyOrDash(r.floor_price, currencyCtx.baseCurrency)}
          {r.ceiling_price
            ? ` – ${formatMoneyOrDash(r.ceiling_price, currencyCtx.baseCurrency)}`
            : ' min'}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (r) => (r.is_active ? 'Active' : 'Paused'),
      sortable: true,
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              void onSaveRepricingRule({
                ...r,
                is_active: !r.is_active,
                updated_at: new Date().toISOString(),
              }).then(() => {
                showToast(
                  `${r.name} ${r.is_active ? 'paused' : 'activated'}.`,
                  'success',
                );
              });
            }}
            className={`rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
              r.is_active
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-50 text-slate-500'
            }`}
          >
            {r.is_active ? 'Active' : 'Paused'}
          </button>
          <button
            type="button"
            onClick={() => {
              void onDeleteRepricingRule(r.id).then(() => {
                showToast(`Deleted price rule "${r.name}".`, 'info');
              });
            }}
            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
            aria-label={`Delete rule ${r.name}`}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  const proposalColumns: DataTableColumn<RepricingProposal>[] = [
    {
      id: 'card',
      header: 'Card & Channel',
      accessor: (prop) => {
        const inv = workspace.inventoryItems.find((i) => i.id === prop.inventory_item_id);
        return `${inv?.title ?? 'Listing'} ${PLATFORM_NAMES[prop.platform]}`;
      },
      sortable: true,
      render: (prop) => {
        const inv = workspace.inventoryItems.find((i) => i.id === prop.inventory_item_id);
        const lst = workspace.marketplaceListings.find((l) => l.id === prop.listing_id);
        const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === prop.platform);
        const propCurrency = normalizeCurrency(
          lst?.currency ?? feeCfg?.currency,
          currencyCtx.baseCurrency,
        );
        const market = inv ? getDisplayMarketPrice(inv, currencyCtx, propCurrency) : null;
        const guard = inv
          ? evaluatePriceGuard(
              {
                id: inv.id,
                category: inv.category,
                title: inv.title,
                set_name: inv.set_name,
                card_number: inv.card_number,
                price: prop.proposed_price,
                market_price: inv.market_price,
              },
              workspace.inventoryItems,
              0.4,
            )
          : null;
        return (
          <div>
            <div className="text-sm font-medium text-slate-900">
              {inv?.title ?? 'Listing'} · {PLATFORM_NAMES[prop.platform]}{' '}
              <span className="tabular-nums text-xs text-slate-400">({propCurrency})</span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {prop.reason}
              {market?.showUsdSubLabel && market.usdFormatted && (
                <span className="ml-2 tabular-nums text-slate-400">
                  · USD {market.usdFormatted}
                </span>
              )}
            </div>
            {guard && (
              <div className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                <span>
                  Proposed price is {guard.variancePct}% {guard.direction} your other copies ({formatMoneyOrDash(guard.siblingMedian, propCurrency)})
                </span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'current',
      header: 'Current',
      accessor: (p) => p.current_price,
      sortable: true,
      align: 'right',
      render: (prop) => {
        const lst = workspace.marketplaceListings.find((l) => l.id === prop.listing_id);
        const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === prop.platform);
        const propCurrency = normalizeCurrency(
          lst?.currency ?? feeCfg?.currency,
          currencyCtx.baseCurrency,
        );
        return (
          <span className="tabular-nums text-xs text-slate-400 line-through whitespace-nowrap">
            {formatMoneyOrDash(prop.current_price, propCurrency)}
          </span>
        );
      },
    },
    {
      id: 'proposed',
      header: 'Suggested',
      accessor: (p) => p.proposed_price,
      sortable: true,
      align: 'right',
      render: (prop) => {
        const lst = workspace.marketplaceListings.find((l) => l.id === prop.listing_id);
        const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === prop.platform);
        const propCurrency = normalizeCurrency(
          lst?.currency ?? feeCfg?.currency,
          currencyCtx.baseCurrency,
        );
        return (
          <div className="text-right tabular-nums whitespace-nowrap">
            <div className="text-sm font-semibold text-slate-900">
              {formatMoneyOrDash(prop.proposed_price, propCurrency)}
            </div>
            <div className="text-xs text-emerald-700">
              Payout {formatMoneyOrDash(prop.estimated_earnings, propCurrency)}
            </div>
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: 'Decision',
      align: 'right',
      render: (prop) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => {
              void onApproveProposal(prop.id).then(() => {
                showToast('Price suggestion approved and applied.', 'success');
              });
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Approve</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void onRejectProposal(prop.id).then(() => {
                showToast('Price suggestion dismissed.', 'info');
              });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" />
            <span>Dismiss</span>
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Marketplace Fees */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Marketplace Fees</h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Defaults: eBay 13.25% + $0.40 · Shopify, Wix, Square &amp; WooCommerce 2.90% + $0.30 · Mana Pool 8.50% + $0.30 · TCGplayer 10.25% + $0.30 · Cardmarket 5.00% + $0.00. Used to calculate your exact net payout and minimum profit floors.
          </p>
        </div>
        <div className="divide-y divide-slate-100">
          {ensureAllPlatformFeeConfigs(
            workspace.organization.id,
            workspace.platformFeeConfigs,
            currencyCtx.baseCurrency,
          ).map((cfg) => {
            const channelCurrency = normalizeCurrency(cfg.currency, currencyCtx.baseCurrency);
            return (
              <div
                key={cfg.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <span>{PLATFORM_NAMES[cfg.platform]}</span>
                  <InlineSavedCheck visible={savedFeeId === cfg.id} />
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Currency</span>
                    <select
                      value={channelCurrency}
                      onChange={(e) =>
                        void handleFeeUpdate({
                          ...cfg,
                          currency: e.target.value as SupportedCurrency,
                        })
                      }
                      aria-label={`${PLATFORM_NAMES[cfg.platform]} currency`}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 tabular-nums text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {SUPPORTED_CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Percent (%)</span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={cfg.percent_fee}
                      onChange={(e) =>
                        void handleFeeUpdate({
                          ...cfg,
                          percent_fee: Math.max(0, Number.parseFloat(e.target.value) || 0),
                        })
                      }
                      className="w-20 rounded-md border border-slate-300 px-2 py-1 text-right tabular-nums text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Fixed ({channelCurrency})</span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={cfg.fixed_fee}
                      onChange={(e) =>
                        void handleFeeUpdate({
                          ...cfg,
                          fixed_fee: Math.max(0, Number.parseFloat(e.target.value) || 0),
                        })
                      }
                      className="w-20 rounded-md border border-slate-300 px-2 py-1 text-right tabular-nums text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Price Rules + Builder */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Pricing Rules ({workspace.repricingRules.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              New rules default to Manual Approval with charm pricing (.99 / .49). Price Locked cards and non-English cards without matching market prices are protected.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDryRunPreview((v) => !v)}
              className={`inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                dryRunPreview
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Dry-Run Preview</span>
            </button>
            <button
              type="button"
              onClick={() => builderRef.current?.scrollIntoView({behavior: 'smooth'})}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap motion-safe:transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Price Rule</span>
            </button>
            <button
              type="button"
              disabled={runningEval}
              onClick={handleRunEvaluation}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 text-emerald-600" />
              <span>{runningEval ? 'Checking Listings...' : 'Run Rules'}</span>
            </button>
          </div>
        </div>

        {dryRunPreview && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-slate-900">Impact Preview (Dry Run)</div>
                <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                  <strong className="text-emerald-800">{impactPreview.wouldUpdate}</strong> listing(s) would update ·{' '}
                  <strong>{impactPreview.skippedLocked}</strong> Price Locked skipped ·{' '}
                  <strong>{impactPreview.skippedNonEn}</strong> non-English skipped ·{' '}
                  <strong>{impactPreview.skippedMissing}</strong> missing market price
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <span>Sample Market (USD):</span>
                <input
                  type="number"
                  step="1"
                  min={1}
                  value={sampleMarketInput}
                  onChange={(e) => setSampleMarketInput(e.target.value)}
                  className="w-24 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-right tabular-nums text-xs font-semibold text-slate-900"
                />
              </label>
            </div>

            {/* Side-by-Side Channel Comparison */}
            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Channel</th>
                    <th className="px-4 py-2.5 font-semibold">Winning Rule</th>
                    <th className="px-4 py-2.5 text-right font-semibold">List Price</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Est. Fees</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Est. Payout</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {channelComparisonPreview.map((row) => (
                    <tr key={row.platform}>
                      <td className="px-4 py-2.5">
                        <MarketplaceChannelBadge platform={row.platform} />
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{row.ruleName}</td>
                      <td className="px-4 py-2.5 text-right font-bold text-slate-900">
                        {formatMoneyOrDash(row.listPrice, row.currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-500">
                        {formatMoneyOrDash(row.fees, row.currency)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">
                        {formatMoneyOrDash(row.payout, row.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {impactPreview.samples.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                {impactPreview.samples.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <span className="font-semibold text-slate-900">
                      {s.title} <span className="text-slate-400">({PLATFORM_NAMES[s.platform]})</span>
                    </span>
                    <span className="tabular-nums flex items-center gap-2">
                      <span className="text-slate-400 line-through">
                        {formatMoneyOrDash(s.before, s.currency)}
                      </span>
                      <span className="font-bold text-emerald-700">
                        {formatMoneyOrDash(s.after, s.currency)}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Precedence Banner & Channel Filter Pills */}
        <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {id: 'all', label: 'All'},
                {id: 'ebay', label: 'eBay'},
                {id: 'shopify', label: 'Shopify'},
                {id: 'square', label: 'Square'},
                {id: 'wix', label: 'Wix'},
                {id: 'mana_pool', label: 'Mana Pool'},
                {id: 'woocommerce', label: 'WooCommerce'},
                {id: 'tcgplayer', label: 'TCGplayer'},
                {id: 'cardmarket', label: 'Cardmarket'},
                {id: 'manual', label: 'In-Store'},
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setChannelFilter(pill.id)}
                className={`inline-flex min-h-[34px] items-center rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                  channelFilter === pill.id
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
          <div className="text-[11px] font-medium text-slate-500">
            Precedence: <strong className="text-slate-700">1. Price Locked</strong> →{' '}
            <strong className="text-slate-700">2. Channel Rule</strong> →{' '}
            <strong className="text-slate-700">3. Most Specific Scope</strong>
          </div>
        </div>

        {/* Rule Cards Grid */}
        {filteredRules.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredRules.map((rule, idx) => {
              const targets = getRulePlatforms(rule);
              const firstPlat = targets.find((p) => p !== 'manual') as MarketplacePlatform | undefined;
              return (
                <div
                  key={rule.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        {firstPlat ? (
                          <MarketplaceChannelBadge platform={firstPlat} />
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                            {targets.includes('manual') ? 'In-Store' : 'All Channels'}
                          </span>
                        )}
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {rule.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void onSaveRepricingRule({
                            ...rule,
                            is_active: !rule.is_active,
                            updated_at: new Date().toISOString(),
                          })
                        }
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold shrink-0 ${
                          rule.is_active
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-100 text-slate-500'
                        }`}
                      >
                        {rule.is_active ? 'Active' : 'Paused'}
                      </button>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed tabular-nums">
                      {formatRulePlainSummary(rule, currencyCtx.baseCurrency)}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {rule.category && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                          {rule.category}
                        </span>
                      )}
                      {rule.condition_filter && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                          {rule.condition_filter}
                        </span>
                      )}
                      {(rule.skip_non_english ?? true) && (
                        <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 font-medium text-amber-800">
                          Skip non-EN unpriced
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() =>
                          void onSaveRepricingRule({
                            ...rule,
                            priority: Math.max(1, (rule.priority ?? (idx + 1) * 10) - 15),
                            updated_at: new Date().toISOString(),
                          })
                        }
                        title="Move higher priority"
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === filteredRules.length - 1}
                        onClick={() =>
                          void onSaveRepricingRule({
                            ...rule,
                            priority: (rule.priority ?? (idx + 1) * 10) + 15,
                            updated_at: new Date().toISOString(),
                          })
                        }
                        title="Move lower priority"
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void onDeleteRepricingRule(rule.id).then(() =>
                          showToast(`Deleted rule "${rule.name}".`, 'info'),
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {evalSummary && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-3 text-xs text-emerald-900">
            {evalSummary}
          </div>
        )}

        <DataTable
          rows={workspace.repricingRules}
          rowKey={(r) => r.id}
          columns={ruleColumns}
          searchPlaceholder="Search rules by name, channel, or game..."
          searchAccessor={(r) =>
            `${r.name} ${r.platform ? PLATFORM_NAMES[r.platform] : 'All Channels'} ${r.category ?? 'All Games'} ${STRATEGY_LABELS[r.strategy]}`
          }
          emptyTitle="No price rules yet"
          emptyDescription="Create a rule below to automatically suggest updated prices whenever market values shift."
        />

        <form
          ref={builderRef}
          onSubmit={handleCreateRule}
          className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]"
        >
          <h3 className="text-sm font-semibold text-slate-900">Add a New Price Rule</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Rule Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (ruleNameError && e.target.value.trim()) {
                    setRuleNameError(null);
                  }
                }}
                aria-invalid={Boolean(ruleNameError)}
                placeholder="e.g. Pokémon Singles 2% Below Market"
                className={`w-full rounded-lg border bg-white px-3 py-2 text-sm focus:outline-none ${
                  ruleNameError
                    ? 'border-red-400 focus:border-red-500 ring-1 ring-red-200'
                    : 'border-slate-300 focus:border-emerald-600'
                }`}
              />
              {ruleNameError && (
                <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                  {ruleNameError}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Channel</label>
              <select
                value={platform}
                onChange={(e) =>
                  setPlatform(e.target.value as 'all' | MarketplacePlatform | 'manual')
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="all">All Channels (Fallback)</option>
                <option value="ebay">eBay</option>
                <option value="shopify">Shopify</option>
                <option value="wix">Wix</option>
                <option value="square">Square</option>
                <option value="mana_pool">Mana Pool</option>
                <option value="woocommerce">WooCommerce</option>
                <option value="tcgplayer">TCGplayer</option>
                <option value="cardmarket">Cardmarket</option>
                <option value="manual">In-Store / Direct</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Game / Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="all">All Games</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Condition</label>
              <select
                value={conditionFilter}
                onChange={(e) => setConditionFilter(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="all">Any Condition</option>
                <option value="NM">NM</option>
                <option value="LP">LP</option>
                <option value="MP">MP</option>
                <option value="HP">HP</option>
                <option value="DMG">DMG</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Language</label>
              <select
                value={languageFilter}
                onChange={(e) => setLanguageFilter(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="ALL">All Languages</option>
                {CARD_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Min Market Price ({getCurrencySymbol(currencyCtx.baseCurrency)})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                placeholder="Any (e.g. 20.00)"
                value={minMarketPrice}
                onChange={(e) => setMinMarketPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 tabular-nums text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Formula Mode</label>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as RepricingStrategy)}
                className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs"
              >
                <option value="pct_above">% Above Market</option>
                <option value="pct_below">% Below Market</option>
                <option value="fee_offset">Fee Offset (Target Net %)</option>
                <option value="flat_above">{getCurrencySymbol(currencyCtx.baseCurrency)} Above Market</option>
                <option value="flat_below">{getCurrencySymbol(currencyCtx.baseCurrency)} Below Market</option>
                <option value="match_market">Match Market (100%)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {strategy === 'fee_offset'
                  ? 'Target Net (%)'
                  : strategy.startsWith('flat')
                    ? `Amount (${getCurrencySymbol(currencyCtx.baseCurrency)})`
                    : 'Percent (%)'}
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                disabled={strategy === 'match_market'}
                value={strategy === 'match_market' ? '0' : adjustmentValue}
                onChange={(e) => setAdjustmentValue(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 tabular-nums text-xs disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Floor Price ({getCurrencySymbol(currencyCtx.baseCurrency)})
              </label>
              <input
                type="number"
                step="0.01"
                min={0.01}
                value={floorPrice}
                onChange={(e) => setFloorPrice(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Ceiling ({getCurrencySymbol(currencyCtx.baseCurrency)})
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                placeholder="Optional"
                value={ceilingPrice}
                onChange={(e) => setCeilingPrice(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Min Margin (%)
              </label>
              <input
                type="number"
                step="1"
                min={0}
                value={minMarginPercent}
                onChange={(e) => setMinMarginPercent(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Rounding
              </label>
              <select
                value={roundingMode}
                onChange={(e) => setRoundingMode(e.target.value as RepricingRoundingMode)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
              >
                <option value="charm">Charm (.99 / .49)</option>
                <option value="nearest_dollar">Nearest .00</option>
                <option value="quarter">Nearest $0.25</option>
                <option value="exact">Exact $0.01</option>
              </select>
            </div>
          </div>

          {strategy === 'fee_offset' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Fee % Override (Optional — auto-pulls from channel config)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  placeholder="Auto (e.g. 13.25% eBay)"
                  value={feePctOverride}
                  onChange={(e) => setFeePctOverride(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 tabular-nums text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Fixed Fee Override ($) (Optional)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  placeholder="Auto (e.g. $0.40 eBay)"
                  value={fixedFeeOverride}
                  onChange={(e) => setFixedFeeOverride(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 tabular-nums text-xs"
                />
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-700 tabular-nums">
            Dry-run impact: Affects{' '}
            <span className="font-semibold text-slate-900">{ruleImpactPreview.affected}</span>{' '}
            listing(s) · Avg change{' '}
            <span
              className={`font-semibold ${
                ruleImpactPreview.avgDelta >= 0 ? 'text-emerald-700' : 'text-rose-600'
              }`}
            >
              {ruleImpactPreview.avgDelta >= 0 ? '+' : ''}
              {formatMoneyOrDash(ruleImpactPreview.avgDelta, currencyCtx.baseCurrency)}
            </span>{' '}
            · <span className="font-semibold text-slate-900">{ruleImpactPreview.floorBlocked}</span>{' '}
            blocked by floor guardrail
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-col gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipNonEnglish}
                  onChange={(e) => setSkipNonEnglish(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>Skip non-English cards without matching language pricing</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoApply}
                  onChange={(e) => setAutoApply(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>Apply automatically without waiting for my approval</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={savingRule}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{savingRule ? 'Saving...' : 'Save Price Rule'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Pending Price Suggestions Queue */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Price Suggestions Waiting for Approval ({pendingProposals.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Review each suggested update before pushing it to your live listings.
          </p>
        </div>

        <DataTable
          rows={pendingProposals}
          rowKey={(p) => p.id}
          columns={proposalColumns}
          searchPlaceholder="Filter suggestions by card name or channel..."
          searchAccessor={(prop) => {
            const inv = workspace.inventoryItems.find((i) => i.id === prop.inventory_item_id);
            return `${inv?.title ?? ''} ${PLATFORM_NAMES[prop.platform]} ${prop.reason}`;
          }}
          emptyTitle="No pending price suggestions"
          emptyDescription="Click Run Rules above to scan your active listings against your rules."
        />
      </section>

      {/* Price Locked Guardrail */}
      {overriddenItems.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3.5 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Price Locked Cards Protected from Auto-Updates ({overriddenItems.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-100">
            {overriddenItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-slate-900">{item.title}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="tabular-nums text-slate-600">
                    {item.location_slot ?? item.sku}
                  </span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="tabular-nums font-semibold text-slate-800">
                    Price Locked at {formatMoneyOrDash(item.list_price, currencyCtx.baseCurrency)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void onClearManualOverride(item.id).then(() => {
                      showToast(`Unlocked ${item.title} for price rules.`, 'info');
                    });
                  }}
                  className="rounded-md border border-slate-200 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Unlock for Rules
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
