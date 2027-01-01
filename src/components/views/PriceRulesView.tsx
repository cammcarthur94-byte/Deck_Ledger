import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {AutoRepricingRuleForm} from '@/src/components/pricing/AutoRepricingRulesSection';
import {PriceRulePreviewStrip} from '@/src/components/pricing/PriceRulePreviewStrip';
import {MarketplaceChannelBadge} from '@/src/components/ui/CardTableCells';
import {DataTable, type DataTableColumn} from '@/src/components/ui/DataTable';
import {useToast} from '@/src/components/ui/ToastProvider';
import {calculateListingPrice} from '@/src/lib/pricing/calculateListingPrice';
import {
  buildPreviewBrackets,
  buildPriceRulePreview,
  createRepricingRuleEvaluator,
} from '@/src/lib/pricing/priceRulePreview';
import {evaluatePriceGuard} from '@/src/lib/catalog/intelligence';
import type {RepricingCandidate} from '@/src/lib/repricingEngine';
import {
  convertAmount,
  formatMoneyOrDash,
  getCurrencySymbol,
  getDisplayMarketPrice,
  getOrgCurrencyContext,
  normalizeCurrency,
} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {formatRepricingStrategyLabel} from '@/src/lib/merchantLabels';
import {
  evaluateRepricingRuleForItem,
  getRulePlatforms,
  selectWinningRuleForListing,
} from '@/src/lib/repricing/engine';
import {CARD_LANGUAGE_OPTIONS, normalizeLanguage} from '@/src/lib/scanning/language';
import type {
  AgingUnsoldTriggerConfig,
  MarketDeltaTriggerConfig,
  MarketDriftTriggerConfig,
  MarketplacePlatform,
  PlatformFeeConfig,
  PriceRule,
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
  onSavePriceRule?: (rule: PriceRule) => Promise<void>;
  onDeletePriceRule?: (ruleId: string) => Promise<void>;
  onEvaluatePriceRules?: (dryRun: boolean) => Promise<{
    queuedCount: number;
    autoAppliedCount: number;
    candidates: RepricingCandidate[];
  }>;
  onOpenMarketplaces?: () => void;
  onOpenActionCenterPricing?: () => void;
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

function formatRuleActionParts(
  rule: RepricingRule,
  currency: SupportedCurrency,
): {actionLabel: string; roundLabel: string} {
  const adj = Number(rule.adjustment_value) || 0;
  let actionLabel = 'Match Market';
  if (rule.strategy === 'fee_offset') {
    actionLabel = `Keep ${adj || 100}% Net`;
  } else if (rule.strategy === 'pct_above' || rule.strategy === 'markup_percent') {
    actionLabel = adj === 0 ? 'Match Market' : `Market + ${adj}%`;
  } else if (rule.strategy === 'pct_below' || rule.strategy === 'undercut_percent') {
    actionLabel = adj === 0 ? 'Match Market' : `Market − ${adj}%`;
  } else if (rule.strategy === 'flat_above') {
    actionLabel = adj === 0 ? 'Match Market' : `Market + ${formatMoneyOrDash(adj, currency)}`;
  } else if (rule.strategy === 'flat_below') {
    actionLabel = adj === 0 ? 'Match Market' : `Market − ${formatMoneyOrDash(adj, currency)}`;
  }
  const roundLabel =
    rule.rounding_mode === 'nearest_dollar'
      ? 'Round .00'
      : rule.rounding_mode === 'quarter'
        ? 'Nearest $0.25'
        : rule.rounding_mode === 'exact'
          ? 'Exact $0.01'
          : 'Round .99 / .49';
  return {actionLabel, roundLabel};
}

function useDialogA11y(open: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const dialog = dialogRef.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusables = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const timer = window.setTimeout(() => {
      (focusables()[0] ?? dialog)?.focus({preventScroll: true});
    }, 0);
    const onKeyDown = (e: KeyboardEvent) => {
      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'));
      if (dialogs[dialogs.length - 1] !== dialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !dialog) return;
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        dialog.focus({preventScroll: true});
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialog.contains(active))) {
        e.preventDefault();
        last.focus({preventScroll: true});
      } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
        e.preventDefault();
        first.focus({preventScroll: true});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      if (!document.querySelector('[role="dialog"][aria-modal="true"]')) {
        document.body.style.overflow = prevOverflow;
      }
      if (trigger?.isConnected) trigger.focus({preventScroll: true});
    };
  }, [open]);
  return dialogRef;
}

