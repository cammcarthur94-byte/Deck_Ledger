import {AlertTriangle, ArrowLeft, ChevronDown, Lock, Sparkles, X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {
  convertAmount,
  DEFAULT_FX_RATES,
  formatMoneyOrDash,
  normalizeCurrency,
  resolveItemMarketPriceUsd,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {
  evaluateRepricingRuleForItem,
  selectWinningRuleForListing,
} from '@/src/lib/repricing/engine';
import {
  inventoryItemToTemplateInput,
  renderListingTemplate,
} from '@/src/lib/templates/renderer';
import type {
  InventoryItem,
  ListingTemplate,
  MarketplaceConnectionSafe,
  MarketplacePlatform,
  PlatformFeeConfig,
  RepricingRule,
  SupportedCurrency,
} from '@/src/types/domain';

export interface MultiChannelCreatePayload {
  inventoryItemId: string;
  setPriceLocked?: boolean;
  channels: Array<{
    platform: MarketplacePlatform;
    connectionId: string | null;
    templateId: string | null;
    currency: SupportedCurrency;
    listedPrice: number;
    listedQuantity: number;
    renderedTitle: string;
    renderedDescription: string;
    renderedPayload: Record<string, unknown>;
  }>;
}

interface CreateListingModalProps {
  open: boolean;
  variant?: 'modal' | 'page';
  inventoryItems: InventoryItem[];
  connections: MarketplaceConnectionSafe[];
  templates: ListingTemplate[];
  feeConfigs: PlatformFeeConfig[];
  repricingRules?: RepricingRule[];
  currencyContext?: OrgCurrencyContext;
  initialInventoryItemId?: string;
  onClose: () => void;
  onSubmit: (payload: MultiChannelCreatePayload) => Promise<void>;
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

const PLATFORM_DOMAINS: Record<MarketplacePlatform, string> = {
  ebay: 'ebay.com',
  shopify: 'shopify.com',
  wix: 'wix.com',
  square: 'squareup.com',
  mana_pool: 'manapool.com',
  woocommerce: 'woocommerce.com',
  tcgplayer: 'tcgplayer.com',
  cardmarket: 'cardmarket.com',
};

function currencySymbolFor(curr: SupportedCurrency): string {
  if (curr === 'CAD') return 'CA$';
  if (curr === 'EUR') return '€';
  return '$';
}

const PLATFORMS: MarketplacePlatform[] = [
  'ebay',
  'shopify',
  'wix',
  'square',
  'mana_pool',
  'woocommerce',
  'tcgplayer',
  'cardmarket',
];

export function CreateListingModal({
  open,
  variant = 'modal',
  inventoryItems,
  connections,
  templates,
  feeConfigs,
  repricingRules = [],
  currencyContext,
  initialInventoryItemId,
  onClose,
  onSubmit,
}: CreateListingModalProps) {
  const ctx: OrgCurrencyContext = currencyContext ?? {
    baseCurrency: 'CAD',
    fxBufferPct: 2.0,
    fxRates: DEFAULT_FX_RATES,
  };
  const getChannelCurrency = (platform: MarketplacePlatform): SupportedCurrency => {
    const cfg = feeConfigs.find((f) => f.platform === platform);
    return normalizeCurrency(cfg?.currency, ctx.baseCurrency);
  };
  const availableItems = useMemo(
    () => inventoryItems.filter((i) => i.quantity > 0),
    [inventoryItems],
  );
  const [selectedItemId, setSelectedItemId] = useState(
    initialInventoryItemId || availableItems[0]?.id || '',
  );
  const [selectedPlatforms, setSelectedPlatforms] = useState<MarketplacePlatform[]>([]);
  const [templateByPlatform, setTemplateByPlatform] = useState<
    Record<MarketplacePlatform, string>
  >({
    ebay: '',
    shopify: '',
    wix: '',
    square: '',
    mana_pool: '',
    woocommerce: '',
    tcgplayer: '',
    cardmarket: '',
  });
  const [priceByPlatform, setPriceByPlatform] = useState<Record<MarketplacePlatform, number>>({
    ebay: 0,
    shopify: 0,
    wix: 0,
    square: 0,
    mana_pool: 0,
    woocommerce: 0,
    tcgplayer: 0,
    cardmarket: 0,
  });
  const [previewPlatform, setPreviewPlatform] = useState<MarketplacePlatform>('ebay');
  const [pricingMode, setPricingMode] = useState<'manual' | 'rule'>('manual');
  const [selectedRuleId, setSelectedRuleId] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [bulkPriceInput, setBulkPriceInput] = useState('');
  const [showDisconnected, setShowDisconnected] = useState(true);

  const selectedItem = useMemo(
    () => availableItems.find((i) => i.id === selectedItemId) ?? availableItems[0] ?? null,
    [availableItems, selectedItemId],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    const connected = connections
      .filter((c) => c.status === 'connected')
      .map((c) => c.platform);
    const initialSelected: MarketplacePlatform[] = connected.length > 0 ? connected : ['ebay'];
    setSelectedPlatforms(initialSelected);
    setPreviewPlatform(initialSelected[0]);

    const tplMap: Record<MarketplacePlatform, string> = {
      ebay: '',
      shopify: '',
      wix: '',
      square: '',
      mana_pool: '',
      woocommerce: '',
      tcgplayer: '',
      cardmarket: '',
    };
    for (const p of PLATFORMS) {
      const def =
        templates.find((t) => t.platform === p && t.is_default) ??
        templates.find((t) => t.platform === p);
      tplMap[p] = def?.id ?? '';
    }
    setTemplateByPlatform(tplMap);
  }, [open, connections, templates]);

  useEffect(() => {
    if (!selectedItem) {
      return;
    }
    const usdMarket = resolveItemMarketPriceUsd(selectedItem, ctx.fxRates);
    const computeSuggested = (platform: MarketplacePlatform): number => {
      const targetCurrency = getChannelCurrency(platform);
      if (selectedItem.list_price > 0) {
        return (
          convertAmount(selectedItem.list_price, ctx.baseCurrency, targetCurrency, ctx.fxRates, 0) ??
          selectedItem.list_price
        );
      }
      if (usdMarket !== null && usdMarket > 0) {
        return (
          convertAmount(usdMarket, 'USD', targetCurrency, ctx.fxRates, ctx.fxBufferPct) ??
          usdMarket
        );
      }
      return 0.99;
    };
    setPriceByPlatform({
      ebay: computeSuggested('ebay'),
      shopify: computeSuggested('shopify'),
      wix: computeSuggested('wix'),
      square: computeSuggested('square'),
      mana_pool: computeSuggested('mana_pool'),
      woocommerce: computeSuggested('woocommerce'),
      tcgplayer: computeSuggested('tcgplayer'),
      cardmarket: computeSuggested('cardmarket'),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItem, ctx.baseCurrency, ctx.fxBufferPct]);

  const matchingRules = useMemo(() => {
    if (!selectedItem) {
      return [];
    }
    return repricingRules.filter(
      (r) =>
        r.is_active &&
        (!r.category ||
          r.category === 'All' ||
          r.category.toLowerCase() === selectedItem.category.toLowerCase()),
    );
  }, [repricingRules, selectedItem]);

  useEffect(() => {
    if (matchingRules.length > 0 && !matchingRules.some((r) => r.id === selectedRuleId)) {
      setSelectedRuleId(matchingRules[0].id);
    }
  }, [matchingRules, selectedRuleId]);

  const previewRulePriceForPlatform = (
    rule: RepricingRule,
    platform: MarketplacePlatform,
  ): number | null => {
    if (!selectedItem) {
      return null;
    }
    const targetCurrency = getChannelCurrency(platform);
    const out = evaluateRepricingRuleForItem({
      rule,
      item: {...selectedItem, manual_price_override: false},
      listing: {
        id: 'preview',
        org_id: selectedItem.org_id,
        inventory_item_id: selectedItem.id,
        connection_id: null,
        platform,
        currency: targetCurrency,
        external_listing_id: null,
        status: 'active',
        listed_price: 0,
        listed_quantity: selectedItem.quantity,
        estimated_fees: 0,
        estimated_earnings: 0,
        template_id: null,
        rendered_title: '',
        rendered_description: '',
        rendered_payload: {},
        last_synced_at: null,
        created_at: selectedItem.created_at,
        updated_at: selectedItem.updated_at,
      },
      feeConfigs,
      currencyContext: ctx,
    });
    return out.skippedReason ? null : out.proposedPrice;
  };

  const handleApplyRule = (ruleId: string) => {
    const rule = matchingRules.find((r) => r.id === ruleId);
    if (!rule) {
      return;
    }
    setPricingMode('rule');
    setSelectedRuleId(rule.id);
    setPriceByPlatform((prev) => ({
      ebay: previewRulePriceForPlatform(rule, 'ebay') ?? prev.ebay,
      shopify: previewRulePriceForPlatform(rule, 'shopify') ?? prev.shopify,
      wix: previewRulePriceForPlatform(rule, 'wix') ?? prev.wix,
      square: previewRulePriceForPlatform(rule, 'square') ?? prev.square,
      mana_pool: previewRulePriceForPlatform(rule, 'mana_pool') ?? prev.mana_pool,
      woocommerce: previewRulePriceForPlatform(rule, 'woocommerce') ?? prev.woocommerce,
      tcgplayer: previewRulePriceForPlatform(rule, 'tcgplayer') ?? prev.tcgplayer,
      cardmarket: previewRulePriceForPlatform(rule, 'cardmarket') ?? prev.cardmarket,
    }));
  };

  const winningRuleByPlatform = useMemo(() => {
    const out: Record<MarketplacePlatform, RepricingRule | null> = {
      ebay: null,
      shopify: null,
      wix: null,
      square: null,
      mana_pool: null,
      woocommerce: null,
      tcgplayer: null,
      cardmarket: null,
    };
    if (!selectedItem) {
      return out;
    }
    const usdMarket = resolveItemMarketPriceUsd(selectedItem, ctx.fxRates);
    for (const p of PLATFORMS) {
      out[p] = selectWinningRuleForListing(repricingRules, selectedItem, p, usdMarket);
    }
    return out;
  }, [repricingRules, selectedItem, ctx.fxRates]);

  const handleApplyWinningPlatformRules = () => {
    setPricingMode('rule');
    setPriceByPlatform((prev) => ({
      ebay: winningRuleByPlatform.ebay
        ? (previewRulePriceForPlatform(winningRuleByPlatform.ebay, 'ebay') ?? prev.ebay)
        : prev.ebay,
      shopify: winningRuleByPlatform.shopify
        ? (previewRulePriceForPlatform(winningRuleByPlatform.shopify, 'shopify') ?? prev.shopify)
        : prev.shopify,
      wix: winningRuleByPlatform.wix
        ? (previewRulePriceForPlatform(winningRuleByPlatform.wix, 'wix') ?? prev.wix)
        : prev.wix,
      square: winningRuleByPlatform.square
        ? (previewRulePriceForPlatform(winningRuleByPlatform.square, 'square') ?? prev.square)
        : prev.square,
      mana_pool: winningRuleByPlatform.mana_pool
        ? (previewRulePriceForPlatform(winningRuleByPlatform.mana_pool, 'mana_pool') ?? prev.mana_pool)
        : prev.mana_pool,
      woocommerce: winningRuleByPlatform.woocommerce
        ? (previewRulePriceForPlatform(winningRuleByPlatform.woocommerce, 'woocommerce') ??
            prev.woocommerce)
        : prev.woocommerce,
      tcgplayer: winningRuleByPlatform.tcgplayer
        ? (previewRulePriceForPlatform(winningRuleByPlatform.tcgplayer, 'tcgplayer') ?? prev.tcgplayer)
        : prev.tcgplayer,
      cardmarket: winningRuleByPlatform.cardmarket
        ? (previewRulePriceForPlatform(winningRuleByPlatform.cardmarket, 'cardmarket') ??
            prev.cardmarket)
        : prev.cardmarket,
    }));
  };

  if (!open) {
    return null;
  }

  const togglePlatform = (platform: MarketplacePlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform],
    );
    setPreviewPlatform(platform);
  };

  const activeTemplate =
    templates.find((t) => t.id === templateByPlatform[previewPlatform]) ??
    templates.find((t) => t.platform === previewPlatform && t.is_default) ??
    templates.find((t) => t.platform === previewPlatform);

  const previewRendered =
    selectedItem && activeTemplate
      ? renderListingTemplate(activeTemplate, inventoryItemToTemplateInput(selectedItem))
      : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedItem || selectedPlatforms.length === 0) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const channels = selectedPlatforms.map((platform) => {
        const conn = connections.find((c) => c.platform === platform) ?? null;
        const tpl =
          templates.find((t) => t.id === templateByPlatform[platform]) ??
          templates.find((t) => t.platform === platform && t.is_default) ??
          templates.find((t) => t.platform === platform) ??
          null;
        const rendered = tpl
          ? renderListingTemplate(tpl, inventoryItemToTemplateInput(selectedItem))
          : {
              title: `${selectedItem.title} ${selectedItem.set_name}`.trim(),
              wasTruncated: false,
              description: selectedItem.notes || selectedItem.title,
              tags: [selectedItem.category],
              condition: selectedItem.condition,
              categoryConfig: {},
              shippingConfig: {},
              platformAttributes: {},
              warnings: [],
            };
        return {
          platform,
          connectionId: conn?.id ?? null,
          templateId: tpl?.id ?? null,
          currency: getChannelCurrency(platform),
          listedPrice: Math.max(0.01, priceByPlatform[platform] || selectedItem.list_price || 0.99),
          listedQuantity: selectedItem.quantity,
          renderedTitle: rendered.title,
          renderedDescription: rendered.description,
          renderedPayload: {
            tags: rendered.tags,
            condition: rendered.condition,
            categoryConfig: rendered.categoryConfig,
            shippingConfig: rendered.shippingConfig,
            platformAttributes: rendered.platformAttributes,
          },
        };
      });

      await onSubmit({
        inventoryItemId: selectedItem.id,
        setPriceLocked:
          selectedItem.list_price <= 0 ? pricingMode === 'manual' : undefined,
        channels,
      });
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Could not publish listing. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const connectedPlatforms = useMemo(
    () =>
      PLATFORMS.filter(
        (p) => connections.find((c) => c.platform === p)?.status === 'connected',
      ),
    [connections],
  );
  const disconnectedPlatforms = useMemo(
    () =>
      PLATFORMS.filter(
        (p) => connections.find((c) => c.platform === p)?.status !== 'connected',
      ),
    [connections],
  );

  const handleSelectAllConnected = () => {
    setSelectedPlatforms((prev) => {
      const next = new Set(prev);
      for (const p of connectedPlatforms) next.add(p);
      return Array.from(next);
    });
  };

  const handleClearChannels = () => {
    setSelectedPlatforms([]);
  };

  const handleApplyBulkPrice = () => {
    const parsed = Number.parseFloat(bulkPriceInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    const rounded = Math.round(parsed * 100) / 100;
    setPricingMode('manual');
    setPriceByPlatform((prev) => {
      const next = {...prev};
      const targets = selectedPlatforms.length > 0 ? selectedPlatforms : PLATFORMS;
      for (const p of targets) {
        next[p] = rounded;
      }
      return next;
    });
  };

  const renderChannelRow = (platform: MarketplacePlatform) => {
    const checked = selectedPlatforms.includes(platform);
    const conn = connections.find((c) => c.platform === platform);
    const isConnected = conn?.status === 'connected';
    const platformTpls = templates.filter((t) => t.platform === platform);
    const channelCurrency = getChannelCurrency(platform);
    const sym = currencySymbolFor(channelCurrency);
    const calc = calculatePlatformFees(
      platform,
      priceByPlatform[platform] || 0,
      feeConfigs,
    );
    const net = calc.estimatedEarnings;
    const netClass =
      net > 0
        ? 'text-emerald-700 font-medium'
        : net < 0
          ? 'text-rose-600 font-medium'
          : 'text-slate-500';

    return (
      <div
        key={platform}
        className={`flex flex-col gap-3 rounded-xl border p-3.5 md:rounded-none md:border-0 md:grid md:grid-cols-[auto_1.4fr_1.6fr_0.9fr_0.8fr] md:items-center md:gap-3 md:px-4 md:py-3 transition-colors ${
          checked
            ? 'border-emerald-200 bg-emerald-50/35'
            : 'border-slate-200 bg-white hover:bg-slate-50/60'
        }`}
      >
        <div className="flex items-center justify-between gap-2 md:contents">
          <label className="inline-flex min-h-[44px] md:min-h-0 items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={checked}
              onChange={() => togglePlatform(platform)}
              aria-label={`Select ${PLATFORM_NAMES[platform]}`}
              className="h-4 w-4 rounded border-slate-300 accent-emerald-600 focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            />
          </label>

          <div
            onClick={() => togglePlatform(platform)}
            className="flex flex-1 items-center gap-2.5 min-w-0 cursor-pointer"
          >
            <img
              src={`https://www.google.com/s2/favicons?domain=${PLATFORM_DOMAINS[platform]}&sz=32`}
              alt=""
              className="h-5 w-5 shrink-0 rounded-md border border-slate-200 bg-white object-contain"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-semibold text-slate-900">
                  {PLATFORM_NAMES[platform]}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isConnected
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-500 border border-slate-200'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isConnected ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  <span>{isConnected ? 'Connected' : 'Draft only'}</span>
                </span>
              </div>
              {winningRuleByPlatform[platform] && (
                <div className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                  <span>Rule: {winningRuleByPlatform[platform]?.name}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <select
          disabled={!checked}
          value={templateByPlatform[platform]}
          aria-label={`Listing template for ${PLATFORM_NAMES[platform]}`}
          onChange={(e) => {
            setTemplateByPlatform((prev) => ({...prev, [platform]: e.target.value}));
            setPreviewPlatform(platform);
          }}
          className="w-full min-h-[44px] md:min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 disabled:bg-slate-50 disabled:text-slate-400"
        >
          {platformTpls.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} {t.is_default ? '(Default)' : ''}
            </option>
          ))}
        </select>

        <div className="flex items-center justify-between gap-3 md:contents">
          <div className="relative flex flex-1 md:flex-none items-center">
            <span className="pointer-events-none absolute left-2.5 text-xs font-medium tabular-nums text-slate-400">
              {sym}
            </span>
            <input
              type="number"
              step="0.01"
              min="0.01"
              disabled={!checked}
              aria-label={`List price for ${PLATFORM_NAMES[platform]}`}
              value={priceByPlatform[platform] || 0}
              onChange={(e) => {
                setPricingMode('manual');
                setPriceByPlatform((prev) => ({
                  ...prev,
                  [platform]: Math.max(0.01, Number.parseFloat(e.target.value) || 0),
                }));
              }}
              className="w-full min-h-[44px] md:min-h-[36px] rounded-lg border border-slate-200 bg-white pl-9 pr-2.5 py-1.5 text-right font-mono-tabular text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 disabled:bg-slate-50 disabled:text-slate-400"
            />
          </div>

          <div
            className={`font-mono-tabular text-xs tabular-nums text-right whitespace-nowrap ${netClass}`}
          >
            {formatMoneyOrDash(net, channelCurrency)}
          </div>
        </div>
      </div>
    );
  };

  const formBody = (
    <div className="space-y-5">
      <div>
        <label
          htmlFor="create-listing-card-select"
          className="block text-xs font-medium text-slate-700 mb-1.5"
        >
          Inventory Card
        </label>
        <select
          id="create-listing-card-select"
          value={selectedItem?.id ?? ''}
          onChange={(e) => setSelectedItemId(e.target.value)}
          className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
        >
          {availableItems.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title} ({item.sku} · Qty {item.quantity} ·{' '}
              {item.list_price > 0
                ? formatMoneyOrDash(item.list_price, ctx.baseCurrency)
                : 'Unpriced'}
              )
            </option>
          ))}
        </select>
      </div>

      {selectedItem && selectedItem.list_price <= 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900">
                This card is currently Unpriced (—)
              </div>
              <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                Est. Market Price:{' '}
                <span className="font-semibold text-slate-900">
                  {(() => {
                    const usdMarket = resolveItemMarketPriceUsd(selectedItem, ctx.fxRates);
                    if (usdMarket === null || usdMarket <= 0) {
                      return '—';
                    }
                    const converted =
                      convertAmount(
                        usdMarket,
                        'USD',
                        ctx.baseCurrency,
                        ctx.fxRates,
                        ctx.fxBufferPct,
                      ) ?? usdMarket;
                    return formatMoneyOrDash(converted, ctx.baseCurrency);
                  })()}
                </span>
                . Choose how to set your selling price before publishing:
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPricingMode('manual')}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                pricingMode === 'manual'
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Enter Price Manually (Price Locked)</span>
            </button>

            {matchingRules.length > 0 && (
              <div className="inline-flex flex-wrap items-center gap-2">
                <select
                  value={selectedRuleId}
                  onChange={(e) => handleApplyRule(e.target.value)}
                  className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
                >
                  {matchingRules.map((rule) => {
                    const preview = previewRulePriceForPlatform(rule, previewPlatform);
                    return (
                      <option key={rule.id} value={rule.id}>
                        {rule.name}
                        {preview !== null
                          ? ` (${formatMoneyOrDash(preview, getChannelCurrency(previewPlatform))})`
                          : ' (Needs market price)'}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => handleApplyRule(selectedRuleId)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    pricingMode === 'rule'
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Apply Selected Rule</span>
                </button>
                {Object.values(winningRuleByPlatform).some(Boolean) && (
                  <button
                    type="button"
                    onClick={handleApplyWinningPlatformRules}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                  >
                    <span>Use Winning Platform Rules</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Target Channels & Per-Channel Template Override */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">
            Target Channels &amp; Per-Channel Template Override
          </span>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAllConnected}
              disabled={connectedPlatforms.length === 0}
              className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Select all connected
            </button>
            <button
              type="button"
              onClick={handleClearChannels}
              disabled={selectedPlatforms.length === 0}
              className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              Clear
            </button>
            <div className="flex items-center gap-1.5">
              <div className="relative flex items-center">
                <span className="pointer-events-none absolute left-2 text-[11px] font-medium tabular-nums text-slate-400">
                  {currencySymbolFor(ctx.baseCurrency)}
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={bulkPriceInput}
                  onChange={(e) => setBulkPriceInput(e.target.value)}
                  placeholder="0.00"
                  aria-label="Apply price to all channels"
                  className="w-24 min-h-[34px] rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-right font-mono-tabular text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
                />
              </div>
              <button
                type="button"
                onClick={handleApplyBulkPrice}
                disabled={!bulkPriceInput || Number.parseFloat(bulkPriceInput) <= 0}
                className="inline-flex min-h-[34px] items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
              >
                Apply
              </button>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="hidden md:grid md:grid-cols-[auto_1.4fr_1.6fr_0.9fr_0.8fr] items-center gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span className="w-4" />
            <span>Channel</span>
            <span>Listing Template</span>
            <span className="text-right">List Price</span>
            <span className="text-right">Est. Net</span>
          </div>

          {connectedPlatforms.length > 0 && (
            <div className="space-y-2.5 p-2.5 md:space-y-0 md:p-0 md:divide-y md:divide-slate-100">
              {connectedPlatforms.map(renderChannelRow)}
            </div>
          )}

          {disconnectedPlatforms.length > 0 && (
            <div className={connectedPlatforms.length > 0 ? 'border-t border-slate-200' : ''}>
              <button
                type="button"
                onClick={() => setShowDisconnected((prev) => !prev)}
                className="flex w-full items-center justify-between bg-slate-50/60 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100/70"
              >
                <span>
                  Disconnected / Draft-Only Channels ({disconnectedPlatforms.length})
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-slate-400 transition-transform ${
                    showDisconnected ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {showDisconnected && (
                <div className="space-y-2.5 p-2.5 md:space-y-0 md:p-0 md:divide-y md:divide-slate-100 border-t border-slate-100">
                  {disconnectedPlatforms.map(renderChannelRow)}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {previewRendered && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              Rendered Payload Preview
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPreviewPlatform(p)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                    previewPlatform === p
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {PLATFORM_NAMES[p]}
                </button>
              ))}
            </div>
          </div>
          {previewRendered.warnings.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
              <span>{previewRendered.warnings[0]}</span>
            </div>
          )}
          <div className="text-sm font-semibold text-slate-900">{previewRendered.title}</div>
          <div className="text-xs text-slate-600 whitespace-pre-wrap">
            {previewRendered.description}
          </div>
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
          <span>{submitError}</span>
        </div>
      )}
    </div>
  );

  if (variant === 'page') {
    return (
      <form onSubmit={handleSubmit} className="space-y-5 animate-page-enter">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Listings</span>
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-slate-900">
                Create Multichannel Listing
              </h1>
              <p className="text-xs text-slate-500 truncate tabular-nums">
                {selectedItem
                  ? `${selectedItem.title} · ${selectedItem.sku} · Qty ${selectedItem.quantity}`
                  : 'Select an inventory card and target channels.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium tabular-nums text-slate-500 hidden sm:inline">
              {selectedPlatforms.length}{' '}
              {selectedPlatforms.length === 1 ? 'channel' : 'channels'} selected
            </span>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedItem || selectedPlatforms.length === 0}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Listings'}
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          {formBody}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <span className="text-xs font-medium tabular-nums text-slate-600">
            {selectedPlatforms.length}{' '}
            {selectedPlatforms.length === 1 ? 'channel' : 'channels'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedItem || selectedPlatforms.length === 0}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Listings'}
            </button>
          </div>
        </div>
      </form>
    );
  }

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] sm:p-4 overscroll-contain-strict"
      role="dialog"
      aria-modal="true"
      aria-label="Create Multichannel Listing"
      data-text-entry-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="max-w-4xl w-full max-h-[92dvh] sm:max-h-[88vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-slate-200 animate-sheet-up sm:animate-modal-in overflow-hidden"
      >
        {/* Sticky Header */}
        <div className="shrink-0 border-b border-slate-200 bg-white px-4 sm:px-6 pt-2.5 sm:pt-4 pb-3.5">
          <div aria-hidden="true" className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900">
                Create Multichannel Listing
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate tabular-nums">
                {selectedItem
                  ? `${selectedItem.title} · ${selectedItem.sku} · Qty ${selectedItem.quantity}`
                  : 'Select an inventory card and target channels.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] -mr-2 -mt-1 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              aria-label="Close Create Listing modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain-strict px-4 sm:px-6 py-5">
          {formBody}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 sm:px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          <span className="text-xs font-medium tabular-nums text-slate-600">
            {selectedPlatforms.length}{' '}
            {selectedPlatforms.length === 1 ? 'channel' : 'channels'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedItem || selectedPlatforms.length === 0}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              {submitting ? 'Creating...' : 'Create Listings'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
}
