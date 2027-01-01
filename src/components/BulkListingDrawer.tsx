import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  formatMoneyOrDash,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {
  buildListingIdempotencyKey,
  calculateListingPrice,
  classifyBulkPreflightItems,
} from '@/src/lib/pricing/calculateListingPrice';
import {
  inventoryItemToTemplateInput,
  renderListingTemplate,
} from '@/src/lib/templates/renderer';
import type {
  InventoryItem,
  ListingBatch,
  ListingTemplate,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplacePlatform,
  MarketplaceSyncQueueItem,
  PlatformFeeConfig,
  RepricingRule,
} from '@/src/types/domain';

export interface BulkListingEnqueuePayload {
  batch: ListingBatch;
  listings: MarketplaceListing[];
  jobs: MarketplaceSyncQueueItem[];
}

interface BulkListingDrawerProps {
  open: boolean;
  orgId: string;
  items: InventoryItem[];
  connections: MarketplaceConnectionSafe[];
  templates: ListingTemplate[];
  rules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx: OrgCurrencyContext;
  existingSyncQueue: MarketplaceSyncQueueItem[];
  onClose: () => void;
  onUpdateItemInline: (item: InventoryItem) => Promise<void>;
  onEnqueueBatch: (payload: BulkListingEnqueuePayload) => Promise<void>;
  onRetryFailedJobs: (jobs: MarketplaceSyncQueueItem[]) => Promise<void>;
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

const PLATFORM_LABELS: Record<MarketplacePlatform, string> = {
  ebay: 'eBay',
  shopify: 'Shopify',
  wix: 'Wix',
  square: 'Square',
  mana_pool: 'Mana Pool',
  woocommerce: 'WooCommerce',
  tcgplayer: 'TCGplayer',
  cardmarket: 'Cardmarket',
};

const PRESETS = [
  {id: 'standard_singles', label: 'Standard Singles', minPrice: 0},
  {id: 'high_value_20', label: 'High-Value $20+', minPrice: 20},
  {id: 'bulk_under_2', label: 'Bulk Lots (<$2)', minPrice: 0},
] as const;

export function BulkListingDrawer({
  open,
  orgId,
  items,
  connections,
  templates,
  rules,
  feeConfigs,
  currencyCtx,
  existingSyncQueue,
  onClose,
  onUpdateItemInline,
  onEnqueueBatch,
  onRetryFailedJobs,
}: BulkListingDrawerProps) {
  const connectedPlatforms = useMemo(
    () =>
      PLATFORMS.filter(
        (p) => connections.find((c) => c.platform === p)?.status === 'connected',
      ),
    [connections],
  );

  const [selectedPlatforms, setSelectedPlatforms] = useState<MarketplacePlatform[]>(() =>
    connectedPlatforms.length > 0 ? connectedPlatforms : ['ebay'],
  );
  const [presetId, setPresetId] = useState<(typeof PRESETS)[number]['id']>('standard_singles');
  const [bulkPriceInput, setBulkPriceInput] = useState('');
  const [bulkPriceOverride, setBulkPriceOverride] = useState<number | null>(null);
  const [templateByPlatform, setTemplateByPlatform] = useState<Record<MarketplacePlatform, string>>(
    () => {
      const map = {} as Record<MarketplacePlatform, string>;
      for (const p of PLATFORMS) {
        const def = templates.find((t) => t.platform === p && t.is_default) ??
          templates.find((t) => t.platform === p);
        map[p] = def?.id ?? '';
      }
      return map;
    },
  );
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const filteredByPreset = useMemo(() => {
    if (presetId === 'high_value_20') {
      return items.filter((i) => (i.list_price || i.market_price || 0) >= 20);
    }
    if (presetId === 'bulk_under_2') {
      return items.filter((i) => (i.list_price || i.market_price || 0) < 2);
    }
    return items;
  }, [items, presetId]);

  const preflight = useMemo(
    () =>
      classifyBulkPreflightItems({
        items: filteredByPreset,
        selectedPlatforms,
        connections,
        rules,
        feeConfigs,
        currencyCtx,
      }),
    [filteredByPreset, selectedPlatforms, connections, rules, feeConfigs, currencyCtx],
  );

  const batchJobs = useMemo(
    () =>
      activeBatchId
        ? existingSyncQueue.filter((j) => j.batch_id === activeBatchId)
        : [],
    [activeBatchId, existingSyncQueue],
  );

  const publishedCount = batchJobs.filter((j) => j.status === 'succeeded').length;
  const queuedCount = batchJobs.filter(
    (j) => j.status === 'queued' || j.status === 'processing' || j.status === 'retrying',
  ).length;
  const failedJobs = batchJobs.filter((j) => j.status === 'dead_letter');

  if (!open) return null;

  const togglePlatform = (p: MarketplacePlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
    );
  };

