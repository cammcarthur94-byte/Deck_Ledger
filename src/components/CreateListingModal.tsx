import {AlertTriangle, Lock, Sparkles, X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 sm:p-4 overscroll-contain-strict"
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
      <div className="w-full sm:max-w-3xl max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto overscroll-contain-strict rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl animate-sheet-up sm:animate-modal-in pb-safe">
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-4 sm:px-6 pt-2.5 sm:pt-4 pb-3.5">
          <div aria-hidden="true" className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Create Multichannel Listing
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Pre-selects connected channels using default templates with per-channel override.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] -mr-2 -mt-1 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close Create Listing modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Inventory Card
            </label>
            <select
              value={selectedItem?.id ?? ''}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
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
                      className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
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

          <div className="space-y-2.5">
            <span className="block text-xs font-medium text-slate-700">
              Target Channels & Per-Channel Template Override
            </span>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {PLATFORMS.map((platform) => {
                const checked = selectedPlatforms.includes(platform);
                const conn = connections.find((c) => c.platform === platform);
                const platformTpls = templates.filter((t) => t.platform === platform);
                const calc = calculatePlatformFees(
                  platform,
                  priceByPlatform[platform] || 0,
                  feeConfigs,
                );
                return (
                  <div
                    key={platform}
                    className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                      checked ? 'bg-blue-50/30' : ''
                    }`}
                  >
                    <label className="inline-flex items-center gap-2.5 cursor-pointer min-w-[140px]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePlatform(platform)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {PLATFORM_NAMES[platform]}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {conn?.status === 'connected'
                            ? `${conn.mode === 'live' ? 'Live' : 'Simulated'} connected`
                            : 'Disconnected (saves as draft/sim)'}
                        </div>
                        {winningRuleByPlatform[platform] && (
                          <div className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                            <span>Rule: {winningRuleByPlatform[platform]?.name}</span>
                          </div>
                        )}
                      </div>
                    </label>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        disabled={!checked}
                        value={templateByPlatform[platform]}
                        onChange={(e) => {
                          setTemplateByPlatform((prev) => ({...prev, [platform]: e.target.value}));
                          setPreviewPlatform(platform);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:opacity-50"
                      >
                        {platformTpls.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} {t.is_default ? '(Default)' : ''}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-mono-tabular text-slate-500">
                          {getChannelCurrency(platform)}
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          disabled={!checked}
                          value={priceByPlatform[platform] || 0}
                          onChange={(e) => {
                            setPricingMode('manual');
                            setPriceByPlatform((prev) => ({
                              ...prev,
                              [platform]: Math.max(0.01, Number.parseFloat(e.target.value) || 0),
                            }));
                          }}
                          className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-right font-mono-tabular text-xs disabled:opacity-50"
                        />
                      </div>

                      <span className="font-mono-tabular text-[11px] text-emerald-700 min-w-[92px] text-right">
                        Net {formatMoneyOrDash(calc.estimatedEarnings, getChannelCurrency(platform))}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {previewRendered && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  Rendered Payload Preview
                </span>
                <div className="flex items-center gap-1">
                  {PLATFORMS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPreviewPlatform(p)}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium ${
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

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedItem || selectedPlatforms.length === 0}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {submitting
                ? 'Publishing...'
                : `Publish to ${selectedPlatforms.length} Channel(s)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
