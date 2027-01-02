import {
  AlertTriangle,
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
  ShieldAlert,
  X,
} from 'lucide-react';
import {Fragment, useEffect, useMemo, useRef, useState} from 'react';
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
import {PageHeaderCard} from '@/src/components/ui/PageHeaderCard';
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
  onSyncChannelNow?: (platform: MarketplacePlatform) => Promise<void>;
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

const MARKETPLACE_PLATFORMS: MarketplacePlatform[] = [
  'ebay',
  'shopify',
  'square',
  'wix',
  'mana_pool',
  'woocommerce',
  'tcgplayer',
  'cardmarket',
];

function formatSyncedAgo(value: string | null | undefined): string {
  if (!value) return 'Not synced yet';
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return 'Not synced yet';
  const diffMs = Math.max(0, Date.now() - then);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'Synced just now';
  if (minutes < 60) return `Synced ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Synced ${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `Synced ${days}d ago`;
  return `Synced ${new Date(value).toLocaleDateString()}`;
}

function isGenericApiMessage(message: string | null | undefined): boolean {
  return Boolean(message && /^verified\b/i.test(message.trim()));
}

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
  onSyncChannelNow,
  onSaveTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
  onSavePriceRule,
  onDeletePriceRule,
  onEvaluatePriceRules,
}: SellingViewsProps) {
  const {showToast, pushToast} = useToast();
  const {failures: persistentFailures, dismiss: dismissPersistentFailure} =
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
    'all' | 'connected' | 'needs_attention' | 'available'
  >('all');
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const [savedListingId, setSavedListingId] = useState<string | null>(null);
  const [mobileEditingPriceId, setMobileEditingPriceId] = useState<string | null>(null);
  const [expandedListingErrorId, setExpandedListingErrorId] = useState<string | null>(null);
  const [retryingListingId, setRetryingListingId] = useState<string | null>(null);
  const [listingDensity, setListingDensity] = useState<TableDensity>('comfortable');
  const [lightboxTarget, setLightboxTarget] = useState<LightboxImageTarget | null>(null);
  const [listingDetailId, setListingDetailId] = useState<string | null>(null);

  useEffect(() => {
    if (!listingDetailId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setListingDetailId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [listingDetailId]);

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

    const stripListingConditionSuffix = (value: string): string =>
      value
        .replace(
          /\s*\((?:[^)]*\b(?:nm|mint|near[ _-]?mint|lp|lightly played|mp|moderately played|hp|heavily played|dmg|damaged|normal|foil|holo|non-foil|reverse holo|etched)\b[^)]*)\)\s*$/i,
          '',
        )
        .trim();

    const formatListingTitle = (lst: MarketplaceListing, inv?: InventoryItem): string => {
      // Condition/finish already appear in the subtitle, so do not repeat them in the title.
      if (!inv) return stripListingConditionSuffix(lst.rendered_title || 'Listing') || 'Listing';
      const setPart = inv.set_name ? ` — ${inv.set_name}` : '';
      const numPart = inv.card_number ? ` #${inv.card_number}` : '';
      return `${stripListingConditionSuffix(inv.title)}${setPart}${numPart}`;
    };

    const isPriceSetByPricingRule = (
      inv: InventoryItem,
      lst: MarketplaceListing,
    ): boolean => {
      if (inv.manual_price_override || lst.manual_price_override) return false;
      if (workspace.repricingRules.length === 0) return inv.is_bulk;
      const usdMarket = resolveItemMarketPriceUsd(inv, currencyCtx.fxRates);
      const rule = selectWinningRuleForListing(
        workspace.repricingRules,
        inv,
        lst.platform,
        usdMarket,
      );
      if (!rule) return inv.is_bulk;
      const evaluated = evaluateRepricingRuleForItem({
        rule,
        item: inv,
        listing: lst,
        feeConfigs: workspace.platformFeeConfigs,
        currencyContext: currencyCtx,
      });
      if (evaluated.skippedReason || evaluated.proposedPrice <= 0) return inv.is_bulk;
      const priceMatches =
        Math.abs(evaluated.proposedPrice - lst.listed_price) <=
        Math.max(0.02, lst.listed_price * 0.01);
      const ruleIsFloorRule =
        evaluated.guardrail === 'floor' ||
        (typeof rule.floor_price === 'number' && rule.floor_price > 0) ||
        /floor|bulk|penny/i.test(rule.name ?? '');
      return priceMatches && (ruleIsFloorRule || inv.is_bulk);
    };

    const getListingViewUrl = (lst: MarketplaceListing): string | null => {
      const extId = lst.external_listing_id?.trim();
      if (!extId) return null;
      if (/^https?:\/\//i.test(extId)) return extId;
      const conn = workspace.marketplaceConnections.find(
        (c) => c.id === lst.connection_id || c.platform === lst.platform,
      );
      switch (lst.platform) {
        case 'ebay':
          return `https://www.ebay.com/itm/${encodeURIComponent(extId)}`;
        case 'shopify': {
          const domain = conn?.external_store_id?.replace(/^https?:\/\//i, '').replace(/\/$/, '');
          return domain ? `https://${domain}/products/${encodeURIComponent(extId)}` : null;
        }
        case 'wix': {
          const domain = conn?.external_store_id?.replace(/^https?:\/\//i, '').replace(/\/$/, '');
          return domain ? `https://${domain}/product-page/${encodeURIComponent(extId)}` : null;
        }
        case 'square':
          return `https://squareup.com/dashboard/items/library/${encodeURIComponent(extId)}`;
        default:
          return null;
      }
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
                listingImageSource={inv?.listing_image_source}
                listPrice={inv?.list_price ?? lst.listed_price}
                marketPrice={inv?.market_price}
                tcgplayerId={inv?.tcgplayer_id}
                photoSourceThreshold={workspace.organization.settings?.photoSourceThreshold ?? 20}
                watermarkEnabled={workspace.organization.settings?.watermarkEnabled ?? false}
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
          const ruleSetPrice = inv ? isPriceSetByPricingRule(inv, lst) : false;
          const softenGuard = Boolean(guard && ruleSetPrice && guard.direction === 'above');
          const guardTooltip = guard
            ? softenGuard
              ? `Set by your floor pricing rule (${guard.variancePct}% above market).`
              : guard.siblingCount > 0
                ? `Priced ${guard.variancePct}% ${guard.direction} ${guard.siblingCount} matching ${guard.siblingCount === 1 ? 'copy' : 'copies'} (median ${formatMoneyOrDash(guard.siblingMedian, listingCurrency)}).`
                : `Priced ${guard.variancePct}% ${guard.direction} market value (${formatMoneyOrDash(guard.siblingMedian, listingCurrency)}).`
            : undefined;
          const conditionParts = inv
            ? [inv.condition, normalizeFinish(inv.finish) === 'normal' ? 'Non-Foil' : FINISH_LABELS[normalizeFinish(inv.finish)], getLanguageShortBadge(normalizeLanguage(inv.language ?? 'EN'))]
                .filter(Boolean)
                .join(' · ')
            : '';
          return (
            <div className="min-w-[220px]">
              <div
                className="line-clamp-2 break-words font-semibold text-slate-900"
                title={displayTitle}
              >
                {displayTitle}
              </div>
              {conditionParts && (
                <div className="text-xs text-slate-500 mt-0.5">{conditionParts}</div>
              )}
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
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap cursor-help ${
                      softenGuard
                        ? 'border-slate-200 bg-slate-100 text-slate-600'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {softenGuard ? (
                      <span>Floor rule</span>
                    ) : (
                      <>
                        <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                        <span>
                          {sign}
                          {guard.variancePct}% vs. {refTarget}
                        </span>
                      </>
                    )}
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
              <div className="inline-flex items-center justify-end gap-0.5">
                <div className="relative inline-flex items-center">
                  <span className="pointer-events-none absolute left-1.5 text-xs font-medium text-slate-500 tabular-nums select-none">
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
                    className="w-24 rounded-lg border border-transparent bg-transparent py-1 pl-7 pr-1.5 text-left tabular-nums text-sm font-semibold text-slate-900 hover:border-slate-200 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none motion-safe:transition-colors"
                  />
                </div>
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
      {
        id: 'view',
        header: 'View',
        sortable: false,
        align: 'right',
        render: (lst) => {
          const url = lst.status === 'active' ? getListingViewUrl(lst) : null;
          if (!url) {
            return (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setListingDetailId(lst.id);
                }}
                title="Open listing details"
                className="inline-flex min-h-[36px] items-center whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 motion-safe:transition-colors"
              >
                Details
              </button>
            );
          }
          return (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              title={`Open ${PLATFORM_NAMES[lst.platform]} listing`}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 motion-safe:transition-colors"
            >
              <span>View</span>
              <span aria-hidden="true">↗</span>
            </a>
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
            listingImageSource={inv?.listing_image_source}
            listPrice={inv?.list_price ?? lst.listed_price}
            marketPrice={inv?.market_price}
            photoSourceThreshold={workspace.organization.settings?.photoSourceThreshold ?? 20}
            watermarkEnabled={workspace.organization.settings?.watermarkEnabled ?? false}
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
              {lst.status === 'active' && getListingViewUrl(lst) ? (
                <a
                  href={getListingViewUrl(lst) ?? undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex min-h-[32px] items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-50"
                >
                  <span>View</span>
                  <span aria-hidden="true">↗</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setListingDetailId(lst.id);
                  }}
                  className="inline-flex min-h-[32px] items-center whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-0.5 font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Details
                </button>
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
        <PageHeaderCard className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2.5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Listings</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                Manage live, pending, and draft listings across every connected channel.
              </p>
            </div>
            <div
              role="tablist"
              aria-label="Listings view"
              className="relative grid w-fit grid-cols-2 rounded-full bg-slate-100 p-1"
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
                All Listings ({workspace.marketplaceListings.length})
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
            )}
          </div>
        </PageHeaderCard>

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
            searchPlaceholder="Search listings..."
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

        {(() => {
          if (!listingDetailId) return null;
          const lst = workspace.marketplaceListings.find((l) => l.id === listingDetailId);
          if (!lst) return null;
          const inv = workspace.inventoryItems.find((i) => i.id === lst.inventory_item_id);
          const feeCfg = workspace.platformFeeConfigs.find((f) => f.platform === lst.platform);
          const listingCurrency = normalizeCurrency(
            lst.currency ?? feeCfg?.currency,
            currencyCtx.baseCurrency,
          );
          const market = inv ? getDisplayMarketPrice(inv, currencyCtx, listingCurrency) : null;
          const tpl = workspace.listingTemplates.find((t) => t.id === lst.template_id);
          const detailTitle = formatListingTitle(lst, inv);
          const rows: Array<{label: string; value: string}> = [
            {label: 'Status', value: lst.status.replace('_', ' ')},
            {label: 'Channel', value: PLATFORM_NAMES[lst.platform]},
            {label: 'Listing ID', value: lst.external_listing_id ?? 'Draft'},
            {label: 'Listed Price', value: formatMoneyOrDash(lst.listed_price, listingCurrency)},
            {label: 'Quantity', value: String(lst.listed_quantity)},
          ];
          if (market?.formatted) rows.push({label: 'Market', value: market.formatted});
          if (tpl) rows.push({label: 'Template', value: tpl.name});
          if (inv) {
            rows.push({label: 'Set', value: `${inv.set_name || 'Unknown Set'}${inv.card_number ? ` #${inv.card_number}` : ''}`});
            rows.push({label: 'Condition', value: `${inv.condition} · ${normalizeFinish(inv.finish) === 'normal' ? 'Non-Foil' : FINISH_LABELS[normalizeFinish(inv.finish)]} · ${getLanguageShortBadge(normalizeLanguage(inv.language ?? 'EN'))}`});
            rows.push({label: 'SKU', value: inv.sku});
          }
          const viewUrl = lst.status === 'active' ? getListingViewUrl(lst) : null;
          return (
            <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`Listing details: ${detailTitle}`}>
              <div
                className="absolute inset-0 bg-slate-900/30 backdrop-blur-xs"
                onClick={() => setListingDetailId(null)}
              />
              <aside className="relative flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-900 break-words">{detailTitle}</h2>
                    <p className="mt-0.5 text-xs text-slate-500">Listing details</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setListingDetailId(null)}
                    aria-label="Close listing details"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 space-y-4 px-5 py-4">
                  <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {rows.map((row) => (
                      <div key={row.label} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
                        <dt className="shrink-0 font-medium text-slate-500">{row.label}</dt>
                        <dd className="min-w-0 text-right font-semibold text-slate-800 break-words capitalize">{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                  {lst.last_error && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-700 break-words">
                      <div className="font-semibold">Last error</div>
                      <p className="mt-1">{lst.last_error}</p>
                    </div>
                  )}
                  {viewUrl && (
                    <a
                      href={viewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Open live listing <span aria-hidden="true">↗</span>
                    </a>
                  )}
                </div>
              </aside>
            </div>
          );
        })()}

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
        onOpenMarketplaces={onOpenMarketplaces}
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
        connections={workspace.marketplaceConnections}
        onSwitchConnection={(next) => setSettingsConnection(next)}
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

  const marketplacesBaseCurrency = getOrgCurrencyContext(workspace.organization).baseCurrency;
  const marketplaceFeeConfigs = ensureAllPlatformFeeConfigs(
    workspace.organization.id,
    workspace.platformFeeConfigs,
    marketplacesBaseCurrency,
  );
  const channelMeta = MARKETPLACE_PLATFORMS.map((platform) => {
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
    const needsReconnect = Boolean(conn && (conn.status === 'error' || healthIndicatesError));
    const csvOnlyChannel = platform === 'tcgplayer' || platform === 'cardmarket';
    let pillLabel = 'Not Connected';
    let pillClass = 'border-slate-200 bg-slate-50 text-slate-600';
    if (conn) {
      if (needsReconnect) {
        pillLabel = 'Needs Reconnect';
        pillClass = 'border-amber-200 bg-amber-50 text-amber-800';
      } else if (csvOnlyChannel) {
        pillLabel = 'CSV Enabled';
        pillClass = 'border-sky-200 bg-sky-50 text-sky-700';
      } else if (conn.mode === 'live') {
        pillLabel = 'Connected';
        pillClass = 'border-emerald-200 bg-emerald-50 text-emerald-700';
      } else {
        pillLabel = 'Practice Mode';
        pillClass = 'border-slate-200 bg-slate-100 text-slate-700';
      }
    }
    const feeCfg = marketplaceFeeConfigs.find((cfg) => cfg.platform === platform);
    let feeSummary: string | null = null;
    if (feeCfg) {
      const channelCurrency = normalizeCurrency(feeCfg.currency, marketplacesBaseCurrency);
      feeSummary = `${Number(feeCfg.percent_fee.toFixed(2))}% + ${formatMoneyOrDash(feeCfg.fixed_fee, channelCurrency)}`;
    }
    const listedCount = workspace.marketplaceListings.filter(
      (listing) => listing.platform === platform && listing.status === 'active',
    ).length;
    return {
      platform,
      conn,
      isActive,
      health,
      needsReconnect,
      pillLabel,
      pillClass,
      feeSummary,
      listedCount,
    };
  });
  const connectedMeta = channelMeta
    .filter((item) => item.conn)
    .sort((a, b) => Number(b.needsReconnect) - Number(a.needsReconnect));
  const availableMeta = channelMeta.filter((item) => !item.conn);
  const filterCounts = {
    all: channelMeta.length,
    connected: connectedMeta.filter((item) => !item.needsReconnect).length,
    needs_attention: channelMeta.filter((item) => item.needsReconnect).length,
    available: availableMeta.length,
  };
  const visibleChannelMeta =
    channelStatusFilter === 'all'
      ? [...connectedMeta, ...availableMeta]
      : channelStatusFilter === 'connected'
        ? connectedMeta.filter((item) => !item.needsReconnect)
        : channelStatusFilter === 'needs_attention'
          ? channelMeta.filter((item) => item.needsReconnect)
          : availableMeta;

  return (
    <div className="space-y-5">
      <PersistentFailureBanner
        failures={persistentFailures.filter((failure) =>
          failure.key.startsWith('listing-retry:'),
        )}
        onDismiss={dismissPersistentFailure}
      />
      <PageHeaderCard className="flex flex-wrap items-center justify-between gap-3">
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
      </PageHeaderCard>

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
            {id: 'all', label: 'All', count: filterCounts.all},
            {id: 'connected', label: 'Connected', count: filterCounts.connected},
            {id: 'needs_attention', label: 'Needs Attention', count: filterCounts.needs_attention},
            {id: 'available', label: 'Available', count: filterCounts.available},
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
            {opt.label} ({opt.count})
          </button>
        ))}
      </div>

      <div ref={menuContainerRef} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
        {visibleChannelMeta.length === 0 && (
          <div className="col-span-full rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-xs text-slate-500">
            No channels match this filter.
          </div>
        )}
        {visibleChannelMeta.map((channel) => {
          const {
            platform,
            conn,
            isActive,
            health,
            needsReconnect,
            pillLabel,
            pillClass,
            feeSummary,
            listedCount,
          } = channel;
          const showConnectedHeading =
            channelStatusFilter === 'all' && connectedMeta[0]?.platform === platform;
          const showAvailableHeading =
            channelStatusFilter === 'all' && availableMeta[0]?.platform === platform;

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

          const rawTechnicalDetail =
            health?.message ??
            (needsReconnect
              ? `${PLATFORM_NAMES[platform]} credentials are expired or invalid. Reconnect this channel to resume syncing.`
              : null);
          const showPlainEnglishError = Boolean(conn && needsReconnect);
          const detailsExpanded = Boolean(expandedDetailsByPlatform[platform]);
          const capabilityTag = PLATFORM_TAGS[platform];

          return (
            <Fragment key={platform}>
              {showConnectedHeading && (
                <div className="col-span-full flex items-center gap-2 pt-2 first:pt-0">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Connected &amp; Active Channels
                  </h2>
                  <span className="text-xs font-medium tabular-nums text-slate-500">
                    ({connectedMeta.length})
                  </span>
                </div>
              )}
              {showAvailableHeading && (
                <div className="col-span-full flex items-center gap-2 pt-2 first:pt-0">
                  <h2 className="text-sm font-semibold text-slate-900">Available Integrations</h2>
                  <span className="text-xs font-medium tabular-nums text-slate-500">
                    ({availableMeta.length})
                  </span>
                </div>
              )}
            <div
              className="relative flex flex-col h-full rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:border-slate-300/90 motion-safe:transition-colors duration-200"
            >
              <div className="flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MarketplaceLogo platform={platform} size="md" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-semibold text-slate-900">
                          {PLATFORM_NAMES[platform]}
                        </h3>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${pillClass}`}
                        >
                          {pillLabel}
                        </span>
                        {capabilityTag && (
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 whitespace-nowrap">
                            {capabilityTag}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {conn
                          ? needsReconnect
                            ? `${conn.account_label} · Reconnect Required`
                            : platform === 'tcgplayer' || platform === 'cardmarket'
                              ? `${conn.account_label} · CSV Sync`
                              : `${conn.account_label} · ${conn.mode === 'live' ? 'Live Sync' : 'Practice Mode'}`
                          : 'Ready to connect'}
                      </p>
                    </div>
                  </div>
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      aria-label={`${PLATFORM_NAMES[platform]} actions`}
                      aria-expanded={openMenuPlatform === platform}
                      onClick={() =>
                        setOpenMenuPlatform((prev) => (prev === platform ? null : platform))
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 motion-safe:transition-colors"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>

                    {openMenuPlatform === platform && (
                      <div
                        role="menu"
                        className="absolute right-0 top-full z-30 mt-1 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
                      >
                        {conn ? (
                          <>
                            {needsReconnect && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuPlatform(null);
                                  setSettingsConnection(conn);
                                }}
                                className="flex w-full min-h-[40px] items-center rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Settings
                              </button>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpenMenuPlatform(null);
                                void handleVerifyAll(platform);
                              }}
                              className="flex w-full min-h-[40px] items-center rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Test Connection
                            </button>
                            {!needsReconnect && onSyncChannelNow && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={channelActionBusyKey === `sync:${platform}`}
                                onClick={() => {
                                  setOpenMenuPlatform(null);
                                  void runChannelAction(
                                    `sync:${platform}`,
                                    () => onSyncChannelNow(platform),
                                    `Could not sync ${PLATFORM_NAMES[platform]}`,
                                    `Sync requested for ${PLATFORM_NAMES[platform]}.`,
                                  );
                                }}
                                className="flex w-full min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {channelActionBusyKey === `sync:${platform}` && (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                )}
                                Sync Now
                              </button>
                            )}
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
                          </>
                        ) : (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={channelActionBusyKey === `add:${platform}`}
                            onClick={() => {
                              setOpenMenuPlatform(null);
                              void runChannelAction(
                                `add:${platform}`,
                                () => onAddConnection(platform),
                                `Could not add ${PLATFORM_NAMES[platform]} in Practice Mode`,
                                `${PLATFORM_NAMES[platform]} added in Practice Mode.`,
                              );
                            }}
                            className="flex w-full min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {channelActionBusyKey === `add:${platform}` && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            )}
                            Add Practice Mode
                          </button>
                        )}
                      </div>
                    )}
                  </div>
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

                {conn &&
                  !needsReconnect &&
                  health?.message &&
                  conn.mode === 'live' &&
                  !isGenericApiMessage(health.message) && (
                    <p className="mt-2 text-[11px] text-slate-500 leading-relaxed">
                      {health.message}
                    </p>
                  )}

                {platform === 'shopify' && !conn && (
                  <div className="mt-2.5">
                    <input
                      type="text"
                      value={shopifyDomainInput}
                      onChange={(e) => setShopifyDomainInput(e.target.value)}
                      placeholder="your-store.myshopify.com (for live connection)"
                      className="w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none motion-safe:transition-colors"
                    />
                  </div>
                )}

                {conn && !needsReconnect && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                    <span>{listedCount} listed</span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span>{formatSyncedAgo(conn.last_synced_at)}</span>
                    {feeSummary && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-slate-400">{feeSummary}</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-auto pt-3">
                {conn ? (
                  needsReconnect ? (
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
                          showToast('Enter your your-store.myshopify.com domain first.', 'info');
                          return;
                        }
                        void runChannelAction(
                          `connect:${platform}`,
                          () => onConnectOAuth(platform, resolvedShop),
                          `Could not reconnect ${PLATFORM_NAMES[platform]}`,
                        );
                      }}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
                    >
                      {channelActionBusyKey === `connect:${platform}` && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      {channelActionBusyKey === `connect:${platform}`
                        ? 'Reconnecting...'
                        : 'Reconnect'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSettingsConnection(conn)}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-50 hover:text-slate-800 whitespace-nowrap motion-safe:transition-colors"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      <span>Settings</span>
                    </button>
                  )
                ) : (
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
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
                  >
                    {channelActionBusyKey === `connect:${platform}` && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {channelActionBusyKey === `connect:${platform}` ? 'Connecting...' : 'Connect'}
                  </button>
                )}
              </div>
            </div>
            </Fragment>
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