  const handlePublishReady = async () => {
    if (preflight.ready.length === 0 || selectedPlatforms.length === 0) return;
    setSubmitting(true);
    try {
      const batchId = crypto.randomUUID();
      const now = new Date().toISOString();
      const listings: MarketplaceListing[] = [];
      const jobs: MarketplaceSyncQueueItem[] = [];

      for (const entry of preflight.ready) {
        const {item} = entry;
        for (const platform of selectedPlatforms) {
          const conn = connections.find((c) => c.platform === platform);
          const tpl = templates.find((t) => t.id === templateByPlatform[platform]);
          const calc = calculateListingPrice({
            item,
            platform,
            rules,
            feeConfigs,
            currencyCtx,
          });
          const resolvedPrice =
            bulkPriceOverride && bulkPriceOverride > 0
              ? bulkPriceOverride
              : calc.price ?? (item.list_price > 0 ? item.list_price : 0.99);
          const fees = calculatePlatformFees(platform, resolvedPrice, feeConfigs);
          const rendered = tpl
            ? renderListingTemplate(
                tpl,
                inventoryItemToTemplateInput({
                  ...item,
                  list_price: resolvedPrice,
                  source_currency: currencyCtx.baseCurrency,
                }),
              )
            : {
                title: item.title,
                description: `${item.title} (${item.set_name}) - ${item.condition}`,
                tags: [],
                condition: item.condition,
                categoryConfig: {},
                shippingConfig: {},
                platformAttributes: {},
              };

          const listingId = crypto.randomUUID();
          const isConnected = conn?.status === 'connected';
          const isLiveChannel = isConnected && conn?.mode === 'live';
          listings.push({
            id: listingId,
            org_id: orgId,
            inventory_item_id: item.id,
            connection_id: conn?.id ?? null,
            platform,
            external_listing_id: null,
            status: isConnected ? (isLiveChannel ? 'pending' : 'active') : 'draft',
            currency: currencyCtx.baseCurrency,
            listed_price: resolvedPrice,
            listed_quantity: item.quantity,
            estimated_fees: fees.estimatedFees,
            estimated_earnings: fees.estimatedEarnings,
            template_id: tpl?.id ?? null,
            rendered_title: rendered.title,
            rendered_description: rendered.description,
            rendered_payload: {
              tags: rendered.tags,
              condition: rendered.condition,
            },
            manual_price_override: Boolean(bulkPriceOverride) || calc.pricingSource === 'manual_lock',
            applied_rule_id: bulkPriceOverride ? null : calc.appliedRuleId,
            pricing_source: bulkPriceOverride ? 'manual_lock' : calc.pricingSource,
            is_price_locked: Boolean(bulkPriceOverride) || calc.pricingSource === 'manual_lock',
            expected_rule_price: calc.expectedRulePrice,
            last_synced_at: null,
            created_at: now,
            updated_at: now,
          });

          if (isConnected) {
            jobs.push({
              id: crypto.randomUUID(),
              org_id: orgId,
              connection_id: conn?.id ?? null,
              listing_id: listingId,
              batch_id: batchId,
              idempotency_key: buildListingIdempotencyKey({
                orgId,
                inventoryItemId: item.id,
                platform,
                batchId,
              }),
              platform,
              operation: 'publish_listing',
              payload: {
                listingId,
                inventoryItemId: item.id,
                imageUrl: item.image_url ?? undefined,
                price: resolvedPrice,
              },
              status: 'queued',
              attempts: 0,
              max_attempts: 5,
              next_attempt_at: now,
              last_error: null,
              created_at: now,
              updated_at: now,
            });
          }
        }
      }

      const presetLabel = PRESETS.find((p) => p.id === presetId)?.label ?? 'Bulk Batch';
      const batch: ListingBatch = {
        id: batchId,
        org_id: orgId,
        label: `${presetLabel} · ${preflight.ready.length} cards`,
        target_channels: selectedPlatforms,
        status: jobs.length > 0 ? 'queued' : 'completed',
        total_jobs: jobs.length,
        published_jobs: 0,
        failed_jobs: 0,
        created_at: now,
        updated_at: now,
      };

      await onEnqueueBatch({batch, listings, jobs});
      setActiveBatchId(batchId);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadCsvOnlyChannels = () => {
    const csvRows = [
      ['Title', 'SKU', 'Internal SKU', 'Set', 'Condition', 'Price', 'Channels'].join(','),
      ...preflight.ready.map(({item}) =>
        [
          `"${item.title.replace(/"/g, '""')}"`,
          item.sku,
          item.internal_sku ?? '',
          `"${item.set_name.replace(/"/g, '""')}"`,
          item.condition,
          item.list_price.toFixed(2),
          `"${selectedPlatforms.join(';')}"`,
        ].join(','),
      ),
    ].join('\n');
    const blob = new Blob([csvRows], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `deckledger-bulk-listings-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const content = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] sm:p-4 overscroll-contain-strict"
      role="dialog"
      aria-modal="true"
      aria-label="Create Bulk Listings"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="max-w-4xl w-full max-h-[92dvh] sm:max-h-[88vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        {/* Sticky Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {activeBatchId ? 'Bulk Listing Batch Progress' : 'Create Bulk Listings (Preflight)'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {activeBatchId
                ? `${publishedCount} / ${batchJobs.length} published · ${queuedCount} queued · ${failedJobs.length} failed`
                : `${items.length} card(s) selected · ${preflight.ready.length} ready · ${preflight.needsFix.length} needs fix`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bulk listing drawer"
            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
          {activeBatchId ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Batch Enqueued ({batchJobs.length} sync jobs)
                    </div>
                    <div className="text-xs text-slate-600 tabular-nums">
                      {publishedCount} / {batchJobs.length} published · {queuedCount} queued ·{' '}
                      {failedJobs.length} failed
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadCsvOnlyChannels}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Download Batch CSV</span>
                  </button>
                  {failedJobs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void onRetryFailedJobs(failedJobs)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Retry Failed ({failedJobs.length})</span>
                    </button>
                  )}
                </div>
              </div>

              {failedJobs.length > 0 && (
                <div className="rounded-xl border border-red-200 bg-red-50/50 divide-y divide-red-100">
                  {failedJobs.map((job) => (
                    <div key={job.id} className="px-4 py-2.5 text-xs flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {PLATFORM_LABELS[job.platform]} · {job.listing_id?.slice(0, 8)}
                      </span>
                      <span className="text-red-700">{job.last_error || 'Sync failed'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Presets & Bulk Controls */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPresetId(p.id)}
                        className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                          presetId === p.id
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={bulkPriceInput}
                      onChange={(e) => setBulkPriceInput(e.target.value)}
                      placeholder={`Apply price (${currencyCtx.baseCurrency})`}
                      aria-label="Apply price to all bulk listings"
                      className="w-36 min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-right font-mono-tabular text-xs focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const val = Number.parseFloat(bulkPriceInput);
                        if (Number.isFinite(val) && val > 0) setBulkPriceOverride(val);
                      }}
                      className="min-h-[34px] rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      Apply to all
                    </button>
                  </div>
                </div>

                {/* Target Channels */}
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200/80">
                  <span className="text-xs font-semibold text-slate-600">Channels:</span>
                  {PLATFORMS.map((p) => {
                    const checked = selectedPlatforms.includes(p);
                    const isConn = connections.find((c) => c.platform === p)?.status === 'connected';
                    return (
                      <label
                        key={p}
                        className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium cursor-pointer ${
                          checked
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePlatform(p)}
                          className="h-3.5 w-3.5 accent-emerald-600"
                        />
                        <span>{PLATFORM_LABELS[p]}</span>
                        <span className="text-[10px] opacity-75">
                          {isConn ? 'Live' : 'CSV'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Needs Fix Section (Inline Fix-in-Place) */}
              {preflight.needsFix.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/40 overflow-hidden">
                  <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-4 py-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <span>Needs Fix ({preflight.needsFix.length})</span>
                    </div>
                    <span className="text-[11px] text-amber-800">
                      Fix price or condition inline without losing your selection
                    </span>
                  </div>
                  <div className="divide-y divide-amber-100">
                    {preflight.needsFix.map(({item, blockers}) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">{item.title}</div>
                          <div className="text-[11px] text-amber-800">
                            {blockers.join(' · ')}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            defaultValue={item.list_price > 0 ? item.list_price : ''}
                            placeholder="Set price"
                            aria-label={`Fix price for ${item.title}`}
                            onBlur={(e) => {
                              const val = Number.parseFloat(e.target.value);
                              if (Number.isFinite(val) && val > 0) {
                                void onUpdateItemInline({
                                  ...item,
                                  list_price: val,
                                  manual_price_override: true,
                                });
                              }
                            }}
                            className="w-24 min-h-[34px] rounded-lg border border-amber-300 bg-white px-2 text-right font-mono-tabular text-xs focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Ready to Publish Section */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                  <span className="text-xs font-bold text-slate-900">
                    Ready to Publish ({preflight.ready.length})
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {preflight.ready.length * selectedPlatforms.length} channel listing(s)
                  </span>
                </div>
                {preflight.ready.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No ready cards match this preset/filter yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {preflight.ready.map(({item, suggestedPricesByPlatform}) => {
                      const firstPlatform = selectedPlatforms[0];
                      const previewCalc = firstPlatform
                        ? suggestedPricesByPlatform[firstPlatform]
                        : undefined;
                      const dispPrice =
                        bulkPriceOverride ?? previewCalc?.price ?? item.list_price;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {item.internal_sku || item.sku} · {item.condition} · Qty{' '}
                              {item.quantity}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {previewCalc && (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                {previewCalc.pricingSource.replace(/_/g, ' ')}
                              </span>
                            )}
                            <span className="font-mono-tabular font-semibold text-slate-900">
                              {formatMoneyOrDash(dispPrice, currencyCtx.baseCurrency)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          <span className="text-xs text-slate-500 tabular-nums">
            {activeBatchId
              ? 'Sync jobs run asynchronously in background.'
              : `${preflight.ready.length} ready · ${selectedPlatforms.length} channel(s)`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {activeBatchId ? 'Done' : 'Cancel'}
            </button>
            {!activeBatchId && (
              <button
                type="button"
                disabled={
                  submitting || preflight.ready.length === 0 || selectedPlatforms.length === 0
                }
                onClick={() => void handlePublishReady()}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>Publish Ready ({preflight.ready.length})</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
