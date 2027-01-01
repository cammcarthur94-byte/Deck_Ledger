import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Loader2,
  Lock,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Share2,
  ShieldAlert,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {type MultiChannelCreatePayload} from '@/src/components/CreateListingModal';
import {
  MarketplaceConnectModal,
  type CredentialConnectPayload,
  type CredentialConnectPlatform,
} from '@/src/components/marketplaces/MarketplaceConnectModal';
import {MarketplaceSettingsDrawer} from '@/src/components/marketplaces/MarketplaceSettingsDrawer';
import {
  buildCardmarketInventoryCsv,
  buildTcgplayerInventoryCsv,
  downloadCsvFile,
} from '@/src/lib/marketplaces/csvExport';
import {
  CardImageLightboxModal,
  MarketplaceChannelBadge,
  resolveInventoryThumbnailUrl,
  type LightboxImageTarget,
} from '@/src/components/ui/CardTableCells';
import {CommitNumberInput} from '@/src/components/ui/CommitNumberInput';
import {
  DataTable,
  type DataTableColumn,
  type DataTableFilterDef,
  type TableDensity,
} from '@/src/components/ui/DataTable';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import {Modal} from '@/src/components/ui/Modal';
import {CompactCardThumb} from '@/src/components/ui/CompactInventoryCard';
import {CardThumbnail} from '@/src/components/ui/CardThumbnail';
import {FINISH_LABELS, normalizeFinish} from '@/src/lib/scanning/foil-detection';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
import {PersistentFailureBanner} from '@/src/components/ui/PersistentFailureBanner';
import {usePersistentFailures} from '@/src/lib/alerts/persistentFailures';
import {formatMerchantError} from '@/src/lib/errors/merchantError';
import {
  evaluateRepricingRuleForItem,
  selectWinningRuleForListing,
} from '@/src/lib/repricing/engine';
import {ListingTemplatesTab} from '@/src/components/views/ListingTemplatesTab';
import type {RecordOrderSubmitPayload} from '@/src/components/orders/RecordOrderModal';
import {OrdersPickListView} from '@/src/components/views/OrdersPickListView';
import {PriceRulesView} from '@/src/components/views/PriceRulesView';
import {evaluatePriceGuard} from '@/src/lib/catalog/intelligence';
import type {MarketplaceChannelSettings} from '@/src/lib/marketplaces/settings';
import {
  CARD_LANGUAGE_OPTIONS,
  getLanguageLabel,
  getLanguageShortBadge,
  normalizeLanguage,
} from '@/src/lib/scanning/language';
import {
  convertAmount,
  formatMoneyOrDash,
  getDisplayMarketPrice,
  getOrgCurrencyContext,
  resolveItemMarketPriceUsd,
  normalizeCurrency,
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from '@/src/lib/currency';
import {calculatePlatformFees, ensureAllPlatformFeeConfigs} from '@/src/lib/formatters';
import type {RepricingCandidate} from '@/src/lib/repricingEngine';
import type {
  InventoryItem,
  ListingTemplate,
  MarketplaceConnectionHealth,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplacePlatform,
  MarketplaceSyncQueueItem,
  NavViewId,
  Order,
  OrderItem,
  OrderPlatform,
  PlatformFeeConfig,
  PriceRule,
  RepricingRule,
  TenantWorkspace,
} from '@/src/types/domain';

interface SellingViewsProps {
  view: 'listings' | 'orders' | 'price_rules' | 'marketplaces';
  workspace: TenantWorkspace;
  categories: string[];
  initialListingsTab?: 'active' | 'templates';
  onListingsTabHandled?: () => void;
  initialOrderStatusFilter?: string;
  onOrderStatusFilterConsumed?: () => void;
  onOpenTemplatesFromMarketplaces: () => void;
  onNavigate?: (view: NavViewId) => void;
  onOpenPhotoStudio?: (item?: InventoryItem) => void;
  onOpenPublicBinder?: () => void;
  onUpdateListingPrice: (listing: MarketplaceListing, newPrice: number) => Promise<void>;
  onCreateMultiChannelListings: (payload: MultiChannelCreatePayload) => Promise<void>;
  onSimulateOrder: (params: RecordOrderSubmitPayload) => Promise<void>;
  onUpdateOrderStatus: (order: Order, nextStatus: Order['status']) => Promise<void>;
  onBulkUpdateOrders?: (orders: Order[]) => Promise<void>;
  onUpdateOrderTracking?: (order: Order, trackingNumber: string, carrier: string) => Promise<void>;
  onUpdateOrderShippingCost?: (order: Order, shippingCost: number) => Promise<void>;
  onImportTcgplayerOrders?: (payload: {
    newOrders: Order[];
    newOrderItems: OrderItem[];
    updatedInventoryItems: InventoryItem[];
  }) => Promise<void>;
  onLinkTcgplayerSku?: (params: {
    inventoryItemId: string;
    tcgplayerId: string;
    orderNumber?: string;
  }) => Promise<void>;
  onReassignItemLocation?: (
    inventoryItemId: string,
    nextLocationId: string,
  ) => Promise<void>;
  onUpdateFeeConfig: (config: PlatformFeeConfig) => Promise<void>;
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
  onToggleConnection: (conn: MarketplaceConnectionSafe) => Promise<void>;
  onAddConnection: (platform: MarketplacePlatform) => Promise<void>;
  onRemoveConnection: (conn: MarketplaceConnectionSafe) => Promise<void>;
  onSaveConnectionSettings: (
    conn: MarketplaceConnectionSafe,
    settings: MarketplaceChannelSettings,
  ) => Promise<void>;
  onOpenPriceRules?: () => void;
  onOpenMarketplaces?: () => void;
  onOpenActionCenterPricing?: () => void;
  onConnectOAuth: (platform: MarketplacePlatform, shopDomain?: string) => Promise<void>;
  onConnectCredentials?: (payload: CredentialConnectPayload) => Promise<void>;
  onVerifyConnections: (
    platform?: MarketplacePlatform,
  ) => Promise<MarketplaceConnectionHealth[]>;
  onRetrySyncJob: (jobId: string) => Promise<void>;
  onSaveTemplate: (template: ListingTemplate) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onSetDefaultTemplate: (template: ListingTemplate) => Promise<void>;
  onSavePriceRule?: (rule: PriceRule) => Promise<void>;
  onDeletePriceRule?: (ruleId: string) => Promise<void>;
  onEvaluatePriceRules?: (dryRun: boolean) => Promise<{
    queuedCount: number;
    autoAppliedCount: number;
    candidates: RepricingCandidate[];
  }>;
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

const PLATFORM_TAGS: Partial<Record<MarketplacePlatform, string>> = {
  tcgplayer: 'CSV Sync (API: Legacy Only)',
  mana_pool: 'Live API',
  cardmarket: 'CSV + Approved API',
  woocommerce: 'Live API',
};

const SYNC_STATUS_LABELS: Record<MarketplaceSyncQueueItem['status'], string> = {
  queued: 'Waiting',
  processing: 'Updating',
  succeeded: 'Synced',
  retrying: 'Retrying',
  dead_letter: 'Needs Attention (Retry Failed)',
};

const OPERATION_LABELS: Record<MarketplaceSyncQueueItem['operation'], string> = {
  publish_listing: 'Publish Listing',
  update_price: 'Update Price',
  sync_quantity: 'Sync Quantity',
  end_listing: 'End Listing',
  pull_orders: 'Check New Orders',
};

function badgeClass(badge: MarketplaceConnectionHealth['badge']): string {
  if (badge === 'Live Connected') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (badge === 'Simulated') {
    return 'bg-blue-50 text-blue-700 border-blue-200';
  }
  if (badge === 'Missing Key') {
    return 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return 'bg-red-50 text-red-700 border-red-200';
}

function humanizeSyncError(platform: MarketplacePlatform, rawError: string | null): string {
  if (!rawError) {
    return '';
  }
  const name = PLATFORM_NAMES[platform];
  if (/rate limit|429/i.test(rawError)) {
    return `${name} is busy right now — retrying automatically in 5m.`;
  }
  if (/exhausted|backoff/i.test(rawError)) {
    return `Couldn't reach ${name} after 5 tries — listing or variation may be locked in ${name}.`;
  }
  if (/auth|token|unauthorized|401|403/i.test(rawError)) {
    return `${name} connection expired — click Secure Connect to refresh access.`;
  }
  return `${name} update paused — click Retry Sync to send again.`;
}

export function SellingViews({
  view,
  workspace,
  categories,
  initialListingsTab,
  onListingsTabHandled,
  initialOrderStatusFilter,
  onOrderStatusFilterConsumed,
  onOpenTemplatesFromMarketplaces,
  onNavigate,
  onOpenPhotoStudio,
  onOpenPublicBinder,
  onUpdateListingPrice,
  onCreateMultiChannelListings,
  onSimulateOrder,
  onUpdateOrderStatus,
  onBulkUpdateOrders,
  onUpdateOrderTracking,
  onUpdateOrderShippingCost,
  onImportTcgplayerOrders,
  onLinkTcgplayerSku,
  onReassignItemLocation,
  onUpdateFeeConfig,
  onSaveRepricingRule,
  onDeleteRepricingRule,
  onRunRepricing,
  onApproveProposal,
  onRejectProposal,
  onClearManualOverride,
  onToggleConnection,
  onAddConnection,
  onRemoveConnection,
  onSaveConnectionSettings,
  onOpenPriceRules,
  onOpenMarketplaces,
  onOpenActionCenterPricing,
  onConnectOAuth,
  onConnectCredentials,
  onVerifyConnections,
  onRetrySyncJob,
  onSaveTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
  onSavePriceRule,
  onDeletePriceRule,
  onEvaluatePriceRules,
}: SellingViewsProps) {
  const {showToast, pushToast} = useToast();
  const {failures: persistentFailures, record: recordPersistentFailure, dismiss: dismissPersistentFailure} =
    usePersistentFailures();
  const [listingsTab, setListingsTab] = useState<'active' | 'templates'>(
    initialListingsTab ?? 'active',
  );
  const [healthByPlatform, setHealthByPlatform] = useState<
    Partial<Record<MarketplacePlatform, MarketplaceConnectionHealth>>
  >({});
  const [verifying, setVerifying] = useState(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [shopifyDomainInput, setShopifyDomainInput] = useState('');
  const [settingsConnection, setSettingsConnection] =
    useState<MarketplaceConnectionSafe | null>(null);
  const [connectModalPlatform, setConnectModalPlatform] =
    useState<CredentialConnectPlatform | null>(null);
  const [openMenuPlatform, setOpenMenuPlatform] = useState<MarketplacePlatform | null>(null);
  const [pendingDisconnect, setPendingDisconnect] = useState<MarketplaceConnectionSafe | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [channelActionBusyKey, setChannelActionBusyKey] = useState<string | null>(null);
  const [expandedDetailsByPlatform, setExpandedDetailsByPlatform] = useState<
    Partial<Record<MarketplacePlatform, boolean>>
  >({});
  const [channelStatusFilter, setChannelStatusFilter] = useState<
    'all' | 'connected' | 'needs_attention'
  >('all');
  const [expandedFeesByPlatform, setExpandedFeesByPlatform] = useState<
    Partial<Record<MarketplacePlatform, boolean>>
  >({});
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const [savedListingId, setSavedListingId] = useState<string | null>(null);
  const [mobileEditingPriceId, setMobileEditingPriceId] = useState<string | null>(null);
  const [expandedListingErrorId, setExpandedListingErrorId] = useState<string | null>(null);
  const [retryingListingId, setRetryingListingId] = useState<string | null>(null);
  const [listingDensity, setListingDensity] = useState<TableDensity>('comfortable');
  const [lightboxTarget, setLightboxTarget] = useState<LightboxImageTarget | null>(null);

  const runChannelAction = async (
    key: string,
    action: () => Promise<void>,
    errorTitle: string,
    successMessage?: string,
  ) => {
    if (channelActionBusyKey) return;
    setChannelActionBusyKey(key);
    try {
      await action();
      if (successMessage) {
        showToast(successMessage, 'success');
      }
    } catch (err) {
      showToast(
        errorTitle,
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setChannelActionBusyKey(null);
    }
  };

  useEffect(() => {
    if (!openMenuPlatform) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuPlatform(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuPlatform(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuPlatform]);

  useEffect(() => {
    if (initialListingsTab) {
      setListingsTab(initialListingsTab);
      onListingsTabHandled?.();
    }
  }, [initialListingsTab, onListingsTabHandled]);

  const handleVerifyAll = async (platform?: MarketplacePlatform) => {
    setVerifying(true);
    try {
      const results = await onVerifyConnections(platform);
      setHealthByPlatform((prev) => {
        const next = {...prev};
        for (const r of results) {
          next[r.platform] = r;
        }
        return next;
      });
      if (platform) {
        showToast(`Checked connection status for ${PLATFORM_NAMES[platform]}.`, 'info');
      }
    } catch (err) {
      showToast(
        platform
          ? `Could not check ${PLATFORM_NAMES[platform]} status`
          : 'Could not check marketplace connections',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (view === 'marketplaces' && Object.keys(healthByPlatform).length === 0) {
      void handleVerifyAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  if (view === 'listings') {
    const getListingCurrencyPrefix = (currency: SupportedCurrency) =>
      currency === 'CAD' ? 'CA$' : currency === 'EUR' ? '€' : '$';

    const formatListingTitle = (lst: MarketplaceListing, inv?: InventoryItem): string => {
      if (!inv) return lst.rendered_title || 'Listing';
      const setPart = inv.set_name ? ` — ${inv.set_name}` : '';
      const numPart = inv.card_number ? ` #${inv.card_number}` : '';
      const condFinish = [inv.condition, inv.finish].filter(Boolean).join(' ');
      const metaPart = condFinish ? ` (${condFinish})` : '';
      return `${inv.title}${setPart}${numPart}${metaPart}`;
    };

    const evaluateCurrencyMatchedPriceGuard = (
      inv: InventoryItem,
      priceInListingCurrency: number,
      listingCurrency: SupportedCurrency,
    ) => {
      const market = getDisplayMarketPrice(inv, currencyCtx, listingCurrency);
      const convertedSiblings =
        currencyCtx.baseCurrency === listingCurrency
          ? workspace.inventoryItems
          : workspace.inventoryItems.map((item) => ({
              ...item,
              list_price:
                convertAmount(
                  item.list_price,
                  currencyCtx.baseCurrency,
                  listingCurrency,
                  currencyCtx.fxRates,
                  currencyCtx.fxBufferPct,
                ) ?? item.list_price,
            }));
      return evaluatePriceGuard(
        {
          id: inv.id,
          category: inv.category,
          title: inv.title,
          set_name: inv.set_name,
          card_number: inv.card_number,
          price: priceInListingCurrency,
          market_price: market.amount,
        },
        convertedSiblings,
        0.4,
      );
    };

    const handleInlinePriceChange = async (lst: MarketplaceListing, val: number) => {
      await onUpdateListingPrice(lst, val);
      setSavedListingId(lst.id);
      window.setTimeout(() => {
        setSavedListingId((prev) => (prev === lst.id ? null : prev));
      }, 1800);

      const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
      const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
      const listingCurrency = normalizeCurrency(
        lst.currency ?? feeCfg?.currency,
        currencyCtx.baseCurrency,
      );

      if (inv) {
        const guard = evaluateCurrencyMatchedPriceGuard(inv, val, listingCurrency);
        if (guard) {
          const targetDesc =
            guard.siblingCount > 0
              ? `your other ${inv.title} copies`
              : `market value (${formatMoneyOrDash(guard.siblingMedian, listingCurrency)})`;
          showToast(
            `Price Locked at ${formatMoneyOrDash(val, listingCurrency)}. Heads up: ${guard.variancePct}% ${guard.direction} ${targetDesc}.`,
            'warning',
          );
          return;
        }
      }

      showToast(
        `Listing updated to ${formatMoneyOrDash(val, listingCurrency)} (Price Locked).`,
        'success',
      );
    };

    const retryFailedListing = async (lst: MarketplaceListing) => {
      const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
      const job = workspace.syncQueue.find(
        (q) =>
          q.listing_id === lst.id &&
          (q.status === 'dead_letter' || q.status === 'retrying'),
      );
      setRetryingListingId(lst.id);
      try {
        if (job) {
          await onRetrySyncJob(job.id);
        } else {
          await onUpdateListingPrice(lst, lst.listed_price);
        }
        dismissPersistentFailure(`listing-retry:${lst.id}`);
        showToast(`Retry requested for ${formatListingTitle(lst, inv)}.`, 'success');
      } catch (err) {
        const formatted = formatMerchantError(
          err,
          'Could not retry this listing. Please try again.',
        );
        pushToast({
          tone: 'error',
          title: 'Listing retry failed',
          description: formatted.summary,
          details: formatted.details,
          action: {label: 'Retry', onClick: () => void retryFailedListing(lst)},
        });
        recordPersistentFailure({
          key: `listing-retry:${lst.id}`,
          title: `Retry failed for ${formatListingTitle(lst, inv)}`,
          summary: formatted.summary,
          details: formatted.details,
        });
      } finally {
        setRetryingListingId(null);
      }
    };

    const listingColumns: DataTableColumn<MarketplaceListing>[] = [
      {
        id: 'image',
        header: 'Image',
        sortable: false,
        render: (lst) => {
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          const displayTitle = formatListingTitle(lst, inv);
          const catalogImageUrl = inv?.catalog_image_url ?? lst.inventory_catalog_image_url ?? null;
          const listingImageUrl = inv?.image_url ?? lst.inventory_image_url ?? null;
          const watermarkedImageUrl =
            inv?.watermarked_image_url ?? lst.inventory_watermarked_image_url ?? null;
          const scanImageUrl = inv?.scan_image_url ?? lst.inventory_scan_image_url ?? null;
          const lightboxSrc = catalogImageUrl || listingImageUrl || watermarkedImageUrl || scanImageUrl;
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (lightboxSrc && /^https:\/\//i.test(lightboxSrc)) {
                  setLightboxTarget({
                    src: lightboxSrc,
                    title: displayTitle,
                    subtitle: inv ? `${inv.set_name || 'Unknown Set'} · #${inv.card_number || '—'}` : undefined,
                  });
                }
              }}
              title={`Zoom ${displayTitle}`}
              aria-label={`View larger image of ${displayTitle}`}
              className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <CardThumbnail
                catalogImageUrl={catalogImageUrl}
                listingImageUrl={listingImageUrl}
                watermarkedImageUrl={watermarkedImageUrl}
                scanImageUrl={scanImageUrl}
                prefer="catalog"
                alt={displayTitle}
                size={listingDensity === 'compact' ? 'sm' : 'md'}
              />
            </button>
          );
        },
      },
      {
        id: 'title',
        header: 'Listing',
        accessor: (lst) => {
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          return formatListingTitle(lst, inv);
        },
        sortable: true,
        hideable: false,
        render: (lst) => {
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          const tpl = workspace.listingTemplates.find((t) => t.id === lst.template_id);
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          const market = inv ? getDisplayMarketPrice(inv, currencyCtx, listingCurrency) : null;
          const guard = inv
            ? evaluateCurrencyMatchedPriceGuard(inv, lst.listed_price, listingCurrency)
            : null;
          const displayTitle = formatListingTitle(lst, inv);
          const sign = guard?.direction === 'above' ? '+' : '−';
          const refTarget = guard && guard.siblingCount > 0 ? 'Copies' : 'Market';
          const guardTooltip = guard
            ? guard.siblingCount > 0
              ? `Priced ${guard.variancePct}% ${guard.direction} ${guard.siblingCount} matching ${guard.siblingCount === 1 ? 'copy' : 'copies'} (median ${formatMoneyOrDash(guard.siblingMedian, listingCurrency)}).`
              : `Priced ${guard.variancePct}% ${guard.direction} market value (${formatMoneyOrDash(guard.siblingMedian, listingCurrency)}).`
            : undefined;
          return (
            <div className="min-w-[220px]">
              <div
                className="line-clamp-2 break-words font-semibold text-slate-900"
                title={displayTitle}
              >
                {displayTitle}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{lst.external_listing_id ?? 'Draft'}</span>
                {tpl && <span>· {tpl.name}</span>}
                {market?.formatted && <span>· Market {market.formatted}</span>}
              </div>
              {market?.showUsdSubLabel && market.usdFormatted && (
                <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                  USD {market.usdFormatted}
                </div>
              )}
              {guard && (
                <div className="mt-1">
                  <span
                    title={guardTooltip}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap cursor-help"
                  >
                    <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                    <span>
                      {sign}
                      {guard.variancePct}% vs. {refTarget}
                    </span>
                  </span>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: 'platform',
        header: 'Channel',
        accessor: (lst) => PLATFORM_NAMES[lst.platform],
        sortable: true,
        render: (lst) => {
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          return (
            <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <MarketplaceChannelBadge platform={lst.platform} />
              <span className="text-xs tabular-nums text-slate-500">({listingCurrency})</span>
            </div>
          );
        },
      },
      {
        id: 'language',
        header: 'Language',
        accessor: (lst) => {
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          return normalizeLanguage(inv?.language ?? 'EN');
        },
        sortValue: (lst) => {
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          return normalizeLanguage(inv?.language ?? 'EN');
        },
        render: (lst) => {
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          const lang = normalizeLanguage(inv?.language ?? 'EN');
          const uncertain = lang === 'UNKNOWN';
          return (
            <span
              title={getLanguageLabel(lang)}
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                uncertain
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              {getLanguageShortBadge(lang)}
            </span>
          );
        },
      },
      {
        id: 'status',
        header: 'Status',
        accessor: (lst) => lst.status,
        sortable: true,
        render: (lst) => {
          const isFailed = lst.status === 'failed' || lst.status === 'error';
          const isExpanded = expandedListingErrorId === lst.id;
          return (
            <div className="flex flex-col items-start gap-1">
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize whitespace-nowrap ${
                  lst.status === 'active'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : isFailed
                      ? 'bg-red-50 text-red-700 border border-red-200'
                      : lst.status === 'pending'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-slate-100 text-slate-700 border border-slate-200'
                }`}
              >
                {lst.status.replace('_', ' ')}
              </span>
              {isFailed && (
                <>
                  <p
                    className={`max-w-[220px] text-[11px] leading-snug text-red-700 ${
                      isExpanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-2'
                    }`}
                  >
                    {lst.last_error ?? 'Listing failed. Open details to see more.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedListingErrorId((prev) => (prev === lst.id ? null : lst.id))
                      }
                      aria-expanded={isExpanded}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {isExpanded ? 'Hide details' : 'Details'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void retryFailedListing(lst)}
                      disabled={retryingListingId === lst.id}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {retryingListingId === lst.id ? 'Retrying...' : 'Retry'}
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        },
      },
      {
        id: 'qty',
        header: 'Qty',
        accessor: (lst) => lst.listed_quantity,
        sortable: true,
        align: 'right',
        render: (lst) => (
          <span className="tabular-nums font-medium text-slate-900">{lst.listed_quantity}</span>
        ),
      },
      {
        id: 'price',
        header: 'Listed Price',
        headerTooltip:
          'Editing a price here sets Price Locked so automated rules never overwrite your hand-picked price.',
        accessor: (lst) => lst.listed_price,
        sortable: true,
        align: 'right',
        render: (lst) => {
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          const isPriceLocked = Boolean(lst.manual_price_override || inv?.manual_price_override);
          let ruleHint: React.ReactNode = null;
          if (inv && !inv.manual_price_override && workspace.repricingRules.length > 0) {
            const usdMarket = resolveItemMarketPriceUsd(inv, currencyCtx.fxRates);
            const rule = selectWinningRuleForListing(
              workspace.repricingRules,
              inv,
              lst.platform,
              usdMarket,
            );
            if (rule) {
              const evaluated = evaluateRepricingRuleForItem({
                rule,
                item: inv,
                listing: lst,
                feeConfigs: workspace.platformFeeConfigs,
                currencyContext: currencyCtx,
              });
              if (!evaluated.skippedReason && evaluated.proposedPrice > 0) {
                const hasDiff = Math.abs(evaluated.proposedPrice - lst.listed_price) >= 0.01;
                ruleHint = (
                  <span
                    title={`${rule.name} (${PLATFORM_NAMES[lst.platform]})`}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 tabular-nums whitespace-nowrap"
                  >
                    {isPriceLocked && (
                      <Lock className="h-2.5 w-2.5 text-slate-400" aria-label="Price Locked" />
                    )}
                    <span>
                      {hasDiff
                        ? `Rule: ${formatMoneyOrDash(evaluated.proposedPrice, listingCurrency)}`
                        : `Rule: ${rule.name}`}
                    </span>
                  </span>
                );
              }
            }
          }

          if (!ruleHint && isPriceLocked) {
            ruleHint = (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 whitespace-nowrap">
                <Lock className="h-2.5 w-2.5 text-slate-400" aria-label="Price Locked" />
                <span>Price Locked</span>
              </span>
            );
          }

          return (
            <div className="inline-flex flex-col items-end gap-0.5">
              <div className="inline-flex items-center justify-end gap-1">
                <span className="text-xs font-medium text-slate-500 tabular-nums select-none">
                  {getListingCurrencyPrefix(listingCurrency)}
                </span>
                <CommitNumberInput
                  step="0.01"
                  min={0}
                  value={lst.listed_price}
                  aria-label={`Listed price for ${formatListingTitle(lst, inv)}`}
                  onCommit={(val) => {
                    void handleInlinePriceChange(lst, val);
                  }}
                  className="w-20 rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-right tabular-nums text-sm font-semibold text-slate-900 hover:border-slate-200 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none motion-safe:transition-colors"
                />
                <InlineSavedCheck visible={savedListingId === lst.id} />
              </div>
              {ruleHint}
            </div>
          );
        },
      },
      {
        id: 'fees',
        header: 'Est. Fees',
        accessor: (lst) => {
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          return calculatePlatformFees(
            lst.platform,
            lst.listed_price,
            workspace.platformFeeConfigs,
            {listingCurrency, currencyCtx},
          ).estimatedFees;
        },
        sortable: true,
        align: 'right',
        render: (lst) => {
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          const calc = calculatePlatformFees(
            lst.platform,
            lst.listed_price,
            workspace.platformFeeConfigs,
            {listingCurrency, currencyCtx},
          );
          return (
            <span className="tabular-nums text-xs text-slate-600 whitespace-nowrap">
              {formatMoneyOrDash(calc.estimatedFees, listingCurrency)}
            </span>
          );
        },
      },
      {
        id: 'earnings',
        header: 'Est. Payout',
        accessor: (lst) => {
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          return calculatePlatformFees(
            lst.platform,
            lst.listed_price,
            workspace.platformFeeConfigs,
            {listingCurrency, currencyCtx},
          ).estimatedEarnings;
        },
        sortable: true,
        align: 'right',
        render: (lst) => {
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          const calc = calculatePlatformFees(
            lst.platform,
            lst.listed_price,
            workspace.platformFeeConfigs,
            {listingCurrency, currencyCtx},
          );
          return (
            <span className="tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
              {formatMoneyOrDash(calc.estimatedEarnings, listingCurrency)}
            </span>
          );
        },
      },
    ];

    const renderMobileListingCard = (lst: MarketplaceListing) => {
      const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
      const displayTitle = formatListingTitle(lst, inv);
      const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
      const listingCurrency = normalizeCurrency(
        lst.currency ?? feeCfg?.currency,
        currencyCtx.baseCurrency,
      );
      const calc = calculatePlatformFees(
        lst.platform,
        lst.listed_price,
        workspace.platformFeeConfigs,
        {listingCurrency, currencyCtx},
      );
      const market = inv ? getDisplayMarketPrice(inv, currencyCtx, listingCurrency) : null;
      const lang = normalizeLanguage(inv?.language ?? 'EN');
      const finish = normalizeFinish(inv?.finish);
      const finishLabel =
        finish === 'normal'
          ? 'Non-Foil'
          : finish === 'unknown'
            ? null
            : FINISH_LABELS[finish];
      const meta = [inv?.set_name, inv?.card_number ? `#${inv.card_number}` : null]
        .filter(Boolean)
        .join(' · ');
      const isFailed = lst.status === 'failed' || lst.status === 'error';
      const isExpandedError = expandedListingErrorId === lst.id;
      const isPriceLocked = Boolean(lst.manual_price_override || inv?.manual_price_override);
      let mobileRuleHint: string | null = null;
      if (inv && !inv.manual_price_override && workspace.repricingRules.length > 0) {
        const usdMarket = resolveItemMarketPriceUsd(inv, currencyCtx.fxRates);
        const rule = selectWinningRuleForListing(
          workspace.repricingRules,
          inv,
          lst.platform,
          usdMarket,
        );
        if (rule) {
          const evaluated = evaluateRepricingRuleForItem({
            rule,
            item: inv,
            listing: lst,
            feeConfigs: workspace.platformFeeConfigs,
            currencyContext: currencyCtx,
          });
          if (!evaluated.skippedReason && evaluated.proposedPrice > 0) {
            const hasDiff = Math.abs(evaluated.proposedPrice - lst.listed_price) >= 0.01;
            mobileRuleHint = hasDiff
              ? `Rule: ${formatMoneyOrDash(evaluated.proposedPrice, listingCurrency)}`
              : `Rule: ${rule.name}`;
          }
        }
      }
      const pricingHint = mobileRuleHint ?? (isPriceLocked ? 'Price Locked' : null);
      const statusLabel = lst.status.replace('_', ' ');
      const statusClass = isFailed
        ? 'border-red-200 bg-red-50 text-red-700'
        : lst.status === 'active'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
          : lst.status === 'pending'
            ? 'border-amber-200 bg-amber-50 text-amber-800'
            : 'border-slate-200 bg-slate-50 text-slate-600';
      const pillClass =
        'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none whitespace-nowrap';

      return (
        <div className="flex items-start gap-3 p-3.5">
          <CompactCardThumb
            src={inv ? resolveInventoryThumbnailUrl(inv) : null}
            catalogImageUrl={inv?.catalog_image_url ?? lst.inventory_catalog_image_url ?? null}
            listingImageUrl={inv?.image_url ?? lst.inventory_image_url ?? null}
            watermarkedImageUrl={
              inv?.watermarked_image_url ?? lst.inventory_watermarked_image_url ?? null
            }
            scanImageUrl={inv?.scan_image_url ?? lst.inventory_scan_image_url ?? null}
            title={displayTitle}
            category={inv?.category ?? 'Card'}
          />

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 truncate text-sm font-semibold leading-snug text-slate-900">
                {displayTitle}
              </div>
              {mobileEditingPriceId === lst.id ? (
                <div
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-emerald-300 bg-white px-1.5 py-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-[11px] font-medium tabular-nums text-slate-500">
                    {getListingCurrencyPrefix(listingCurrency)}
                  </span>
                  <CommitNumberInput
                    step="0.01"
                    min={0}
                    value={lst.listed_price}
                    aria-label={`Listed price for ${displayTitle}`}
                    onCommit={(val) => {
                      setMobileEditingPriceId(null);
                      void handleInlinePriceChange(lst, val);
                    }}
                    inputMode="decimal"
                    className="w-24 min-w-[88px] bg-transparent px-0 py-0 text-right text-base sm:text-sm font-semibold tabular-nums text-slate-900 focus:outline-none"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMobileEditingPriceId(lst.id);
                  }}
                  aria-label={`Edit listed price for ${displayTitle}`}
                  className="-my-2 inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md px-1.5 py-2 text-sm font-semibold tabular-nums text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  {formatMoneyOrDash(lst.listed_price, listingCurrency)}
                  <InlineSavedCheck visible={savedListingId === lst.id} />
                </button>
              )}
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-slate-500">
              {meta && <span className="truncate tabular-nums">{meta}</span>}
              <span className={`${pillClass} border-slate-200 bg-slate-50 text-slate-700`}>
                {PLATFORM_NAMES[lst.platform]}
              </span>
              <button
                type="button"
                title={isFailed ? lst.last_error ?? 'Listing failed' : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  if (isFailed) {
                    showToast(
                      lst.last_error ?? 'Listing failed. Open the listing for details.',
                      'error',
                    );
                  }
                }}
                className={`${pillClass} ${statusClass} ${isFailed ? 'min-h-[44px] sm:min-h-[32px] relative cursor-pointer px-2 hover:brightness-95' : 'min-h-[44px] sm:min-h-[32px] cursor-default px-2'}`}
              >
                <span className="capitalize">{statusLabel}</span>
              </button>
              <span className="truncate text-slate-500">
                {[inv?.condition, finishLabel, getLanguageShortBadge(lang)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>

            {isFailed && (
              <div className="rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-2 text-[11px] text-red-700">
                <p className={isExpandedError ? 'whitespace-pre-wrap break-words' : 'line-clamp-2'}>
                  {lst.last_error ?? 'Listing failed. Open details to see more.'}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedListingErrorId((prev) => (prev === lst.id ? null : lst.id));
                    }}
                    aria-expanded={isExpandedError}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-red-200 bg-white px-3 text-[11px] font-semibold text-red-700"
                  >
                    {isExpandedError ? 'Hide details' : 'Details'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void retryFailedListing(lst);
                    }}
                    disabled={retryingListingId === lst.id}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-[11px] font-semibold text-emerald-800 disabled:opacity-50"
                  >
                    {retryingListingId === lst.id ? 'Retrying...' : 'Retry'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
              {pricingHint && (
                <span
                  title={pricingHint}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-slate-500"
                >
                  {isPriceLocked && <Lock className="h-3 w-3 shrink-0 text-slate-400" />}
                  <span>{pricingHint}</span>
                </span>
              )}
              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-slate-200 bg-white px-1.5 py-0.5 font-semibold tabular-nums text-slate-700">
                ×{Math.max(0, lst.listed_quantity)}
              </span>
              <span className="font-medium tabular-nums text-emerald-700 whitespace-nowrap">
                Payout {formatMoneyOrDash(calc.estimatedEarnings, listingCurrency)}
              </span>
              <span className="tabular-nums text-slate-500 whitespace-nowrap">
                Fees {formatMoneyOrDash(calc.estimatedFees, listingCurrency)}
              </span>
              {market?.formatted && (
                <span className="tabular-nums text-slate-500 whitespace-nowrap">
                  Market {market.formatted}
                </span>
              )}
            </div>
          </div>
        </div>
      );
    };

    const listingFilters: DataTableFilterDef<MarketplaceListing>[] = [
      {
        id: 'platform',
        label: 'Channel',
        allLabel: 'Channels',
        options: [
          {value: 'ebay', label: 'eBay'},
          {value: 'shopify', label: 'Shopify'},
          {value: 'wix', label: 'Wix'},
          {value: 'square', label: 'Square'},
        ],
        predicate: (row, val) => row.platform === val,
      },
      {
        id: 'status',
        label: 'Status',
        allLabel: 'Statuses',
        options: [
          {value: 'active', label: 'Active'},
          {value: 'pending', label: 'Pending'},
          {value: 'draft', label: 'Draft'},
          {value: 'paused', label: 'Paused'},
          {value: 'sold_out', label: 'Sold Out'},
          {value: 'failed', label: 'Failed'},
          {value: 'error', label: 'Error'},
        ],
        predicate: (row, val) => row.status === val,
      },
      {
        id: 'language',
        label: 'Languages',
        allLabel: 'Languages',
        options: CARD_LANGUAGE_OPTIONS,
        predicate: (row, val) => {
          const inv = workspace.inventoryItems.find((i) => i.id === row.inventory_item_id);
          return normalizeLanguage(inv?.language ?? 'EN') === val;
        },
      },
    ];

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="tablist"
              aria-label="Listings view"
              className="relative grid grid-cols-2 rounded-full bg-slate-100 p-1"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-full bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                style={{transform: `translateX(${listingsTab === 'active' ? 0 : 100}%)`}}
              />
              <button
                type="button"
                role="tab"
                aria-selected={listingsTab === 'active'}
                onClick={() => setListingsTab('active')}
                className={`relative z-10 min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                  listingsTab === 'active'
                    ? 'text-slate-900'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Active Listings ({workspace.marketplaceListings.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={listingsTab === 'templates'}
                onClick={() => setListingsTab('templates')}
                className={`relative z-10 min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                  listingsTab === 'templates'
                    ? 'text-slate-900'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Templates ({workspace.listingTemplates.length})
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {listingsTab === 'active' && (
              <>
                {onOpenPublicBinder && (
                  <button
                    type="button"
                    onClick={onOpenPublicBinder}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>Share Trade Binder</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate?.('listings_new')}
                  disabled={workspace.inventoryItems.every((i) => i.quantity <= 0)}
                  title={
                    workspace.inventoryItems.every((i) => i.quantity <= 0)
                      ? 'Add in-stock inventory cards first to create a listing'
                      : undefined
                  }
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create Listing</span>
                </button>
              </>
            )}
          </div>
        </div>

        {listingsTab === 'templates' ? (
          <ListingTemplatesTab
            orgId={workspace.organization.id}
            templates={workspace.listingTemplates}
            inventoryItems={workspace.inventoryItems}
            feeConfigs={workspace.platformFeeConfigs}
            onSaveTemplate={onSaveTemplate}
            onDeleteTemplate={onDeleteTemplate}
            onSetDefaultTemplate={onSetDefaultTemplate}
          />
        ) : (
          <DataTable
            rows={workspace.marketplaceListings}
            rowKey={(l) => l.id}
            columns={listingColumns}
            storageKey="deckledger_listings_table_v1"
            onDensityChange={setListingDensity}
            filters={listingFilters}
            filterLayout="sidebar"
            defaultSideFiltersCollapsed={true}
            itemLabel="listings"
            renderMobileCard={(lst) => renderMobileListingCard(lst)}
            searchPlaceholder="Search listings by card name, listing ID, or channel..."
            searchAccessor={(lst) => {
              const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
              return `${lst.rendered_title ?? ''} ${inv?.title ?? ''} ${inv?.sku ?? ''} ${lst.external_listing_id ?? ''} ${PLATFORM_NAMES[lst.platform]}`;
            }}
            defaultSort={{columnId: 'price', direction: 'desc'}}
            emptyTitle="No live listings yet"
            emptyDescription={
              workspace.inventoryItems.every((i) => i.quantity <= 0)
                ? 'Add in-stock cards to your inventory first, then click Create Listing to publish singles to eBay, Shopify, Wix, or Square.'
                : 'Click Create Listing to publish in-stock singles to eBay, Shopify, Wix, or Square.'
            }
          />
        )}

        <CardImageLightboxModal
          target={lightboxTarget}
          onClose={() => setLightboxTarget(null)}
        />
      </div>
    );
  }

  if (view === 'orders') {
    return (
      <OrdersPickListView
        workspace={workspace}
        initialStatusFilter={initialOrderStatusFilter}
        onStatusFilterConsumed={onOrderStatusFilterConsumed}
        onSimulateOrder={onSimulateOrder}
        onUpdateOrderStatus={onUpdateOrderStatus}
        onBulkUpdateOrders={onBulkUpdateOrders}
        onUpdateOrderTracking={onUpdateOrderTracking}
        onUpdateOrderShippingCost={onUpdateOrderShippingCost}
        onImportTcgplayerOrders={onImportTcgplayerOrders}
        onLinkTcgplayerSku={onLinkTcgplayerSku}
        onReassignItemLocation={onReassignItemLocation}
      />
    );
  }

  if (view === 'price_rules') {
    return (
      <PriceRulesView
        workspace={workspace}
        categories={categories}
        onUpdateFeeConfig={onUpdateFeeConfig}
        onSaveRepricingRule={onSaveRepricingRule}
        onDeleteRepricingRule={onDeleteRepricingRule}
        onRunRepricing={onRunRepricing}
        onApproveProposal={onApproveProposal}
        onRejectProposal={onRejectProposal}
        onClearManualOverride={onClearManualOverride}
        onSavePriceRule={onSavePriceRule}
        onDeletePriceRule={onDeletePriceRule}
        onEvaluatePriceRules={onEvaluatePriceRules}
        onOpenMarketplaces={onOpenMarketplaces}
        onOpenActionCenterPricing={onOpenActionCenterPricing}
      />
    );
  }

  // Marketplaces View
  const failedSyncJobs = workspace.syncQueue.filter((q) => q.status === 'dead_letter');

  const syncColumns: DataTableColumn<MarketplaceSyncQueueItem>[] = [
    {
      id: 'channel',
      header: 'Channel & Update',
      accessor: (j) => `${PLATFORM_NAMES[j.platform]} ${OPERATION_LABELS[j.operation]}`,
      sortable: true,
      render: (j) => {
        const plainError = humanizeSyncError(j.platform, j.last_error);
        return (
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <MarketplaceLogo platform={j.platform} size="sm" />
              <span>
                {PLATFORM_NAMES[j.platform]} · {OPERATION_LABELS[j.operation]}
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              <span>Item Ref: {String(j.payload?.sku ?? 'N/A')}</span>
              {plainError && (
                <span className="text-red-700">
                  {' '}
                  · {plainError}
                  {j.last_error && (
                    <span
                      title={j.last_error}
                      className="ml-1.5 inline-block cursor-help underline decoration-dotted text-slate-500"
                    >
                      Details
                    </span>
                  )}
                </span>
              )}
            </div>
          </div>
        );
      },
    },
    {
      id: 'status',
      header: 'Status',
      accessor: (j) => SYNC_STATUS_LABELS[j.status],
      sortable: true,
      render: (j) => {
        const isFailed = j.status === 'dead_letter';
        return (
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${
              isFailed
                ? 'bg-red-50 text-red-700 border border-red-200'
                : j.status === 'succeeded'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
            }`}
          >
            {SYNC_STATUS_LABELS[j.status]}
          </span>
        );
      },
    },
    {
      id: 'attempts',
      header: 'Attempts',
      accessor: (j) => j.attempts,
      sortable: true,
      align: 'right',
      render: (j) => (
        <span className="tabular-nums text-xs text-slate-600 whitespace-nowrap">
          {j.attempts} / {j.max_attempts}
        </span>
      ),
    },
    {
      id: 'action',
      header: 'Action',
      align: 'right',
      render: (j) => {
        const canRetry = j.status === 'dead_letter' || j.status === 'retrying';
        if (!canRetry) {
          return <span className="text-xs text-slate-500">—</span>;
        }
        return (
          <button
            type="button"
            disabled={retryingJobId === j.id}
            onClick={async () => {
              setRetryingJobId(j.id);
              try {
                await onRetrySyncJob(j.id);
                showToast(
                  `Queued a fresh sync retry for ${PLATFORM_NAMES[j.platform]}.`,
                  'success',
                );
              } catch (err) {
                showToast(
                  `Could not retry ${PLATFORM_NAMES[j.platform]} sync`,
                  'error',
                  err instanceof Error ? err.message : 'Please try again.',
                );
              } finally {
                setRetryingJobId(null);
              }
            }}
            className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
          >
            {retryingJobId === j.id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            <span>{retryingJobId === j.id ? 'Retrying...' : 'Retry Sync'}</span>
          </button>
        );
      },
    },
  ];

  const syncFilters: DataTableFilterDef<MarketplaceSyncQueueItem>[] = [
    {
      id: 'platform',
      label: 'Channels',
      options: [
        {value: 'ebay', label: 'eBay'},
        {value: 'shopify', label: 'Shopify'},
        {value: 'wix', label: 'Wix'},
        {value: 'square', label: 'Square'},
        {value: 'mana_pool', label: 'Mana Pool'},
        {value: 'woocommerce', label: 'WooCommerce'},
        {value: 'tcgplayer', label: 'TCGplayer'},
        {value: 'cardmarket', label: 'Cardmarket'},
      ],
      predicate: (row, val) => row.platform === val,
    },
    {
      id: 'status',
      label: 'Statuses',
      options: [
        {value: 'dead_letter', label: 'Needs Attention (Retry Failed)'},
        {value: 'retrying', label: 'Retrying'},
        {value: 'queued', label: 'Waiting'},
        {value: 'succeeded', label: 'Synced'},
      ],
      predicate: (row, val) => row.status === val,
    },
  ];

  if (settingsConnection) {
    return (
      <MarketplaceSettingsDrawer
        open={Boolean(settingsConnection)}
        orgId={workspace.organization.id}
        connection={settingsConnection}
        templates={workspace.listingTemplates}
        inventoryItems={workspace.inventoryItems}
        listings={workspace.marketplaceListings}
        repricingRules={workspace.repricingRules}
        onClose={() => setSettingsConnection(null)}
        onReconnect={(platform) => {
          void onConnectOAuth(
            platform,
            platform === 'shopify'
              ? (settingsConnection.external_store_id ?? undefined)
              : undefined,
          ).catch((err) => {
            showToast(
              `Could not reconnect ${PLATFORM_NAMES[platform]}`,
              'error',
              err instanceof Error ? err.message : 'Please try again.',
            );
          });
        }}
        onOpenPriceRules={onOpenPriceRules}
        onSaveRepricingRule={onSaveRepricingRule}
        onDeleteRepricingRule={onDeleteRepricingRule}
        feeConfig={ensureAllPlatformFeeConfigs(
          workspace.organization.id,
          workspace.platformFeeConfigs,
          normalizeCurrency(workspace.organization.base_currency ?? workspace.organization.currency, 'USD'),
        ).find((f) => f.platform === settingsConnection.platform)}
        onUpdateFeeConfig={onUpdateFeeConfig}
        onSave={async (conn, settings) => {
          await onSaveConnectionSettings(conn, settings);
          showToast(`${PLATFORM_NAMES[conn.platform]} settings saved.`, 'success');
        }}
        onSaveTemplate={onSaveTemplate}
        onDeleteTemplate={onDeleteTemplate}
        onSetDefaultTemplate={onSetDefaultTemplate}
        onNotify={(msg, tone) => showToast(msg, tone)}
      />
    );
  }

  return (
    <div className="space-y-5">
      <PersistentFailureBanner
        failures={persistentFailures.filter((failure) =>
          failure.key.startsWith('listing-retry:'),
        )}
        onDismiss={dismissPersistentFailure}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_1px_8px_-4px_rgba(15,23,42,0.05)]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Sales Channels &amp; Connections
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Connect your 8 supported marketplaces (eBay, Shopify, Square, Wix, Mana Pool, WooCommerce, TCGplayer, and Cardmarket) to sync inventory and orders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenTemplatesFromMarketplaces}
            className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Listing Templates</span>
          </button>
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerifyAll()}
            className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
            <span>{verifying ? 'Checking...' : 'Check Connections'}</span>
          </button>
        </div>
      </div>

      {failedSyncJobs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5 text-xs text-red-900 leading-relaxed">
            <ShieldAlert className="h-4 w-4 text-red-600 shrink-0" />
            <span>
              <strong className="font-semibold">
                {failedSyncJobs.length} channel sync update(s) need attention
              </strong>{' '}
              after 5 automatic retry attempts. Click Retry Sync to send the stock update again.
            </span>
          </div>
          <button
            type="button"
            disabled={retryingJobId !== null}
            onClick={async () => {
              if (failedSyncJobs[0]) {
                setRetryingJobId(failedSyncJobs[0].id);
                try {
                  await onRetrySyncJob(failedSyncJobs[0].id);
                  showToast('Queued sync retry for failed channel update.', 'success');
                } catch (err) {
                  showToast(
                    'Could not retry failed channel update',
                    'error',
                    err instanceof Error ? err.message : 'Please try again.',
                  );
                } finally {
                  setRetryingJobId(null);
                }
              }
            }}
            className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1 rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            {retryingJobId !== null ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            <span>{retryingJobId !== null ? 'Retrying...' : 'Retry Sync'}</span>
          </button>
        </div>
      )}

      <div
        role="group"
        aria-label="Filter channels by connection status"
        className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1"
      >
        {(
          [
            {id: 'all', label: 'All'},
            {id: 'connected', label: 'Connected'},
            {id: 'needs_attention', label: 'Needs Attention'},
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={channelStatusFilter === opt.id}
            onClick={() => setChannelStatusFilter(opt.id)}
            className={`inline-flex min-h-[44px] items-center whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold motion-safe:transition-colors sm:min-h-[34px] ${
              channelStatusFilter === opt.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div ref={menuContainerRef} className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
        {(
          [
            'ebay',
            'shopify',
            'square',
            'wix',
            'mana_pool',
            'woocommerce',
            'tcgplayer',
            'cardmarket',
          ] as MarketplacePlatform[]
        ).map((platform) => {
          const conn =
            workspace.marketplaceConnections.find((c) => c.platform === platform) ?? null;
          const isActive = conn?.status === 'connected';
          const health = healthByPlatform[platform];
          const healthIndicatesError = Boolean(
            health &&
              (health.badge === 'Missing Key' ||
                String(health.badge) === 'Auth Error' ||
                /HTTP \d+|expired|invalid/i.test(health.message ?? '')),
          );
          const needsReconnect = Boolean(
            conn && (conn.status === 'error' || healthIndicatesError),
          );
          const isHealthyActive = Boolean(conn && isActive && !needsReconnect);
          if (channelStatusFilter === 'connected' && !isHealthyActive) return null;
          if (channelStatusFilter === 'needs_attention' && !needsReconnect) return null;
          const isCsvChannel =
            (platform === 'tcgplayer' || platform === 'cardmarket') &&
            conn?.mode === 'live' &&
            (conn.settings as {connectionMode?: string} | undefined)?.connectionMode !== 'api';

          let pillLabel = 'Not Connected';
          let pillClass = 'border-slate-200 bg-slate-50 text-slate-600';
          if (conn) {
            if (needsReconnect) {
              pillLabel = 'Needs Reconnect';
              pillClass = 'border-amber-200 bg-amber-50 text-amber-800';
            } else if (isCsvChannel) {
              pillLabel = 'CSV Mode';
              pillClass = 'border-emerald-200 bg-emerald-50 text-emerald-700';
            } else if (conn.mode === 'live') {
              pillLabel = 'Connected';
              pillClass = 'border-emerald-200 bg-emerald-50 text-emerald-700';
            } else {
              pillLabel = 'Practice Mode';
              pillClass = 'border-slate-200 bg-slate-100 text-slate-700';
            }
          }

          const rightStatusLabel = !conn
            ? 'Available'
            : needsReconnect
              ? 'Action Needed'
              : isHealthyActive
                ? 'Active'
                : 'Paused';
          const rightStatusClass = !conn
            ? 'text-slate-400'
            : needsReconnect
              ? 'text-amber-700'
              : isHealthyActive
                ? 'text-emerald-700'
                : 'text-slate-500';

          const platformDescriptions: Record<MarketplacePlatform, string> = {
            ebay: 'Sync trading card listings, quantities, and orders with eBay.',
            shopify: 'Enter your store domain below to connect your Shopify storefront.',
            square: 'Keep POS inventory quantities and in-store orders in sync with Square.',
            wix: 'Publish card inventory and sync order updates with your Wix store.',
            mana_pool: 'Sync TCG singles inventory, pricing, and orders directly via Mana Pool API.',
            woocommerce: 'Publish cards and manage stock on your WordPress WooCommerce storefront.',
            tcgplayer:
              'TCGplayer is not issuing new API keys. Only sellers with an existing legacy TCGplayer API key can sync all orders automatically without CSV exports/imports. Standard accounts use the built-in CSV import/export workflow.',
            cardmarket: 'Export Cardmarket-ready European inventory CSVs or connect Approved API 2.0.',
          };

          const rawTechnicalDetail = health?.message ?? null;
          const showPlainEnglishError = Boolean(conn && needsReconnect);
          const detailsExpanded = Boolean(expandedDetailsByPlatform[platform]);
          const capabilityTag = PLATFORM_TAGS[platform];

          return (
            <div
              key={conn?.id ?? platform}
              className="flex flex-col h-full rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:border-slate-300/90 motion-safe:transition-colors duration-200"
            >
              <div className="flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <MarketplaceLogo platform={platform} size="md" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">
                          {PLATFORM_NAMES[platform]}
                        </h3>
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${pillClass}`}
                        >
                          {pillLabel}
                        </span>
                        {capabilityTag && (
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500 whitespace-nowrap">
                            {capabilityTag}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {conn
                          ? needsReconnect
                            ? `${conn.account_label} · Reconnect Required`
                            : `${conn.account_label} · ${conn.mode === 'live' ? 'Live Sync' : 'Practice Mode'}`
                          : 'Ready to connect'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold ${rightStatusClass}`}
                  >
                    {isHealthyActive && (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    {rightStatusLabel}
                  </span>
                </div>

                {!conn && (
                  <p className="mt-3 text-xs text-slate-500 leading-relaxed">
                    {platformDescriptions[platform]}
                  </p>
                )}

                {showPlainEnglishError && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                    <div className="flex items-start justify-between gap-2">
                      <span className="leading-relaxed">
                        Connection expired or needs attention. Reconnect to resume syncing.
                      </span>
                      {rawTechnicalDetail && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDetailsByPlatform((prev) => ({
                              ...prev,
                              [platform]: !prev[platform],
                            }))
                          }
                          className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-amber-800 hover:underline"
                        >
                          <span>View details</span>
                          {detailsExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                    {detailsExpanded && rawTechnicalDetail && (
                      <div className="mt-1.5 pt-1.5 border-t border-amber-200/80 text-[11px] text-amber-800/90 break-words">
                        {rawTechnicalDetail}
                      </div>
                    )}
                  </div>
                )}

                {conn && !needsReconnect && health?.message && conn.mode === 'live' && (
                  <p className="mt-3 text-xs text-slate-500 leading-relaxed">{health.message}</p>
                )}

                {platform === 'shopify' && (
                  <div className="mt-3">
                    <input
                      type="text"
                      value={shopifyDomainInput}
                      onChange={(e) => setShopifyDomainInput(e.target.value)}
                      placeholder="your-store.myshopify.com (for live connection)"
                      className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none motion-safe:transition-colors"
                    />
                  </div>
                )}

                {(() => {
                  const baseCurr = getOrgCurrencyContext(workspace.organization).baseCurrency;
                  const feeCfg = ensureAllPlatformFeeConfigs(
                    workspace.organization.id,
                    workspace.platformFeeConfigs,
                    baseCurr,
                  ).find((f) => f.platform === platform);
                  if (!feeCfg) return null;
                  const channelCurr = normalizeCurrency(feeCfg.currency, baseCurr);
                  const percentLabel = `${Number(feeCfg.percent_fee.toFixed(2))}%`;
                  const fixedLabel = formatMoneyOrDash(feeCfg.fixed_fee, channelCurr);
                  const isFeesOpen = Boolean(expandedFeesByPlatform[platform]);
                  return (
                    <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/60">
                      <button
                        type="button"
                        aria-expanded={isFeesOpen}
                        onClick={() =>
                          setExpandedFeesByPlatform((prev) => ({
                            ...prev,
                            [platform]: !prev[platform],
                          }))
                        }
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs text-slate-600 hover:bg-white/70 motion-safe:transition-colors sm:min-h-[36px]"
                      >
                        <span className="min-w-0 truncate tabular-nums">
                          <span className="font-semibold text-slate-700">Fees:</span>{' '}
                          {percentLabel} + {fixedLabel}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          Edit
                          {isFeesOpen ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </span>
                      </button>
                      {isFeesOpen && (
                        <div className="border-t border-slate-200/70 px-3 py-2.5">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <label className="block text-[11px] text-slate-500">
                              <span>Currency</span>
                              <select
                                value={channelCurr}
                                onChange={(e) =>
                                  void onUpdateFeeConfig({
                                    ...feeCfg,
                                    currency: e.target.value as SupportedCurrency,
                                  })
                                }
                                aria-label={`${PLATFORM_NAMES[platform]} currency`}
                                className="mt-0.5 min-h-[44px] w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900 sm:min-h-[32px]"
                              >
                                {SUPPORTED_CURRENCIES.map((code) => (
                                  <option key={code} value={code}>
                                    {code}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="block text-[11px] text-slate-500">
                              <span>Percent (%)</span>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min={0}
                                key={`${platform}-pct-${feeCfg.percent_fee}`}
                                defaultValue={feeCfg.percent_fee}
                                onBlur={(e) => {
                                  const parsed = Math.max(0, Number.parseFloat(e.target.value) || 0);
                                  if (Math.abs(parsed - feeCfg.percent_fee) >= 0.001) {
                                    void onUpdateFeeConfig({
                                      ...feeCfg,
                                      percent_fee: parsed,
                                    });
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.currentTarget.blur();
                                  }
                                }}
                                aria-label={`${PLATFORM_NAMES[platform]} percent fee`}
                                className="mt-0.5 min-h-[44px] w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums text-xs text-slate-900 sm:min-h-[32px]"
                              />
                            </label>
                            <label className="block text-[11px] text-slate-500">
                              <span>Fixed ({channelCurr})</span>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min={0}
                                key={`${platform}-fix-${feeCfg.fixed_fee}`}
                                defaultValue={feeCfg.fixed_fee}
                                onBlur={(e) => {
                                  const parsed = Math.max(0, Number.parseFloat(e.target.value) || 0);
                                  if (Math.abs(parsed - feeCfg.fixed_fee) >= 0.001) {
                                    void onUpdateFeeConfig({
                                      ...feeCfg,
                                      fixed_fee: parsed,
                                    });
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.currentTarget.blur();
                                  }
                                }}
                                aria-label={`${PLATFORM_NAMES[platform]} fixed fee`}
                                className="mt-0.5 min-h-[44px] w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums text-xs text-slate-900 sm:min-h-[32px]"
                              />
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="mt-auto pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  {conn ? (
                    <>
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSettingsConnection(conn)}
                          className="inline-flex min-h-[44px] sm:min-h-[38px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
                        >
                          <Settings className="h-3.5 w-3.5" />
                          <span>Settings</span>
                        </button>

                        {needsReconnect && (
                          <button
                            type="button"
                            disabled={channelActionBusyKey === `connect:${platform}`}
                            onClick={() => {
                              if (
                                platform === 'mana_pool' ||
                                platform === 'woocommerce' ||
                                platform === 'tcgplayer' ||
                                platform === 'cardmarket'
                              ) {
                                setConnectModalPlatform(platform);
                                return;
                              }
                              const resolvedShop =
                                platform === 'shopify'
                                  ? shopifyDomainInput.trim() || conn.external_store_id || undefined
                                  : undefined;
                              if (platform === 'shopify' && !resolvedShop) {
                                showToast(
                                  'Enter your your-store.myshopify.com domain first.',
                                  'info',
                                );
                                return;
                              }
                              void runChannelAction(
                                `connect:${platform}`,
                                () => onConnectOAuth(platform, resolvedShop),
                                `Could not reconnect ${PLATFORM_NAMES[platform]}`,
                              );
                            }}
                            className="inline-flex min-h-[44px] sm:min-h-[38px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
                          >
                            {channelActionBusyKey === `connect:${platform}` && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            )}
                            {channelActionBusyKey === `connect:${platform}`
                              ? 'Reconnecting...'
                              : `Reconnect ${PLATFORM_NAMES[platform]}`}
                          </button>
                        )}
                      </div>

                      <div className="relative">
                        <button
                          type="button"
                          aria-label={`${PLATFORM_NAMES[platform]} actions`}
                          aria-expanded={openMenuPlatform === platform}
                          onClick={() =>
                            setOpenMenuPlatform((prev) => (prev === platform ? null : platform))
                          }
                          className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 motion-safe:transition-colors"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>

                        {openMenuPlatform === platform && (
                          <div
                            role="menu"
                            className="absolute right-0 bottom-full mb-1.5 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-20"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuPlatform(null);
                                void handleVerifyAll(platform);
                              }}
                              className="flex w-full min-h-[40px] items-center rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Check Status
                            </button>
                            {(platform === 'tcgplayer' || platform === 'cardmarket') && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuPlatform(null);
                                  const csv =
                                    platform === 'tcgplayer'
                                      ? buildTcgplayerInventoryCsv(workspace.inventoryItems)
                                      : buildCardmarketInventoryCsv(workspace.inventoryItems);
                                  downloadCsvFile(
                                    `deckledger-${platform}-inventory.csv`,
                                    csv,
                                  );
                                  showToast(
                                    `Exported ${PLATFORM_NAMES[platform]} inventory CSV.`,
                                    'success',
                                  );
                                }}
                                className="flex w-full min-h-[40px] items-center rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Export Inventory CSV
                              </button>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              disabled={channelActionBusyKey === `toggle:${platform}`}
                              onClick={() => {
                                setOpenMenuPlatform(null);
                                void runChannelAction(
                                  `toggle:${platform}`,
                                  () => onToggleConnection(conn),
                                  `Could not ${isActive ? 'pause' : 'resume'} ${PLATFORM_NAMES[platform]}`,
                                  `${PLATFORM_NAMES[platform]} ${isActive ? 'paused' : 'resumed'}.`,
                                );
                              }}
                              className="flex w-full min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {channelActionBusyKey === `toggle:${platform}` && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              )}
                              {isActive ? 'Pause Channel' : 'Resume Channel'}
                            </button>
                            <div className="my-1 border-t border-slate-100" />
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuPlatform(null);
                                setPendingDisconnect(conn);
                              }}
                              className="flex w-full min-h-[40px] items-center rounded-lg px-3 py-1.5 text-left text-xs font-semibold text-red-700 hover:bg-red-50"
                            >
                              Disconnect / Remove
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={channelActionBusyKey === `add:${platform}`}
                        onClick={() => {
                          void runChannelAction(
                            `add:${platform}`,
                            () => onAddConnection(platform),
                            `Could not add ${PLATFORM_NAMES[platform]} in Practice Mode`,
                            `${PLATFORM_NAMES[platform]} added in Practice Mode.`,
                          );
                        }}
                        className="inline-flex min-h-[44px] sm:min-h-[38px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
                      >
                        {channelActionBusyKey === `add:${platform}` && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        {channelActionBusyKey === `add:${platform}`
                          ? 'Adding...'
                          : 'Add Practice Mode'}
                      </button>
                      <button
                        type="button"
                        disabled={channelActionBusyKey === `connect:${platform}`}
                        onClick={() => {
                          if (
                            platform === 'mana_pool' ||
                            platform === 'woocommerce' ||
                            platform === 'tcgplayer' ||
                            platform === 'cardmarket'
                          ) {
                            setConnectModalPlatform(platform);
                            return;
                          }
                          if (platform === 'shopify' && !shopifyDomainInput.trim()) {
                            showToast('Enter your your-store.myshopify.com domain first.', 'info');
                            return;
                          }
                          void runChannelAction(
                            `connect:${platform}`,
                            () =>
                              onConnectOAuth(
                                platform,
                                platform === 'shopify' ? shopifyDomainInput.trim() : undefined,
                              ),
                            `Could not connect ${PLATFORM_NAMES[platform]}`,
                          );
                        }}
                        className="inline-flex min-h-[44px] sm:min-h-[38px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
                      >
                        {channelActionBusyKey === `connect:${platform}` && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        {channelActionBusyKey === `connect:${platform}`
                          ? 'Connecting...'
                          : `Connect ${PLATFORM_NAMES[platform]}`}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Channel Sync Queue */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Channel Sync Queue ({workspace.syncQueue.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatic stock updates across your storefronts with smart retries if a channel is busy.
            </p>
          </div>
          {failedSyncJobs.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 whitespace-nowrap">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{failedSyncJobs.length} Needs Attention</span>
            </span>
          )}
        </div>

        <DataTable
          rows={workspace.syncQueue}
          rowKey={(j) => j.id}
          columns={syncColumns}
          filters={syncFilters}
          searchPlaceholder="Search channel, card, or error..."
          searchAccessor={(j) =>
            `${PLATFORM_NAMES[j.platform]} ${OPERATION_LABELS[j.operation]} ${String(j.payload?.sku ?? '')} ${j.last_error ?? ''} ${SYNC_STATUS_LABELS[j.status]}`
          }
          emptyTitle="All channels in sync"
          emptyDescription="Every quantity and price update across your connected storefronts is up to date."
        />
      </div>

      <MarketplaceConnectModal
        open={Boolean(connectModalPlatform)}
        platform={connectModalPlatform}
        onClose={() => setConnectModalPlatform(null)}
        onSubmit={async (payload) => {
          if (!onConnectCredentials) return;
          await onConnectCredentials(payload);
          showToast(`${PLATFORM_NAMES[payload.platform]} connected.`, 'success');
        }}
      />

      {pendingDisconnect && (
        <Modal
          onClose={() => {
            if (!disconnecting) setPendingDisconnect(null);
          }}
          title={`Disconnect ${PLATFORM_NAMES[pendingDisconnect.platform]}?`}
          subtitle="Existing listings stay in DeckLedger, but automatic stock and price sync for this channel will stop."
          maxWidth="max-w-md"
          closeOnBackdrop={!disconnecting}
          footer={
            <>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => setPendingDisconnect(null)}
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={async () => {
                  const conn = pendingDisconnect;
                  setDisconnecting(true);
                  try {
                    await onRemoveConnection(conn);
                    showToast(`${PLATFORM_NAMES[conn.platform]} disconnected.`, 'info');
                    setPendingDisconnect(null);
                  } catch (err) {
                    showToast(
                      `Could not disconnect ${PLATFORM_NAMES[conn.platform]}`,
                      'error',
                      err instanceof Error ? err.message : 'Please try again.',
                    );
                  } finally {
                    setDisconnecting(false);
                  }
                }}
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {disconnecting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {disconnecting ? 'Disconnecting...' : 'Disconnect channel'}
              </button>
            </>
          }
        >
          <p className="text-sm leading-relaxed text-slate-600">
            Disconnecting <strong className="text-slate-900">{PLATFORM_NAMES[pendingDisconnect.platform]}</strong>{' '}
            removes its saved credentials and sync connection. You can reconnect the channel later.
          </p>
        </Modal>
      )}
    </div>
  );
}