export function PriceRulesView({
  workspace,
  categories,
  onUpdateFeeConfig: _onUpdateFeeConfig,
  onSaveRepricingRule,
  onDeleteRepricingRule,
  onRunRepricing,
  onApproveProposal,
  onRejectProposal,
  onClearManualOverride,
  onSavePriceRule,
  onDeletePriceRule,
  onEvaluatePriceRules,
  onOpenMarketplaces,
  onOpenActionCenterPricing,
}: PriceRulesViewProps) {
  const {showToast} = useToast();
  const [confirmDeleteRuleId, setConfirmDeleteRuleId] = useState<string | null>(null);
  const [editingRule, setEditingRule] = useState<RepricingRule | null>(null);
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
  const [impactDrillDownOpen, setImpactDrillDownOpen] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleNameError, setRuleNameError] = useState<string | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [evalSummary, setEvalSummary] = useState<string | null>(null);
  const [ruleTypeFilter, setRuleTypeFilter] = useState<'all' | 'channel_markup' | 'auto_repricing'>('all');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [headerMoreOpen, setHeaderMoreOpen] = useState(false);
  const headerMoreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!headerMoreOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (headerMoreRef.current && !headerMoreRef.current.contains(event.target as Node)) {
        setHeaderMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [headerMoreOpen]);
  const [createRuleKind, setCreateRuleKind] = useState<'channel_markup' | 'auto_repricing'>('channel_markup');
  const [autoFormPreset, setAutoFormPreset] = useState<'aging' | 'market_drop'>('aging');
  const [autoDryRunResult, setAutoDryRunResult] = useState<{
    queuedCount: number;
    autoAppliedCount: number;
    candidates: RepricingCandidate[];
  } | null>(null);
  const [confirmDiscardRule, setConfirmDiscardRule] = useState(false);
  const [autoFormDirty, setAutoFormDirty] = useState(false);
  const ruleFormSignature = JSON.stringify([
    name,
    platform,
    category,
    conditionFilter,
    languageFilter,
    minMarketPrice,
    strategy,
    adjustmentValue,
    feePctOverride,
    fixedFeeOverride,
    minMarginPercent,
    floorPrice,
    ceilingPrice,
    roundingMode,
    sampleMarketInput,
    autoApply,
    skipNonEnglish,
  ]);
  const ruleFormInitialSignatureRef = useRef('');
  const ruleFormSignatureRef = useRef(ruleFormSignature);
  ruleFormSignatureRef.current = ruleFormSignature;
  const requestRuleModalClose = () => {
    if (savingRule) return;
    if (confirmDiscardRule) {
      setConfirmDiscardRule(false);
      return;
    }
    const channelFieldsDirty =
      ruleFormInitialSignatureRef.current !== '' &&
      ruleFormSignature !== ruleFormInitialSignatureRef.current;
    if (createModalOpen && (autoFormDirty || channelFieldsDirty)) {
      setConfirmDiscardRule(true);
      return;
    }
    setCreateModalOpen(false);
  };
  const createDialogRef = useDialogA11y(createModalOpen, requestRuleModalClose);
  useEffect(() => {
    if (!createModalOpen) return;
    ruleFormInitialSignatureRef.current = ruleFormSignatureRef.current;
    setConfirmDiscardRule(false);
    setAutoFormDirty(false);
  }, [createModalOpen]);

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
      ruleName: string;
    }> = [];
    const drillDown: Array<{
      id: string;
      title: string;
      platform: MarketplacePlatform;
      ruleName: string;
      outcome: 'update' | 'skipped';
      reason: string;
      before: number;
      after?: number;
      currency: SupportedCurrency;
    }> = [];

    const skipReasonLabel = (reason: string | null): string => {
      if (reason === 'manual_price_override') return 'Price Locked (manual override)';
      if (reason === 'non_english_unpriced') return 'Non-English card skipped';
      if (reason === 'null_market_price') return 'Missing market price';
      return 'Skipped by rule guardrail';
    };

    for (const listing of workspace.marketplaceListings) {
      if (listing.status !== 'active') {
        continue;
      }
      const item = workspace.inventoryItems.find((i) => i.id === listing.inventory_item_id);
      if (!item) {
        continue;
      }
      const matchingRule = activeRules.find(
        (r) =>
          (!r.platform || r.platform === listing.platform) &&
          (!r.category || r.category === 'all' || r.category === 'All' || r.category === item.category),
      );
      const ruleName = matchingRule?.name ?? 'No matching rule';
      if (item.manual_price_override || listing.manual_price_override) {
        skippedLocked += 1;
        drillDown.push({
          id: listing.id,
          title: item.title,
          platform: listing.platform,
          ruleName,
          outcome: 'skipped',
          reason: 'Price Locked (manual override)',
          before: listing.listed_price,
          currency: listing.currency ?? 'USD',
        });
        continue;
      }
      const lang = normalizeLanguage(item.language ?? 'EN');
      if (skipNonEnglish && lang !== 'EN' && lang !== 'UNKNOWN') {
        skippedNonEn += 1;
        drillDown.push({
          id: listing.id,
          title: item.title,
          platform: listing.platform,
          ruleName,
          outcome: 'skipped',
          reason: 'Non-English card skipped',
          before: listing.listed_price,
          currency: listing.currency ?? 'USD',
        });
        continue;
      }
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
      if (out.skippedReason) {
        if (out.skippedReason === 'null_market_price') skippedMissing += 1;
        else if (out.skippedReason === 'non_english_unpriced') skippedNonEn += 1;
        else if (out.skippedReason === 'manual_price_override') skippedLocked += 1;
        drillDown.push({
          id: listing.id,
          title: item.title,
          platform: listing.platform,
          ruleName: matchingRule.name,
          outcome: 'skipped',
          reason: skipReasonLabel(out.skippedReason),
          before: listing.listed_price,
          currency: out.listingCurrency,
        });
        continue;
      }
      if (Math.abs(out.proposedPrice - listing.listed_price) >= 0.01) {
        wouldUpdate += 1;
        drillDown.push({
          id: listing.id,
          title: item.title,
          platform: listing.platform,
          ruleName: matchingRule.name,
          outcome: 'update',
          reason: 'Would update listing price',
          before: listing.listed_price,
          after: out.proposedPrice,
          currency: out.listingCurrency,
        });
        if (samples.length < 5) {
          samples.push({
            id: listing.id,
            title: item.title,
            platform: listing.platform,
            before: listing.listed_price,
            after: out.proposedPrice,
            currency: out.listingCurrency,
            ruleName: matchingRule.name,
          });
        }
      } else {
        drillDown.push({
          id: listing.id,
          title: item.title,
          platform: listing.platform,
          ruleName: matchingRule.name,
          outcome: 'skipped',
          reason: 'No price change needed',
          before: listing.listed_price,
          currency: out.listingCurrency,
        });
      }
    }
    return {wouldUpdate, skippedLocked, skippedMissing, skippedNonEn, samples, drillDown};
  }, [
    workspace.repricingRules,
    workspace.marketplaceListings,
    workspace.inventoryItems,
    workspace.platformFeeConfigs,
    currencyCtx,
    skipNonEnglish,
  ]);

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

  const rulePreview = useMemo(() => {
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
      adjustment_value: Number.parseFloat(adjustmentValue) || 0,
      fee_percent_override: feePctOverride ? Number.parseFloat(feePctOverride) : null,
      fixed_fee_override: fixedFeeOverride ? Number.parseFloat(fixedFeeOverride) : null,
      min_margin_percent: Number.parseFloat(minMarginPercent) || 0,
      floor_price:
        floorPrice.trim() === '' ? 0 : Number.parseFloat(floorPrice) || 0,
      ceiling_price:
        ceilingPrice.trim() === '' ? null : Number.parseFloat(ceilingPrice) || null,
      rounding_mode: roundingMode,
      priority: 100,
      auto_apply: autoApply,
      is_active: true,
      created_at: '',
      updated_at: '',
    };
    const brackets = buildPreviewBrackets([
      {id: 'min-market', label: 'Min market', value: Number.parseFloat(minMarketPrice) || null},
      {id: 'floor', label: 'Min floor', value: Number.parseFloat(floorPrice) || null},
      {id: 'ceiling', label: 'Ceiling', value: Number.parseFloat(ceilingPrice) || null},
    ]);
    return buildPriceRulePreview({
      evaluate: createRepricingRuleEvaluator({
        rule: draftRule,
        platform: targetPlatform ?? 'ebay',
        feeConfigs: workspace.platformFeeConfigs,
        currencyContext: currencyCtx,
        currency: currencyCtx.baseCurrency,
      }),
      currency: currencyCtx.baseCurrency,
      brackets,
    });
  }, [
    workspace.organization.id,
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
    ceilingPrice,
    roundingMode,
    autoApply,
    currencyCtx,
  ]);

  const openEditRepricingRule = (rule: RepricingRule) => {
    setEditingRule(rule);
    setCreateRuleKind('channel_markup');
    setName(rule.name);
    const targets = getRulePlatforms(rule);
    setPlatform(targets.length === 1 ? targets[0] : rule.platform ?? 'all');
    setCategory(rule.category ?? 'all');
    setConditionFilter(rule.condition_filter ?? 'all');
    setLanguageFilter(rule.language_filter ? normalizeLanguage(rule.language_filter) : 'ALL');
    setMinMarketPrice(rule.min_market_price != null ? String(rule.min_market_price) : '');
    setSkipNonEnglish(rule.skip_non_english ?? false);
    setStrategy(rule.strategy);
    setAdjustmentValue(String(rule.adjustment_value ?? 0));
    setFeePctOverride(rule.fee_percent_override != null ? String(rule.fee_percent_override) : '');
    setFixedFeeOverride(rule.fixed_fee_override != null ? String(rule.fixed_fee_override) : '');
    setMinMarginPercent(String(rule.min_margin_percent ?? 15));
    setFloorPrice(String(rule.floor_price ?? 0.99));
    setCeilingPrice(rule.ceiling_price != null ? String(rule.ceiling_price) : '');
    setRoundingMode(rule.rounding_mode ?? 'charm');
    setAutoApply(rule.auto_apply ?? false);
    setRuleNameError(null);
    setCreateModalOpen(true);
  };

  const handleCreateRule = async (e: FormEvent) => {
    e.preventDefault();
    const ruleName = name.trim();
    if (!ruleName) {
      setRuleNameError('Please enter a Rule Name before saving.');
      return;
    }
    if (rulePreview.hasZeroOrNegative) {
      showToast(
        rulePreview.warningMessage ??
          'This rule calculates to $0.00 for at least one sample. Adjust it before saving.',
        'error',
      );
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
        id: editingRule ? editingRule.id : crypto.randomUUID(),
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
        priority: editingRule ? editingRule.priority : (workspace.repricingRules.length + 1) * 10,
        auto_apply: autoApply,
        is_active: editingRule ? editingRule.is_active : true,
        created_at: editingRule ? editingRule.created_at : now,
        updated_at: now,
      });
      setEditingRule(null);
      setName('');
      setCreateModalOpen(false);
      showToast(`Saved price rule "${ruleName}".`, 'success');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to save price rule. Please try again.';
      showToast(message, 'error');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleDryRunPreview = async () => {
    const next = !dryRunPreview;
    setDryRunPreview(next);
    if (next && onEvaluatePriceRules) {
      try {
        const res = await onEvaluatePriceRules(true);
        setAutoDryRunResult(res);
      } catch {
        // Keep channel simulator preview open even if auto-eval fails
      }
    } else if (!next) {
      setAutoDryRunResult(null);
    }
  };

  const handleRunEvaluation = async () => {
    setRunningEval(true);
    setEvalSummary(null);
    try {
      const summary = await onRunRepricing();
      let autoMsg = '';
      if (onEvaluatePriceRules) {
        const autoRes = await onEvaluatePriceRules(false);
        autoMsg = ` · Auto-repricing: ${autoRes.queuedCount} queued, ${autoRes.autoAppliedCount} applied`;
      }
      const msg = `Updated ${summary.generated} listing(s) · Skipped ${summary.skippedManual} price-locked · ${summary.skippedNullMarket} missing market price${autoMsg}`;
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

  type UnifiedRuleRow =
    | {kind: 'channel_markup'; id: string; priority: number; createdAt: string; rule: RepricingRule}
    | {kind: 'auto_repricing'; id: string; priority: number; createdAt: string; rule: PriceRule};

  const unifiedRules = useMemo<UnifiedRuleRow[]>(() => {
    const rows: UnifiedRuleRow[] = [];

    if (ruleTypeFilter === 'all' || ruleTypeFilter === 'channel_markup') {
      for (const r of filteredRules) {
        rows.push({
          kind: 'channel_markup',
          id: `cm:${r.id}`,
          priority: r.priority ?? 100,
          createdAt: r.created_at,
          rule: r,
        });
      }
    }

    if (
      (ruleTypeFilter === 'all' || ruleTypeFilter === 'auto_repricing') &&
      channelFilter === 'all'
    ) {
      for (const r of workspace.priceRules ?? []) {
        rows.push({
          kind: 'auto_repricing',
          id: `ar:${r.id}`,
          priority: r.priority ?? 100,
          createdAt: r.created_at,
          rule: r,
        });
      }
    }

    rows.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
    return rows;
  }, [filteredRules, workspace.priceRules, ruleTypeFilter, channelFilter]);

  const totalRulesCount = workspace.repricingRules.length + (workspace.priceRules?.length ?? 0);

  const toggleRuleActive = (row: UnifiedRuleRow) => {
    if (row.kind === 'channel_markup') {
      const r = row.rule;
      void onSaveRepricingRule({
        ...r,
        is_active: !r.is_active,
        updated_at: new Date().toISOString(),
      })
        .then(() => {
          showToast(`${r.name} ${r.is_active ? 'paused' : 'activated'}.`, 'success');
        })
        .catch((err) => {
          showToast(
            `Could not ${r.is_active ? 'pause' : 'activate'} ${r.name}`,
            'error',
            err instanceof Error ? err.message : 'Please try again.',
          );
        });
    } else if (onSavePriceRule) {
      const r = row.rule;
      void onSavePriceRule({
        ...r,
        is_active: !r.is_active,
        updated_at: new Date().toISOString(),
      })
        .then(() => {
          showToast(`${r.name} ${r.is_active ? 'paused' : 'activated'}.`, 'success');
        })
        .catch((err) => {
          showToast(
            `Could not ${r.is_active ? 'pause' : 'activate'} ${r.name}`,
            'error',
            err instanceof Error ? err.message : 'Please try again.',
          );
        });
    }
  };

  const deleteRuleNow = (row: UnifiedRuleRow) => {
    const delPromise =
      row.kind === 'channel_markup'
        ? onDeleteRepricingRule(row.rule.id)
        : onDeletePriceRule?.(row.rule.id);
    setConfirmDeleteRuleId(null);
    if (delPromise) {
      void delPromise
        .then(() => {
          showToast(`Deleted price rule "${row.rule.name}".`, 'info');
        })
        .catch((err) => {
          showToast(
            err instanceof Error ? err.message : 'Failed to delete price rule.',
            'error',
          );
        });
    }
  };

  const swapRulePriority = (row: UnifiedRuleRow, offset: -1 | 1) => {
    const idx = unifiedRules.findIndex((u) => u.id === row.id);
    if (idx < 0) return;
    const neighbor = unifiedRules[idx + offset];
    if (!neighbor) return;
    const now = new Date().toISOString();
    const currentPrio = (idx + 1) * 10;
    const neighborPrio = (idx + offset + 1) * 10;
    const saveRow = (target: UnifiedRuleRow, nextPrio: number): Promise<void> | null => {
      if (target.kind === 'channel_markup') {
        return onSaveRepricingRule({
          ...target.rule,
          priority: nextPrio,
          updated_at: now,
        });
      }
      if (onSavePriceRule) {
        return onSavePriceRule({
          ...target.rule,
          priority: nextPrio,
          updated_at: now,
        });
      }
      return null;
    };
    const saves = [saveRow(row, neighborPrio), saveRow(neighbor, currentPrio)].filter(
      (item): item is Promise<void> => Boolean(item),
    );
    if (saves.length === 0) return;
    void Promise.all(saves)
      .then(() => showToast('Rule priority updated.', 'success'))
      .catch((err) => {
        showToast(
          'Could not update rule priority',
          'error',
          err instanceof Error ? err.message : 'Please try again.',
        );
      });
  };

  const handleApproveProposal = (proposalId: string) => {
    void onApproveProposal(proposalId)
      .then(() => showToast('Price suggestion approved and applied.', 'success'))
      .catch((err) => {
        showToast(
          'Could not approve price suggestion',
          'error',
          err instanceof Error ? err.message : 'Please try again.',
        );
      });
  };

  const handleRejectProposal = (proposalId: string) => {
    void onRejectProposal(proposalId)
      .then(() => showToast('Price suggestion dismissed.', 'info'))
      .catch((err) => {
        showToast(
          'Could not dismiss price suggestion',
          'error',
          err instanceof Error ? err.message : 'Please try again.',
        );
      });
  };

  const getRuleScopeLabel = (row: UnifiedRuleRow) => {
    if (row.kind === 'channel_markup') {
      return row.rule.category || 'All Games';
    }
    return row.rule.scope?.games?.length ? row.rule.scope.games.join(', ') : 'All Games';
  };

  const getRuleFormulaLabel = (row: UnifiedRuleRow) => {
    if (row.kind === 'channel_markup') {
      return formatRuleActionParts(row.rule, currencyCtx.baseCurrency).actionLabel;
    }
    const r = row.rule;
    if (r.trigger_type === 'aging_unsold') {
      const tiers = (r.trigger_config as AgingUnsoldTriggerConfig).tiers ?? [];
      return (
        tiers
          .map(
            (t) =>
              `${t.days}d → ${t.value >= 0 ? '+' : ''}${t.value}${t.adjustment_type === 'flat_vs_market' ? '$' : '%'}`,
          )
          .join(' · ') || 'Aging tiers'
      );
    }
    if (r.trigger_type === 'market_delta_pct') {
      const cfg = r.trigger_config as MarketDeltaTriggerConfig;
      return `Market ${cfg.direction} ≥ ${cfg.threshold_pct}% → ${cfg.action === 'match_market' ? 'Match Market' : `Market ${cfg.value ?? 0}%`}`;
    }
    const cfg = r.trigger_config as MarketDriftTriggerConfig;
    return `Drift ≥ ${cfg.threshold_pct}% → Match Market`;
  };

  const renderMobileRuleCard = (row: UnifiedRuleRow) => {
    const idx = unifiedRules.findIndex((u) => u.id === row.id);
    const rank = idx >= 0 ? idx + 1 : 1;
    const r = row.rule;
    const isConfirmingDelete = confirmDeleteRuleId === r.id;
    const targets = row.kind === 'channel_markup' ? getRulePlatforms(row.rule) : [];
    const firstPlat = targets.find((p) => p !== 'manual') as MarketplacePlatform | undefined;

    const pills: string[] = [getRuleFormulaLabel(row)];
    if (row.kind === 'channel_markup') {
      const cm = row.rule;
      const {roundLabel} = formatRuleActionParts(cm, currencyCtx.baseCurrency);
      pills.push(roundLabel);
      pills.push(
        cm.floor_price
          ? `Min ${formatMoneyOrDash(cm.floor_price, currencyCtx.baseCurrency)}`
          : 'No floor',
      );
    } else {
      const g = row.rule.guardrails ?? {};
      pills.push(
        `Min ${formatMoneyOrDash(g.min_price_floor ?? 0.25, currencyCtx.baseCurrency)}`,
      );
    }
    pills.push(getRuleScopeLabel(row));

    return (
      <div className="space-y-1.5 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {firstPlat ? (
              <MarketplaceChannelBadge platform={firstPlat} />
            ) : (
              <span className="inline-flex min-h-[26px] items-center whitespace-nowrap rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                All Channels
              </span>
            )}
            <span className="min-w-0 truncate text-sm font-semibold text-slate-900">
              {r.name}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                r.is_active
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              {r.is_active ? 'Active' : 'Paused'}
            </span>
            <button
              type="button"
              onClick={() => toggleRuleActive(row)}
              aria-label={`${r.is_active ? 'Pause' : 'Enable'} ${r.name}`}
              className="inline-flex min-h-[44px] sm:min-h-[36px] shrink-0 items-center whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              {r.is_active ? 'Pause' : 'Enable'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {pills.map((label, pillIdx) => (
            <span
              key={`${row.id}-pill-${pillIdx}`}
              className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                pillIdx === 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-slate-50 text-slate-600'
              }`}
            >
              {label}
            </span>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="inline-flex items-center gap-1 tabular-nums text-xs text-slate-600">
            <button
              type="button"
              disabled={idx <= 0}
              onClick={() => swapRulePriority(row, -1)}
              title="Move higher priority"
              aria-label={`Increase priority for ${r.name}`}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[28px] text-center font-semibold text-slate-700">
              #{rank}
            </span>
            <button
              type="button"
              disabled={idx < 0 || idx >= unifiedRules.length - 1}
              onClick={() => swapRulePriority(row, 1)}
              title="Move lower priority"
              aria-label={`Decrease priority for ${r.name}`}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {isConfirmingDelete ? (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteRuleId(null)}
                  className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => deleteRuleNow(row)}
                  className="inline-flex min-h-[40px] items-center rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  Delete
                </button>
              </>
            ) : (
              <>
                {row.kind === 'channel_markup' && (
                  <button
                    type="button"
                    onClick={() => openEditRepricingRule(row.rule)}
                    aria-label={`Edit ${r.name}`}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Edit</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmDeleteRuleId(r.id)}
                  aria-label={`Delete rule ${r.name}`}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  const ruleColumns: DataTableColumn<UnifiedRuleRow>[] = [
    {
      id: 'type',
      header: 'Type',
      accessor: (row) =>
        row.kind === 'channel_markup'
          ? 'Channel Markup'
          : row.rule.trigger_type === 'aging_unsold'
            ? 'Aging Markdown'
            : 'Market Change',
      sortable: true,
      render: (row) => {
        if (row.kind === 'channel_markup') {
          return (
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 whitespace-nowrap">
              Channel Markup
            </span>
          );
        }
        const isAging = row.rule.trigger_type === 'aging_unsold';
        return (
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
              isAging
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}
          >
            {isAging ? 'Aging Markdown' : 'Market Change'}
          </span>
        );
      },
    },
    {
      id: 'name',
      header: 'Rule & Scope',
      accessor: (row) => row.rule.name,
      sortable: true,
      render: (row) => {
        if (row.kind === 'channel_markup') {
          const r = row.rule;
          const targets = getRulePlatforms(r);
          const firstPlat = targets.find((p) => p !== 'manual') as MarketplacePlatform | undefined;
          return (
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                {firstPlat && <MarketplaceChannelBadge platform={firstPlat} />}
                <span className="font-semibold text-slate-900">{r.name}</span>
              </div>
              <div className="text-[11px] text-slate-500">
                {r.category || 'All Games'}
                {r.condition_filter ? ` · ${r.condition_filter}` : ''} ·{' '}
                {r.auto_apply ? 'Auto-Apply' : 'Manual Approval'}
              </div>
            </div>
          );
        }
        const r = row.rule;
        const gamesLabel = r.scope?.games?.length ? r.scope.games.join(', ') : 'All Games';
        return (
          <div className="space-y-0.5">
            <div className="font-semibold text-slate-900">{r.name}</div>
            <div className="text-[11px] text-slate-500">
              {gamesLabel}
              {r.scope?.conditions?.length ? ` · ${r.scope.conditions.join(', ')}` : ''} ·{' '}
              {r.approval_mode === 'auto' ? 'Auto-Apply' : 'Queue for Approval'}
            </div>
          </div>
        );
      },
    },
    {
      id: 'formula',
      header: 'Formula / Trigger',
      accessor: (row) =>
        row.kind === 'channel_markup'
          ? `${formatRepricingStrategyLabel(row.rule.strategy)} ${row.rule.adjustment_value}`
          : row.rule.trigger_type,
      sortable: true,
      render: (row) => {
        if (row.kind === 'channel_markup') {
          const {actionLabel, roundLabel} = formatRuleActionParts(
            row.rule,
            currencyCtx.baseCurrency,
          );
          return (
            <div className="space-y-0.5">
              <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                {actionLabel}
              </span>
              <div className="text-[11px] text-slate-500 whitespace-nowrap">{roundLabel}</div>
            </div>
          );
        }
        const r = row.rule;
        if (r.trigger_type === 'aging_unsold') {
          const tiers = (r.trigger_config as AgingUnsoldTriggerConfig).tiers ?? [];
          return (
            <span className="text-xs text-slate-700 tabular-nums">
              {tiers
                .map(
                  (t) =>
                    `${t.days}d → ${t.value >= 0 ? '+' : ''}${t.value}${t.adjustment_type === 'flat_vs_market' ? '$' : '%'}`,
                )
                .join(' · ') || 'Aging tiers'}
            </span>
          );
        }
        if (r.trigger_type === 'market_delta_pct') {
          const cfg = r.trigger_config as MarketDeltaTriggerConfig;
          return (
            <span className="text-xs text-slate-700 tabular-nums">
              Market {cfg.direction} ≥ {cfg.threshold_pct}% →{' '}
              {cfg.action === 'match_market' ? 'Match Market' : `Market ${cfg.value ?? 0}%`}
            </span>
          );
        }
        const cfg = r.trigger_config as MarketDriftTriggerConfig;
        return (
          <span className="text-xs text-slate-700 tabular-nums">
            Drift ≥ {cfg.threshold_pct}% → Match Market
          </span>
        );
      },
    },
    {
      id: 'guardrails',
      header: 'Floor / Guardrails',
      accessor: (row) =>
        row.kind === 'channel_markup'
          ? row.rule.floor_price
          : (row.rule.guardrails?.min_price_floor ?? 0),
      sortable: true,
      align: 'right',
      render: (row) => {
        if (row.kind === 'channel_markup') {
          const r = row.rule;
          return (
            <span className="tabular-nums text-xs text-slate-700 whitespace-nowrap">
              {formatMoneyOrDash(r.floor_price, currencyCtx.baseCurrency)}
              {r.ceiling_price
                ? ` – ${formatMoneyOrDash(r.ceiling_price, currencyCtx.baseCurrency)}`
                : ' min'}
            </span>
          );
        }
        const g = row.rule.guardrails ?? {};
        return (
          <span className="tabular-nums text-xs text-slate-700 whitespace-nowrap">
            Floor {formatMoneyOrDash(g.min_price_floor ?? 0.25, currencyCtx.baseCurrency)} · Max drop{' '}
            {g.max_single_drop_pct ?? 25}%
          </span>
        );
      },
    },
    {
      id: 'priority',
      header: 'Priority',
      accessor: (row) => row.priority,
      sortable: true,
      align: 'center',
      render: (row) => {
        const idx = unifiedRules.findIndex((u) => u.id === row.id);
        const rank = idx >= 0 ? idx + 1 : 1;
        return (
          <div className="inline-flex items-center gap-1 tabular-nums text-xs text-slate-600">
            <button
              type="button"
              disabled={idx <= 0}
              onClick={() => swapRulePriority(row, -1)}
              title="Move higher priority"
              aria-label={`Increase priority for ${row.rule.name}`}
              className="rounded-md border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <span className="w-7 text-center font-semibold text-slate-700">#{rank}</span>
            <button
              type="button"
              disabled={idx < 0 || idx >= unifiedRules.length - 1}
              onClick={() => swapRulePriority(row, 1)}
              title="Move lower priority"
              aria-label={`Decrease priority for ${row.rule.name}`}
              className="rounded-md border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 disabled:opacity-30"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
          </div>
        );
      },
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (row) => (row.rule.is_active ? 'Active' : 'Paused'),
      sortable: true,
      align: 'right',
      render: (row) => (
        <div className="inline-flex items-center justify-end gap-2">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${
              row.rule.is_active
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-50 text-slate-500'
            }`}
          >
            {row.rule.is_active ? 'Active' : 'Paused'}
          </span>
          <button
            type="button"
            onClick={() => toggleRuleActive(row)}
            aria-label={`${row.rule.is_active ? 'Pause' : 'Enable'} ${row.rule.name}`}
            className="inline-flex min-h-[44px] sm:min-h-[32px] items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 whitespace-nowrap"
          >
            {row.rule.is_active ? 'Pause' : 'Enable'}
          </button>
          {row.kind === 'channel_markup' && (
            <button
              type="button"
              onClick={() => openEditRepricingRule(row.rule)}
              title={`Edit ${row.rule.name}`}
              aria-label={`Edit ${row.rule.name}`}
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          {confirmDeleteRuleId === row.rule.id ? (
            <div className="inline-flex items-center gap-1 border-l border-slate-200 pl-1.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteRuleId(null)}
                className="rounded-md px-1.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => deleteRuleNow(row)}
                className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
              >
                Delete
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteRuleId(row.rule.id)}
              className="ml-1 rounded-md border-l border-slate-200 p-1.5 pl-2 text-slate-500 hover:bg-red-50 hover:text-red-600"
              aria-label={`Delete rule ${row.rule.name}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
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
              <span className="tabular-nums text-xs text-slate-500">({propCurrency})</span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {prop.reason}
              {market?.showUsdSubLabel && market.usdFormatted && (
                <span className="ml-2 tabular-nums text-slate-500">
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
          <span className="tabular-nums text-xs text-slate-500 line-through whitespace-nowrap">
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
            onClick={() => handleApproveProposal(prop.id)}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Approve</span>
          </button>
          <button
            type="button"
            onClick={() => handleRejectProposal(prop.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" />
            <span>Dismiss</span>
          </button>
        </div>
      ),
    },
  ];

  const renderMobileProposalCard = (prop: RepricingProposal) => {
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
      <div className="space-y-1.5 p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-900">
              {inv?.title ?? 'Listing'}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <MarketplaceChannelBadge platform={prop.platform} />
              <span className="text-[11px] tabular-nums text-slate-500">
                {propCurrency}
              </span>
              {guard && (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  {guard.variancePct}% {guard.direction} copies
                </span>
              )}
            </div>
          </div>
          <div className="shrink-0 text-right tabular-nums">
            <div className="text-sm font-semibold text-slate-900">
              {formatMoneyOrDash(prop.proposed_price, propCurrency)}
            </div>
            <div className="text-xs font-medium text-emerald-700">
              Payout {formatMoneyOrDash(prop.estimated_earnings, propCurrency)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
          <span>
            Was{' '}
            <span className="tabular-nums line-through">
              {formatMoneyOrDash(prop.current_price, propCurrency)}
            </span>
          </span>
          {market?.formatted && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Market {market.formatted}</span>
            </>
          )}
        </div>

        <div className="line-clamp-2 text-[11px] text-slate-500">{prop.reason}</div>

        <div className="flex items-center justify-end gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => handleApproveProposal(prop.id)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Approve</span>
          </button>
          <button
            type="button"
            onClick={() => handleRejectProposal(prop.id)}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" />
            <span>Dismiss</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Unified Price Rules Header */}
      <section className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Price Rules ({totalRulesCount})
              </h2>
              <span className="relative inline-flex items-center group/prec">
                <button
                  type="button"
                  aria-label="Precedence: 1. Price Locked, 2. Channel Rule, 3. Priority number"
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-slate-300 bg-white text-[9px] font-bold text-slate-500">
                    ?
                  </span>
                  <span>Precedence</span>
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none hidden group-hover/prec:block group-focus-within/prec:block absolute left-0 top-full z-30 mt-1.5 w-64 rounded-lg bg-slate-900 px-3 py-2 text-[11px] font-normal text-white shadow-lg leading-snug"
                >
                  Precedence: <strong>1. Price Locked</strong> → <strong>2. Channel Rule</strong> →{' '}
                  <strong>3. Priority #</strong> (lowest number wins).
                </span>
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Manage channel markups, aging markdowns, and market-change guardrails.{' '}
              {onOpenMarketplaces && (
                <button
                  type="button"
                  onClick={onOpenMarketplaces}
                  className="font-semibold text-emerald-700 hover:underline"
                >
                  Edit channel fees in Marketplaces →
                </button>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={totalRulesCount === 0}
              title={totalRulesCount === 0 ? 'Create a rule first' : 'Preview Changes'}
              onClick={() => void handleToggleDryRunPreview()}
              className={`hidden sm:inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed motion-safe:transition-colors ${
                dryRunPreview
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              disabled={runningEval || totalRulesCount === 0}
              title={totalRulesCount === 0 ? 'Create a rule first' : undefined}
              onClick={() => void handleRunEvaluation()}
              className="hidden sm:inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 text-emerald-600" />
              <span>{runningEval ? 'Running...' : 'Run Rules'}</span>
            </button>
            <div ref={headerMoreRef} className="relative sm:hidden">
              <button
                type="button"
                aria-label="More price rule actions"
                aria-expanded={headerMoreOpen}
                onClick={() => setHeaderMoreOpen((prev) => !prev)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              {headerMoreOpen && (
                <div className="absolute right-0 top-full z-30 mt-1.5 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                  <button
                    type="button"
                    disabled={totalRulesCount === 0}
                    onClick={() => {
                      setHeaderMoreOpen(false);
                      void handleToggleDryRunPreview();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                  >
                    <Eye className="h-3.5 w-3.5 text-slate-500" />
                    Preview Changes
                  </button>
                  <button
                    type="button"
                    disabled={runningEval || totalRulesCount === 0}
                    onClick={() => {
                      setHeaderMoreOpen(false);
                      void handleRunEvaluation();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                  >
                    <Play className="h-3.5 w-3.5 text-emerald-600" />
                    {runningEval ? 'Running...' : 'Run Rules'}
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingRule(null);
                setName('');
                setCreateRuleKind('channel_markup');
                setCreateModalOpen(true);
              }}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap motion-safe:transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Rule</span>
            </button>
          </div>
        </div>

        {dryRunPreview && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-slate-900">Impact Preview</div>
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
                  inputMode="decimal"
                  step="1"
                  min={1}
                  value={sampleMarketInput}
                  onChange={(e) => setSampleMarketInput(e.target.value)}
                  className="w-24 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-right tabular-nums text-xs font-semibold text-slate-900"
                />
              </label>
            </div>

            {/* Side-by-Side Channel Comparison */}
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div
                data-testid="channel-preview-mobile"
                className="md:hidden divide-y divide-slate-100"
              >
                {channelComparisonPreview.map((row) => (
                  <div key={row.platform} className="space-y-1.5 px-4 py-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <MarketplaceChannelBadge platform={row.platform} />
                      <span className="tabular-nums font-bold text-slate-900">
                        {formatMoneyOrDash(row.listPrice, row.currency)}
                      </span>
                    </div>
                    <div className="text-slate-600">
                      Winning rule: <span className="font-medium text-slate-800">{row.ruleName}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 tabular-nums text-slate-500">
                      <span>Fees {formatMoneyOrDash(row.fees, row.currency)}</span>
                      <span>
                        Payout{' '}
                        <span className="font-semibold text-emerald-700">
                          {formatMoneyOrDash(row.payout, row.currency)}
                        </span>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Channel</th>
                      <th className="px-4 py-2.5 font-semibold">Winning Rule</th>
                      <th className="px-4 py-2.5 text-right font-semibold">List Price</th>
                      <th className="px-4 py-2.5 text-right font-semibold">
                        Est. Fees
                        {onOpenMarketplaces && (
                          <button
                            type="button"
                            onClick={onOpenMarketplaces}
                            className="ml-1.5 font-medium text-emerald-700 hover:underline"
                          >
                            (Edit)
                          </button>
                        )}
                      </th>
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
            </div>

            {impactPreview.samples.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                {impactPreview.samples.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                  >
                    <span className="font-semibold text-slate-900">
                      {s.title} <span className="text-slate-500">({PLATFORM_NAMES[s.platform]})</span>
                      <span className="ml-1 font-normal text-slate-500">· {s.ruleName}</span>
                    </span>
                    <span className="tabular-nums flex items-center gap-2">
                      <span className="text-slate-500 line-through">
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

            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <button
                type="button"
                onClick={() => setImpactDrillDownOpen((prev) => !prev)}
                aria-expanded={impactDrillDownOpen}
                className="inline-flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-1 text-left text-xs font-semibold text-slate-800 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px]"
              >
                <span>
                  {impactDrillDownOpen ? 'Hide' : 'Show'} impact drill-down ({impactPreview.drillDown.length} card{impactPreview.drillDown.length === 1 ? '' : 's'})
                </span>
                <span className="text-slate-500">{impactDrillDownOpen ? '−' : '+'}</span>
              </button>
              {impactDrillDownOpen && (
                <div className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
                  {impactPreview.drillDown.length === 0 ? (
                    <p className="py-3 text-xs text-slate-500">No affected or skipped cards for the current rules.</p>
                  ) : (
                    impactPreview.drillDown.map((entry) => (
                      <div
                        key={`${entry.id}:${entry.platform}`}
                        className="flex flex-col gap-1 py-2.5 text-xs sm:flex-row sm:items-start sm:justify-between sm:gap-3"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {entry.title}{' '}
                            <span className="font-normal text-slate-500">
                              ({PLATFORM_NAMES[entry.platform]})
                            </span>
                          </div>
                          <div className="mt-0.5 text-slate-600">
                            Winning rule: <span className="font-medium">{entry.ruleName}</span>
                          </div>
                          <div
                            className={`mt-0.5 ${
                              entry.outcome === 'update' ? 'text-emerald-700' : 'text-amber-800'
                            }`}
                          >
                            {entry.outcome === 'update' ? 'Affected' : 'Skipped'}: {entry.reason}
                          </div>
                        </div>
                        {entry.outcome === 'update' && entry.after !== undefined && (
                          <div className="shrink-0 tabular-nums text-slate-700">
                            <span className="line-through text-slate-500">
                              {formatMoneyOrDash(entry.before, entry.currency)}
                            </span>{' '}
                            →{' '}
                            <span className="font-bold text-emerald-700">
                              {formatMoneyOrDash(entry.after, entry.currency)}
                            </span>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Type Filter + Channel Dropdown */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Type
              </span>
              <div
                role="tablist"
                aria-label="Rule type filter"
                className="inline-flex items-center rounded-full bg-slate-100 p-0.5"
              >
                {(
                  [
                    {id: 'all', label: 'All'},
                    {id: 'channel_markup', label: 'Channel Markup'},
                    {id: 'auto_repricing', label: 'Auto-Repricing'},
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={ruleTypeFilter === tab.id}
                    onClick={() => setRuleTypeFilter(tab.id)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                      ruleTypeFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <span className="hidden sm:block h-5 w-px bg-slate-200" aria-hidden="true" />

            <label className="flex w-full items-center justify-between gap-2 text-xs sm:inline-flex sm:w-auto sm:justify-start">
              <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Channel
              </span>
              <select
                value={channelFilter}
                onChange={(e) =>
                  setChannelFilter(e.target.value as 'all' | MarketplacePlatform | 'manual')
                }
                aria-label="Filter rules by channel"
                className="min-h-[40px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 focus:border-emerald-600 focus:outline-none sm:min-h-0 sm:flex-initial"
              >
                <option value="all">All Channels</option>
                <option value="ebay">eBay</option>
                <option value="shopify">Shopify</option>
                <option value="square">Square</option>
                <option value="wix">Wix</option>
                <option value="mana_pool">Mana Pool</option>
                <option value="woocommerce">WooCommerce</option>
                <option value="tcgplayer">TCGplayer</option>
                <option value="cardmarket">Cardmarket</option>
                <option value="manual">In-Store</option>
              </select>
            </label>
          </div>
        </div>

        {autoDryRunResult && dryRunPreview && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-4 py-3 text-xs space-y-1.5">
            <div className="font-semibold text-indigo-950">
              Auto-Repricing Preview: {autoDryRunResult.candidates.length} proposed{' '}
              {autoDryRunResult.candidates.length === 1 ? 'change' : 'changes'} ({autoDryRunResult.queuedCount}{' '}
              queued · {autoDryRunResult.autoAppliedCount} auto)
            </div>
            {autoDryRunResult.candidates.slice(0, 5).map((c) => {
              const inv = workspace.inventoryItems.find((i) => i.id === c.inventoryItemId);
              return (
                <div
                  key={c.inventoryItemId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 px-3 py-1.5 border border-indigo-100"
                >
                  <span className="font-medium text-slate-900">
                    {inv?.title ?? c.inventoryItemId} ·{' '}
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

        {evalSummary && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-3 text-xs text-emerald-900">
            {evalSummary}
          </div>
        )}

        {unifiedRules.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-10 text-center space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">No price rules yet</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Create a rule from scratch or start with a template below to automate markups, aging markdowns, or market-drop protection.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreateRuleKind('channel_markup');
                  setCreateModalOpen(true);
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create Rule</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setName('Channel Markup +15%');
                  setStrategy('pct_above');
                  setAdjustmentValue('15');
                  setCreateRuleKind('channel_markup');
                  setCreateModalOpen(true);
                }}
                className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Channel Markup
              </button>
              {onSavePriceRule && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setAutoFormPreset('aging');
                      setCreateRuleKind('auto_repricing');
                      setCreateModalOpen(true);
                    }}
                    className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    30/60d Aging Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAutoFormPreset('market_drop');
                      setCreateRuleKind('auto_repricing');
                      setCreateModalOpen(true);
                    }}
                    className="inline-flex min-h-[38px] items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Market Drop Match
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <DataTable
            rows={unifiedRules}
            rowKey={(r) => r.id}
            columns={ruleColumns}
            renderMobileCard={(row) => renderMobileRuleCard(row)}
            showControlsBar={unifiedRules.length > 25}
            hidePagination={unifiedRules.length <= 25}
            searchPlaceholder="Search rules by name, type, channel, or game..."
            searchAccessor={(row) =>
              row.kind === 'channel_markup'
                ? `${row.rule.name} Channel Markup ${row.rule.platform ? PLATFORM_NAMES[row.rule.platform] : 'All Channels'} ${row.rule.category ?? 'All Games'}`
                : `${row.rule.name} Auto-Repricing ${row.rule.trigger_type} ${(row.rule.scope?.games ?? []).join(' ')}`
            }
            emptyTitle="No price rules yet"
            emptyDescription="Click New Rule above to create a channel markup or automatic repricing rule."
          />
        )}

        {createModalOpen &&
          createPortal(
            <div
              ref={createDialogRef}
              tabIndex={-1}
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4 outline-none"
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-price-rule-title"
              onClick={requestRuleModalClose}
            >
              <div
                className="animate-modal-in flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="shrink-0 border-b border-slate-200 bg-white px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 id="create-price-rule-title" className="text-base font-semibold text-slate-900">
                        {editingRule ? 'Edit Price Rule' : 'New Price Rule'}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Choose between a channel listing markup rule or an automatic repricing rule.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={requestRuleModalClose}
                      aria-label="Close modal"
                      className="-mr-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px] sm:min-w-[36px]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div
                    role="tablist"
                    aria-label="New rule category"
                    className="mt-3 inline-flex rounded-xl bg-slate-100 p-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={createRuleKind === 'channel_markup'}
                      onClick={() => setCreateRuleKind('channel_markup')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                        createRuleKind === 'channel_markup'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Channel Markup
                    </button>
                    {onSavePriceRule && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={createRuleKind === 'auto_repricing'}
                        onClick={() => setCreateRuleKind('auto_repricing')}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                          createRuleKind === 'auto_repricing'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Auto-Repricing
                      </button>
                    )}
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
                {createRuleKind === 'auto_repricing' && onSavePriceRule ? (
                  <AutoRepricingRuleForm
                    key={autoFormPreset}
                    workspace={workspace}
                    categories={categories}
                    initialPreset={autoFormPreset}
                    onSavePriceRule={onSavePriceRule}
                    onCancel={requestRuleModalClose}
                    onCreated={() => {
                      setAutoFormDirty(false);
                      setCreateModalOpen(false);
                    }}
                    onDirtyChange={setAutoFormDirty}
                  />
                ) : (
                  <form onSubmit={handleCreateRule} className="space-y-3.5 text-xs">

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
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
                className={`w-full rounded-lg border bg-white px-3 py-2 text-xs focus:outline-none ${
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
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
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
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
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
                inputMode="decimal"
                step="0.01"
                min={0}
                placeholder="Any (e.g. 20.00)"
                value={minMarketPrice}
                onChange={(e) => setMinMarketPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 tabular-nums text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                inputMode="decimal"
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
                inputMode="decimal"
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
                inputMode="decimal"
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
                inputMode="numeric"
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
                  inputMode="decimal"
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
                  inputMode="decimal"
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

          <PriceRulePreviewStrip preview={rulePreview} currency={currencyCtx.baseCurrency} />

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

          <div className="sticky bottom-0 z-10 -mx-6 -mb-4 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={requestRuleModalClose}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingRule || rulePreview.hasZeroOrNegative}
                title={
                  rulePreview.hasZeroOrNegative
                    ? 'Fix the $0.00 price example before saving.'
                    : undefined
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{savingRule ? 'Saving...' : 'Save Price Rule'}</span>
              </button>
            </div>
          </div>
        </form>
                )}
                </div>
              </div>
              {confirmDiscardRule && (
                <div
                  className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="discard-rule-title"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (event.target === event.currentTarget) setConfirmDiscardRule(false);
                  }}
                >
                  <div
                    className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div>
                      <h3 id="discard-rule-title" className="text-base font-semibold text-slate-900">
                        Discard unsaved rule changes?
                      </h3>
                      <p className="mt-1 text-sm leading-relaxed text-slate-600">
                        Your edits to this price rule have not been saved and will be lost.
                      </p>
                    </div>
                    <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDiscardRule(false)}
                        className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Keep editing
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDiscardRule(false);
                          setAutoFormDirty(false);
                          setCreateModalOpen(false);
                        }}
                        className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                      >
                        Discard changes
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>,
            document.body,
          )}
      </section>

      {/* Pending Price Suggestions Queue */}
      {pendingProposals.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            <span className="font-semibold text-slate-900">
              Price Suggestions Waiting for Approval (0)
            </span>
            <span className="text-slate-400">·</span>
            <span>No pending updates right now.</span>
          </div>
          {onOpenActionCenterPricing && (
            <button
              type="button"
              onClick={onOpenActionCenterPricing}
              className="font-semibold text-emerald-700 hover:underline whitespace-nowrap"
            >
              Action Center → Pending Price Changes
            </button>
          )}
        </div>
      ) : (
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
            renderMobileCard={(prop) => renderMobileProposalCard(prop)}
            searchPlaceholder="Filter suggestions by card name or channel..."
            searchAccessor={(prop) => {
              const inv = workspace.inventoryItems.find((i) => i.id === prop.inventory_item_id);
              return `${inv?.title ?? ''} ${PLATFORM_NAMES[prop.platform]} ${prop.reason}`;
            }}
            emptyTitle="No pending price suggestions"
            emptyDescription="Click Run Rules above to scan your active listings against your rules."
          />
        </section>
      )}

      {/* Price Locked Guardrail */}
      {overriddenItems.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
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
