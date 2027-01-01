/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {useCallback, useEffect, useMemo, useState} from 'react';
import {AddInventoryModal} from '@/src/components/AddInventoryModal';
import {PutAwaySummaryModal} from '@/src/components/inventory/PutAwaySummaryModal';
import {AuthPlanModal} from '@/src/components/AuthPlanModal';
import {LandingPage} from '@/src/components/landing/LandingPage';
import {FEATURES} from '@/src/config/features';
import {
  BulkListingDrawer,
  type BulkListingEnqueuePayload,
} from '@/src/components/BulkListingDrawer';
import {
  CreateListingWizard,
  type WizardPublishPayload,
} from '@/src/components/CreateListingWizard';
import {type MultiChannelCreatePayload} from '@/src/components/CreateListingModal';
import {
  buildListingIdempotencyKey,
  type PriceDriftListingItem,
} from '@/src/lib/pricing/calculateListingPrice';
import type {CredentialConnectPayload} from '@/src/components/marketplaces/MarketplaceConnectModal';
import {LocationTransferModal} from '@/src/components/growth/LocationTransferModal';
import {
  LotBuilderModal,
  type LotBuilderLotPayload,
} from '@/src/components/lots/LotBuilderModal';
import {PhotoWatermarkStudioModal} from '@/src/components/growth/PhotoWatermarkStudioModal';
import {PublicBinderModal, PublicBinderView} from '@/src/components/growth/PublicBinderModal';
import {MobileBottomNav} from '@/src/components/MobileBottomNav';
import {Sidebar} from '@/src/components/Sidebar';
import {TopBar, type TopBarUrgentAlert} from '@/src/components/TopBar';
import {PersistentFailureBanner} from '@/src/components/ui/PersistentFailureBanner';
import {usePersistentFailures} from '@/src/lib/alerts/persistentFailures';
import {formatMerchantError} from '@/src/lib/errors/merchantError';
import {
  assignNextChaosSlot,
  formatInternalCopySku,
  parseSlotPositionFromCode,
  resequenceItemsToBatch,
} from '@/src/lib/locations/chaosInventory';
import {
  generateSku,
  LOCAL_REFERENCE_CATALOG,
} from '@/src/lib/scanning/catalogVerifier';
import {ErrorBoundary} from '@/src/components/ui/ErrorBoundary';
import {useToast} from '@/src/components/ui/ToastProvider';
import type {NavigationPresetFilter} from '@/src/components/views/AnalyticsView';
import {BuylistView} from '@/src/components/views/BuylistView';
import {CsvHubView, type CsvHubTab} from '@/src/components/views/CsvHubView';
import {InventoryViews} from '@/src/components/views/InventoryViews';
import {
  OverviewViews,
  type ActionCenterTab,
  type AgingStockActionType,
} from '@/src/components/views/OverviewViews';
import {PricingView} from '@/src/components/views/PricingView';
import {MobilePairPage} from '@/src/components/scanning/MobilePairPage';
import {
  ScanAndWorkspaceViews,
  type SettingsHubTab,
} from '@/src/components/views/ScanAndWorkspaceViews';
import {
  ScanningHub,
  type ScanningHubTab,
} from '@/src/components/views/ScanningHub';
import {
  checkMarketplaceSyncLimit,
  createDefaultOrgBilling,
  getInventoryUsageSummary,
  INVENTORY_PACK_ADDON,
  resolveWorkspaceBillingRecord,
  SCAN_PACK_1000_ADDON,
  SCAN_PACK_ADDON,
  toBillingPlanId,
  toLegacyPlanTier,
  type BillingInterval,
  type BillingPlanId,
} from '@/src/lib/billing/plans';
import {checkChannelListingLimit} from '@/src/lib/marketplaces/listingLimits';
import {resolveListingImageUrl} from '@/src/lib/images/listingImageResolver';
import {applyAutoWatermarkToScanUrl} from '@/src/lib/images/watermark';
import {readLocalMarketplaceSettings} from '@/src/lib/marketplaces/settings';
import {
  ScanSiftView,
  type BinItemActionType,
  type BinListChannelSelection,
} from '@/src/components/views/ScanSiftView';
import {ScanningView, type ScanQueueItem} from '@/src/components/views/ScanningView';
import {SellingViews} from '@/src/components/views/SellingViews';
import {
  commitBuylistSessionToInventory,
  type BuylistLocationAssignmentMode,
} from '@/src/lib/buylist/payouts';
import {getActionCenterCounts} from '@/src/lib/alerts/actionCenterCounts';
import {useDismissedAlerts} from '@/src/lib/alerts/dismissedAlerts';
import {
  decodeBinderConfig,
  type TransferManifest,
} from '@/src/lib/catalog/intelligence';
import {
  applyTieredAgingRules,
  computeBulkAgingMarkdown,
  type AgingBulkAction,
} from '@/src/lib/catalog/inventoryHealth';
import {
  convertAmount,
  getChannelCurrency,
  getOrgCurrencyContext,
} from '@/src/lib/currency';
import type {ParsedCsvImportRow} from '@/src/lib/exports/marketplaceCsv';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {
  findUnpricedItems,
  mergeDuplicateGroup,
} from '@/src/lib/inventory/cleanup';
import {computeDefaultIntakeListPrice} from '@/src/lib/pricing/calculateListingPrice';
import {
  allocateChaosSlot,
  resolveChaosStreamForCard,
} from '@/src/lib/locations/chaosAllocator';
import {
  buildPutAwayItemsFromScanItems,
  formatSingleCardPutAwayToastTitle,
  type PutAwayItemInput,
} from '@/src/lib/locations/putAwaySummary';
import {planDeleteLocationWithReassignment} from '@/src/lib/locations/helpers';
import {buildCrossChannelSyncJobs} from '@/src/lib/marketplaces/syncQueue';
import {
  summarizeMarketplaceSyncOutcome,
  triggerMarketplaceSyncWorker,
  type MarketplaceSyncOutcomeSummary,
} from '@/src/lib/marketplaces/publishSync';
import {generateRepricingProposals} from '@/src/lib/repricing/engine';
import {evaluateRepricingRules} from '@/src/lib/repricingEngine';
import {
  cleanCollectorNumber,
  stripTrailingCollectorNumber,
} from '@/src/lib/inventory/normalize';
import {sanitizeRarityValue} from '@/src/lib/scanning/decode-card-identifiers';
import {normalizeLanguage} from '@/src/lib/scanning/language';
import {
  closeSessionModel,
  dismissUnaddedSessionItems,
  getClosedSessions,
  reopenSessionModel,
} from '@/src/lib/scanning/sessions';
import type {SorterScanHardwareResponse} from '@/src/lib/sorter/bridge';
import {
  SessionExpiredError,
  fetchWithAuth,
  getRuntimeMode,
  getSupabaseClient,
  isSupabaseConfigured,
  signInWithGoogle,
} from '@/src/lib/supabaseClient';
import {
  inventoryItemToTemplateInput,
  renderListingTemplate,
} from '@/src/lib/templates/renderer';
import {
  allocateLocationSlot,
  createOrganizationForCurrentUser,
  ensureOrganizationDefaults,
  loadMoreInventoryItems,
  loadTenantWorkspace,
  persistWorkspaceDiff,
  processMarketplaceOrder,
  resetDemoStore,
  setDemoSandboxOverride,
} from '@/src/lib/workspaceDb';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  DEFAULT_CARD_CATEGORIES,
  type BuylistItem,
  type BuylistPayoutRule,
  type BuylistSession,
  type FxRatesMap,
  type InventoryItem,
  type ListingTemplate,
  type MarketplaceConnectionHealth,
  type MarketplaceConnectionSafe,
  type MarketplaceListing,
  type MarketplacePlatform,
  type MarketplaceSyncQueueItem,
  type NavViewId,
  type Order,
  type OrderPlatform,
  type OrderItem,
  type Organization,
  type OrgImageSettings,
  type PlanTier,
  type PlatformFeeConfig,
  type PendingPriceChange,
  type PriceChangeLogEntry,
  type PriceRule,
  type RepricingRule,
  type ScanItem,
  type ScanSession,
  type ScanSessionCloseReason,
  type SiftBin,
  type SiftRule,
  type SorterDevice,
  type StorageLocation,
  type SupportedCurrency,
  type TenantWorkspace,
} from '@/src/types/domain';

const PATH_TO_VIEW: Record<string, NavViewId> = {
  '/dashboard': 'dashboard',
  '/action-center': 'action_center',
  '/scanning': 'scanning',
  '/scan-sift': 'scan_sift',
  '/locations': 'locations',
  '/csv-center': 'csv_center',
  '/inventory': 'inventory',
  '/listings': 'listings',
  '/listings/new': 'listings_new',
  '/orders': 'orders',
  '/buylist': 'buylist',
  '/price-rules': 'price_rules',
  '/marketplaces': 'marketplaces',
  '/analytics': 'analytics',
  '/settings': 'settings',
  '/pricing': 'pricing',
};

const VIEW_TO_PATH: Partial<Record<NavViewId, string>> = {
  dashboard: '/dashboard',
  action_center: '/action-center',
  scanning: '/scanning',
  scan_sift: '/scan-sift',
  locations: '/locations',
  csv_center: '/csv-center',
  inventory: '/inventory',
  listings: '/listings',
  listings_new: '/listings/new',
  orders: '/orders',
  buylist: '/buylist',
  price_rules: '/price-rules',
  marketplaces: '/marketplaces',
  analytics: '/analytics',
  settings: '/settings',
  pricing: '/pricing',
};

const LEGACY_ROUTE_MAP: Record<string, {view: NavViewId; tab: string}> = {
  '/cleanup': {view: 'action_center', tab: 'cleanup'},
  '/scan-history': {view: 'scanning', tab: 'history'},
  '/activity': {view: 'settings', tab: 'activity'},
  '/activity-log': {view: 'settings', tab: 'activity'},
  '/help': {view: 'settings', tab: 'help'},
};

const LEGACY_VIEW_MAP: Partial<Record<NavViewId, {view: NavViewId; tab: string}>> = {
  inventory_cleanup: {view: 'action_center', tab: 'cleanup'},
  scan_history: {view: 'scanning', tab: 'history'},
  activity_log: {view: 'settings', tab: 'activity'},
  help_support: {view: 'settings', tab: 'help'},
};

function getInitialRouteState(): {
  view: NavViewId;
  tab: string | null;
  sessionId: string | null;
} {
  if (typeof window === 'undefined') {
    return {view: 'dashboard', tab: null, sessionId: null};
  }
  const pathname = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const queryTab = params.get('tab');
  const querySession = params.get('session');
  const previewParam = params.get('preview');

  if (
    previewParam === 'dashboard' ||
    previewParam === 'scanning' ||
    (previewParam === 'buylist' && FEATURES.buylistEnabled) ||
    previewParam === 'locations' ||
    previewParam === 'marketplaces'
  ) {
    return {view: previewParam, tab: queryTab, sessionId: querySession};
  }

  if (!FEATURES.buylistEnabled && (pathname === '/buylist' || pathname.startsWith('/buylist/'))) {
    if (window.history?.replaceState) {
      window.history.replaceState(null, '', '/dashboard');
    }
    return {view: 'dashboard', tab: null, sessionId: querySession};
  }

  if (pathname.startsWith('/scanning/session/')) {
    const seg = pathname.replace('/scanning/session/', '').split('/')[0];
    if (seg) {
      if (window.history?.replaceState) {
        window.history.replaceState(null, '', `/scanning?session=${encodeURIComponent(seg)}`);
      }
      return {view: 'scanning', tab: null, sessionId: seg};
    }
  }

  const legacy = LEGACY_ROUTE_MAP[pathname];
  if (legacy) {
    const targetPath = VIEW_TO_PATH[legacy.view] ?? '/dashboard';
    if (!params.get('binder') && window.history?.replaceState) {
      window.history.replaceState(null, '', `${targetPath}?tab=${legacy.tab}`);
    }
    return {view: legacy.view, tab: legacy.tab, sessionId: querySession};
  }

  return {
    view: PATH_TO_VIEW[pathname] ?? 'dashboard',
    tab: queryTab,
    sessionId: querySession,
  };
}

function getPairRouteState(): {isPairRoute: boolean; token: string | null} {
  if (typeof window === 'undefined') {
    return {isPairRoute: false, token: null};
  }
  const pathname = window.location.pathname.replace(/\/+$/, '');
  if (pathname === '/pair') {
    return {isPairRoute: true, token: null};
  }
  if (pathname.startsWith('/pair/')) {
    const rawToken = pathname.slice('/pair/'.length).trim();
    return {
      isPairRoute: true,
      token: rawToken ? decodeURIComponent(rawToken) : null,
    };
  }
  return {isPairRoute: false, token: null};
}

function getInitialPublicBinderToken(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('binder');
}

function isLandingPathname(): {isLandingRoute: boolean; isExplicitLanding: boolean} {
  if (typeof window === 'undefined') {
    return {isLandingRoute: false, isExplicitLanding: false};
  }
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  if (params.get('preview')) {
    return {isLandingRoute: false, isExplicitLanding: false};
  }
  if (pathname === '/landing') {
    return {isLandingRoute: true, isExplicitLanding: true};
  }
  if (pathname === '/' && !params.get('demo') && !params.get('binder')) {
    return {isLandingRoute: true, isExplicitLanding: false};
  }
  return {isLandingRoute: false, isExplicitLanding: false};
}

function extractCatalogImageFromScanItem(scanItem: ScanItem): string | null {
  const payload = (scanItem.raw_ai_payload ?? {}) as Record<string, unknown>;
  for (const key of [
    'official_image_url',
    'catalog_image_url',
    'officialImageUrl',
    'catalogImageUrl',
  ]) {
    const value = payload[key];
    if (typeof value === 'string' && /^https:\/\//i.test(value.trim())) {
      return value.trim();
    }
  }
  return null;
}

function normalizeLookupText(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeLookupNumber(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^#/, '').split('/')[0].replace(/^0+(?=\d)/, '');
}

async function resolveCatalogImageForNewItem(item: {
  category: string;
  title: string;
  card_name?: string | null;
  set_name: string;
  card_number: string;
  catalog_image_url?: string | null;
}): Promise<string | null> {
  const existing = item.catalog_image_url?.trim();
  if (existing && /^https:\/\//i.test(existing)) return existing;
  const title = normalizeLookupText(item.card_name || item.title);
  const setName = normalizeLookupText(item.set_name);
  const number = normalizeLookupNumber(item.card_number);
  const localMatch = LOCAL_REFERENCE_CATALOG.find((entry) => {
    const entryTitle = normalizeLookupText(entry.cardName);
    const entryNumber = normalizeLookupNumber(entry.collectorNumber);
    const entrySet = normalizeLookupText(entry.setName);
    const titleMatch = title && (entryTitle === title || title.includes(entryTitle) || entryTitle.includes(title));
    const numberMatch = number && entryNumber === number;
    const setMatch = setName && entrySet === setName;
    return Boolean(entry.imageUrl) && ((titleMatch && numberMatch) || (setMatch && numberMatch && titleMatch));
  });
  if (localMatch?.imageUrl) return localMatch.imageUrl;
  if (typeof window === 'undefined' || !isSupabaseConfigured()) return null;
  try {
    const supabase = getSupabaseClient();
    if (!supabase) return null;
    let query = supabase
      .from('card_catalog_cache')
      .select('card_name, set_name, collector_number, catalog_image_url')
      .ilike('card_name', item.card_name || item.title)
      .limit(10);
    if (item.category) query = query.eq('game', item.category);
    const {data, error} = await query;
    if (error || !Array.isArray(data)) return null;
    const match = (data as Array<Record<string, unknown>>).find((row) => {
      const rowNumber = normalizeLookupNumber(String(row.collector_number ?? ''));
      const rowImage = typeof row.catalog_image_url === 'string' ? row.catalog_image_url.trim() : '';
      if (!rowImage) return false;
      if (!number) return true;
      return rowNumber === number;
    });
    const image = match && typeof match.catalog_image_url === 'string' ? match.catalog_image_url.trim() : '';
    return image && /^https:\/\//i.test(image) ? image : null;
  } catch {
    return null;
  }
}

export default function App() {
  const {pushToast} = useToast();
  const {
    failures: persistentFailures,
    record: recordPersistentFailure,
    dismiss: dismissPersistentFailure,
  } = usePersistentFailures();
  const baseRuntimeMode = getRuntimeMode();
  const pairRoute = useMemo(() => getPairRouteState(), []);
  const landingRoute = useMemo(() => isLandingPathname(), []);
  const initialRoute = useMemo(() => getInitialRouteState(), []);
  const initialDemoSandbox = useMemo(() => {
    if (baseRuntimeMode === 'demo' || typeof window === 'undefined') {
      return false;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1') {
      return true;
    }
    if (!landingRoute.isExplicitLanding) {
      try {
        return window.sessionStorage.getItem('deckledger_demo_sandbox') === '1';
      } catch {
        return false;
      }
    }
    return false;
  }, [baseRuntimeMode, landingRoute.isExplicitLanding]);
  const [demoSandboxActive, setDemoSandboxActive] = useState<boolean>(() => {
    if (initialDemoSandbox) {
      setDemoSandboxOverride(true);
    }
    return initialDemoSandbox;
  });
  const runtimeMode: 'demo' | 'supabase' = demoSandboxActive ? 'demo' : baseRuntimeMode;

  const triggerPublishSync = async (
    orgId: string,
    jobCount: number,
  ): Promise<MarketplaceSyncOutcomeSummary | null> => {
    if (jobCount === 0 || runtimeMode === 'demo') return null;
    let result;
    try {
      result = await triggerMarketplaceSyncWorker(orgId);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Marketplace sync worker request failed.';
      pushToast({tone: 'error', title: 'Marketplace sync failed', description: message});
      throw err;
    }
    const summary = summarizeMarketplaceSyncOutcome(result, jobCount);
    if (summary.tone === 'error') {
      const message = summary.message ?? 'Marketplace sync failed.';
      pushToast({tone: 'error', title: 'Marketplace sync failed', description: message});
      throw new Error(message);
    }
    if (summary.tone === 'warning') {
      pushToast({
        tone: 'warning',
        title: 'Listings saved — sync pending',
        description: summary.message ?? undefined,
      });
    }
    return summary;
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('code') && params.has('state') && window.opener && !window.opener.closed) {
      window.location.replace(`/api/marketplaces/oauth/callback${window.location.search}`);
    }
  }, []);
  const [showLanding, setShowLanding] = useState<boolean>(
    landingRoute.isLandingRoute && !initialDemoSandbox,
  );
  const [activeView, setActiveView] = useState<NavViewId>(initialRoute.view);
  const [hubTab, setHubTab] = useState<string | null>(initialRoute.tab);
  const [scanSessionId, setScanSessionId] = useState<string | null>(initialRoute.sessionId);
  const [navPreset, setNavPreset] = useState<NavigationPresetFilter>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [putAwaySummaryState, setPutAwaySummaryState] = useState<{
    open: boolean;
    items: PutAwayItemInput[];
    title?: string;
    subtitle?: string;
  }>({open: false, items: []});
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalInitialTab, setAuthModalInitialTab] = useState<'signin' | 'signup'>('signin');
  const [authModalInitialPlan, setAuthModalInitialPlan] = useState<PlanTier | undefined>(undefined);
  const [publicBinderOpen, setPublicBinderOpen] = useState(false);
  const [locationTransferOpen, setLocationTransferOpen] = useState(false);
  const [bundleBuilderOpen, setBundleBuilderOpen] = useState(false);
  const [bundleBuilderInitialIds, setBundleBuilderInitialIds] = useState<string[] | undefined>(
    undefined,
  );
  const [photoStudioItem, setPhotoStudioItem] = useState<InventoryItem | null>(null);
  const [wizardInitialItemIds, setWizardInitialItemIds] = useState<string[]>([]);
  const [bulkListingItems, setBulkListingItems] = useState<InventoryItem[] | null>(null);
  const [publicBinderToken, setPublicBinderToken] = useState<string | null>(
    getInitialPublicBinderToken,
  );
  const [initialListingsTab, setInitialListingsTab] = useState<'active' | 'templates' | undefined>(
    undefined,
  );

  const [isAuthenticated, setIsAuthenticated] = useState(runtimeMode === 'demo');
  const [userEmail, setUserEmail] = useState(runtimeMode === 'demo' ? 'demo-owner@cobaltcrowncards.com' : '');
  const [workspace, setWorkspace] = useState<TenantWorkspace | null>(null);
  const [loadingMoreInventory, setLoadingMoreInventory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [customCategories, setCustomCategories] = useState<string[]>([]);

  const hydrateWorkspace = useCallback(async () => {
    if (pairRoute.isPairRoute) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const previewParam =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('preview')
          : null;
      if (runtimeMode === 'demo' || previewParam) {
        const demo = previewParam
          ? createDemoWorkspace()
          : await loadTenantWorkspace('11111111-1111-4111-8111-111111111111');
        setWorkspace(demo);
        setIsAuthenticated(true);
        if (previewParam) {
          setUserEmail('owner@cobaltcrowncards.com');
          document.documentElement.classList.add('preview-no-scrollbar');
        }
        setLoading(false);
        return;
      }

      const supabase = getSupabaseClient();
      if (!supabase) {
        throw new Error('Supabase client unavailable');
      }

      const {data: sessionData, error: sessionErr} = await supabase.auth.getSession();
      if (sessionErr) {
        throw sessionErr;
      }

      const user = sessionData.session?.user;
      if (!user) {
        setIsAuthenticated(false);
        setUserEmail('');
        setWorkspace(null);
        const currentPath =
          typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') : '';
        if (
          !FEATURES.buylistEnabled &&
          (currentPath === '/buylist' || currentPath.startsWith('/buylist/'))
        ) {
          setShowLanding(true);
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState(null, '', '/');
          }
        } else if (!landingRoute.isLandingRoute) {
          setAuthModalOpen(true);
        }
        setLoading(false);
        return;
      }

      if (landingRoute.isLandingRoute && !landingRoute.isExplicitLanding) {
        setShowLanding(false);
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(null, '', '/dashboard');
        }
      }

      setIsAuthenticated(true);
      setUserEmail(user.email ?? '');

      const {data: memberships, error: memErr} = await supabase
        .from('org_members')
        .select('org_id')
        .eq('user_id', user.id)
        .order('created_at', {ascending: true})
        .limit(1);

      if (memErr) {
        throw memErr;
      }

      const orgId = memberships?.[0]?.org_id as string | undefined;
      if (!orgId) {
        setWorkspace(null);
        setAuthModalOpen(true);
        setLoading(false);
        return;
      }

      await ensureOrganizationDefaults(orgId, supabase);
      const loaded = await loadTenantWorkspace(orgId, supabase);
      setWorkspace(loaded);
      setAuthModalOpen(false);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load workspace');
    } finally {
      setLoading(false);
    }
  }, [runtimeMode]);

  useEffect(() => {
    void hydrateWorkspace();

    const supabase = getSupabaseClient();
    if (!supabase) {
      return;
    }
    const {data: listener} = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' && typeof window !== 'undefined' && window.location.search.includes('code=')) {
        const cleanUrl = `${window.location.pathname}${window.location.hash}`;
        window.history.replaceState({}, '', cleanUrl);
      }
      void hydrateWorkspace();
    });
    return () => {
      listener.subscription.unsubscribe();
    };
  }, [hydrateWorkspace]);

  const categories = useMemo(
    () => Array.from(new Set([...DEFAULT_CARD_CATEGORIES, ...customCategories])),
    [customCategories],
  );

  const {dismissedIds} = useDismissedAlerts(workspace?.organization.id ?? '');

  const actionCenterCounts = useMemo(() => {
    if (!workspace) {
      return null;
    }
    return getActionCenterCounts(workspace, dismissedIds);
  }, [workspace, dismissedIds]);
  const actionCount = actionCenterCounts?.urgentCount ?? 0;
  const [topBarUnreadCount, setTopBarUnreadCount] = useState<number | null>(null);

  const reloadCurrentOrg = useCallback(async () => {
    if (!workspace) {
      await hydrateWorkspace();
      return;
    }
    const loaded = await loadTenantWorkspace(workspace.organization.id);
    setWorkspace(loaded);
  }, [workspace, hydrateWorkspace]);

  const handleSignIn = async (email: string, password: string) => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return;
    }
    const {error} = await supabase.auth.signInWithPassword({email, password});
    if (error) {
      throw error;
    }
    setDemoSandboxOverride(false);
    setDemoSandboxActive(false);
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem('deckledger_demo_sandbox');
      } catch {
        // Ignore storage errors
      }
    }
    setAuthModalOpen(false);
    await hydrateWorkspace();
  };

  const handleEnterDemo = useCallback(async () => {
    setDemoSandboxOverride(true);
    setDemoSandboxActive(true);
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem('deckledger_demo_sandbox', '1');
      } catch {
        // Ignore storage errors
      }
      if (window.history?.pushState) {
        window.history.pushState(null, '', '/dashboard?demo=1');
      }
    }
    setShowLanding(false);
    setActiveView('dashboard');
    setAuthModalOpen(false);
    setLoadError(null);
    setLoading(true);
    try {
      const demo = await loadTenantWorkspace('11111111-1111-4111-8111-111111111111');
      setWorkspace(demo);
      setIsAuthenticated(true);
      setUserEmail('demo-owner@cobaltcrowncards.com');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleExitDemo = useCallback((openSignup = false) => {
    setDemoSandboxOverride(false);
    setDemoSandboxActive(false);
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem('deckledger_demo_sandbox');
      } catch {
        // Ignore storage errors
      }
      if (window.history?.pushState) {
        window.history.pushState(null, '', '/');
      }
    }
    setShowLanding(true);
    if (openSignup) {
      setAuthModalInitialTab('signup');
      setAuthModalInitialPlan(undefined);
      setAuthModalOpen(true);
    }
  }, []);

  const handleSignUp = async (email: string, password: string) => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return;
    }
    const {error} = await supabase.auth.signUp({email, password});
    if (error) {
      throw error;
    }
  };

  const handleSignInWithGoogle = async () => {
    return signInWithGoogle();
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return;
    }
    await supabase.auth.signOut();
    setWorkspace(null);
    setIsAuthenticated(false);
    setAuthModalOpen(true);
  };

  const handleCreateOrg = async (name: string, slug: string, planTier: PlanTier) => {
    const org = await createOrganizationForCurrentUser(name, slug, planTier);
    const loaded = await loadTenantWorkspace(org.id);
    setWorkspace(loaded);
    setAuthModalOpen(false);
  };

  const handleChangePlan = async (planTier: PlanTier) => {
    if (!workspace) {
      return;
    }
    const updatedOrg = {
      ...workspace.organization,
      plan_tier: planTier,
      updated_at: new Date().toISOString(),
    };
    await persistWorkspaceDiff(workspace.organization.id, {
      organization: updatedOrg,
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: workspace.organization.id,
            actor_user_id: null,
            actor_label: userEmail || 'Owner',
            action: 'billing.plan_changed',
            entity_type: 'organization',
            entity_id: workspace.organization.id,
            summary: `Updated workspace subscription to ${planTier.toUpperCase()} plan.`,
            metadata: {plan_tier: planTier},
            created_at: new Date().toISOString(),
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const getCurrentBillingRecord = () => {
    if (!workspace) {
      return createDefaultOrgBilling('demo-org', 'shop_pro', 0, 0);
    }
    return resolveWorkspaceBillingRecord(workspace);
  };

  const handleStartBillingCheckout = async (params: {
    purchaseType: 'subscription' | 'scan_pack_250' | 'scan_pack_1000' | 'inventory_pack_50k';
    planId?: BillingPlanId;
    interval?: BillingInterval;
    quantity?: number;
  }) => {
    if (!workspace) return;
    if (runtimeMode === 'supabase') {
      const supabase = getSupabaseClient();
      const sessionRes = supabase ? await supabase.auth.getSession() : null;
      const accessToken = sessionRes?.data.session?.access_token;
      const resp = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
        },
        body: JSON.stringify({
          orgId: workspace.organization.id,
          purchaseType: params.purchaseType,
          planId: params.planId,
          interval: params.interval ?? 'monthly',
          quantity: params.quantity,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {url?: string; error?: string};
      if (!resp.ok || !json.url) {
        throw new Error(json.error || 'Could not start Stripe checkout.');
      }
      window.location.href = json.url;
      return;
    }

    const cur = getCurrentBillingRecord();
    if (params.purchaseType === 'scan_pack_250' || params.purchaseType === 'scan_pack_1000') {
      const pack =
        params.purchaseType === 'scan_pack_1000' ? SCAN_PACK_1000_ADDON : SCAN_PACK_ADDON;
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              billing: {
                ...cur,
                bonus_scans_balance: cur.bonus_scans_balance + pack.bonusScans,
                updated_at: new Date().toISOString(),
              },
            }
          : prev,
      );
      pushToast({
        tone: 'success',
        title: `Added +${pack.bonusScans.toLocaleString()} bonus scans to your demo workspace.`,
      });
      return;
    }
    if (params.purchaseType === 'inventory_pack_50k') {
      const qty = Math.max(1, Math.min(20, Math.floor(params.quantity ?? 1)));
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              billing: {
                ...cur,
                inventory_pack_qty: (cur.inventory_pack_qty ?? 0) + qty,
                updated_at: new Date().toISOString(),
              },
            }
          : prev,
      );
      pushToast({
        tone: 'success',
        title: `Added +${(qty * INVENTORY_PACK_ADDON.slotIncrement).toLocaleString()} inventory slots to your demo workspace.`,
      });
      return;
    }
    const nextPlanId = params.planId ?? 'shop_pro';
    await handleChangePlan(toLegacyPlanTier(nextPlanId));
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            billing: {
              ...cur,
              plan_id: nextPlanId,
              status: 'active',
              updated_at: new Date().toISOString(),
            },
          }
        : prev,
    );
    pushToast({
      tone: 'success',
      title: `Switched demo workspace to ${nextPlanId.replace('_', ' ')} plan.`,
    });
  };

  const handleOpenBillingPortal = async () => {
    if (!workspace) return;
    if (runtimeMode === 'supabase') {
      const supabase = getSupabaseClient();
      const sessionRes = supabase ? await supabase.auth.getSession() : null;
      const accessToken = sessionRes?.data.session?.access_token;
      const resp = await fetch('/api/billing/portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? {Authorization: `Bearer ${accessToken}`} : {}),
        },
        body: JSON.stringify({orgId: workspace.organization.id}),
      });
      const json = (await resp.json().catch(() => ({}))) as {url?: string; error?: string};
      if (!resp.ok || !json.url) {
        pushToast({
          tone: 'error',
          title: json.error || 'Could not open billing portal.',
        });
        return;
      }
      window.location.href = json.url;
      return;
    }
    pushToast({
      tone: 'info',
      title: 'Billing portal opens Stripe Customer Portal in live mode.',
    });
  };

  const handleBuyScanPack = async () => {
    await handleStartBillingCheckout({purchaseType: 'scan_pack_250'});
  };

  const handleLoadMoreInventory = async () => {
    if (!workspace || loadingMoreInventory) return;
    const activeItems = workspace.inventoryItems.filter((i) => !i.deleted_at);
    const last = activeItems[activeItems.length - 1];
    if (!last) return;
    setLoadingMoreInventory(true);
    try {
      const nextRows = await loadMoreInventoryItems({
        orgId: workspace.organization.id,
        cursorCreatedAt: last.created_at,
        cursorId: last.id,
      });
      if (nextRows.length > 0) {
        setWorkspace((prev) => {
          if (!prev) return prev;
          const byId = new Map(prev.inventoryItems.map((item) => [item.id, item]));
          for (const row of nextRows) {
            if (!byId.has(row.id)) {
              byId.set(row.id, row);
            }
          }
          return {
            ...prev,
            inventoryItems: Array.from(byId.values()),
          };
        });
      }
    } finally {
      setLoadingMoreInventory(false);
    }
  };

  const handleResetDemo = () => {
    const fresh = resetDemoStore();
    setWorkspace(fresh);
  };

  const presentPutAwayOutcome = useCallback(
    (
      committedItems: PutAwayItemInput[],
      options?: {title?: string; subtitle?: string},
    ) => {
      if (committedItems.length === 0) return;
      const totalQty = committedItems.reduce(
        (sum, item) => sum + Math.max(1, item.quantity),
        0,
      );
      if (committedItems.length === 1 && totalQty <= 1) {
        const single = committedItems[0];
        const title = formatSingleCardPutAwayToastTitle({
          cardName: single.cardName,
          locationCode: single.locationCode,
          binCurrentCount: single.binCurrentCount,
          binCapacity: single.binCapacity,
        });
        pushToast({
          tone: 'success',
          groupKey: 'put-away-single',
          title,
          action: {
            label: 'View',
            onClick: () => {
              setNavPreset({
                inventoryItemIds: single.inventoryItemId
                  ? [single.inventoryItemId]
                  : undefined,
                inventoryLocationIds: single.locationId
                  ? [single.locationId]
                  : undefined,
              });
              setActiveView('inventory');
              if (typeof window !== 'undefined' && window.history?.pushState) {
                window.history.pushState(null, '', '/inventory');
              }
            },
          },
        });
        return;
      }

      setPutAwaySummaryState({
        open: true,
        items: committedItems,
        title: options?.title,
        subtitle: options?.subtitle,
      });
    },
    [pushToast],
  );

  const handleAddInventory = async (rawPayload: {
    item: Omit<InventoryItem, 'id' | 'org_id' | 'created_at' | 'updated_at' | 'location_id' | 'location_slot'>;
    locationId: string | null;
  }) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const activeCount = workspace.inventoryItems.filter((i) => !i.deleted_at).length;
    const invSummary = getInventoryUsageSummary(getCurrentBillingRecord(), activeCount);
    if (invSummary.isAtLimit && invSummary.limit !== null) {
      throw new Error(
        `Inventory limit reached (${invSummary.used.toLocaleString()} of ${invSummary.limit.toLocaleString()} slots). Upgrade to Scale or add +50k inventory slots.`,
      );
    }
    const catalogImageUrl = await resolveCatalogImageForNewItem(rawPayload.item);
    const payload = {
      ...rawPayload,
      item: {
        ...rawPayload.item,
        catalog_image_url: catalogImageUrl ?? rawPayload.item.catalog_image_url ?? null,
      },
    };
    let assignedLocationId = payload.locationId;
    let assignedSlot: string | null = null;
    const now = new Date().toISOString();

    if (payload.locationId && payload.locationId.startsWith('chaos:')) {
      const streams = workspace.chaosStreams ?? [];
      const targetStream =
        payload.locationId === 'chaos:auto'
          ? resolveChaosStreamForCard(streams, {
              game: payload.item.category,
              marketPrice: payload.item.market_price,
              finish: payload.item.finish,
              isGraded: Boolean(payload.item.grading_company),
            })
          : streams.find((s) => `chaos:${s.id}` === payload.locationId) ?? null;

      if (targetStream) {
        const chaosAlloc = allocateChaosSlot({
          stream: targetStream,
          locations: workspace.storageLocations,
          incomingQty: Math.max(1, payload.item.quantity),
          now,
        });
        const createdItems: InventoryItem[] = chaosAlloc.allocations.map((chunk, idx) => ({
          ...payload.item,
          source_currency: payload.item.source_currency ?? 'USD',
          market_price_usd:
            payload.item.market_price_usd !== undefined
              ? payload.item.market_price_usd
              : payload.item.market_price,
          id: crypto.randomUUID(),
          org_id: orgId,
          sku: idx === 0 ? payload.item.sku : `${payload.item.sku}-${idx + 1}`,
          quantity: chunk.quantity,
          location_id: chunk.bin.id,
          location_slot: chunk.slotCode,
          created_at: now,
          updated_at: now,
        }));
        await persistWorkspaceDiff(orgId, {
          chaosStreams: {upserts: [chaosAlloc.updatedStream]},
          storageLocations: {upserts: chaosAlloc.upsertedBins},
          inventoryItems: {upserts: createdItems},
        });
        await reloadCurrentOrg();
        const putAwayItems: PutAwayItemInput[] = chaosAlloc.allocations.map(
          (chunk, idx) => ({
            id: createdItems[idx].id,
            inventoryItemId: createdItems[idx].id,
            cardName: createdItems[idx].title,
            setName: createdItems[idx].set_name,
            cardNumber: createdItems[idx].card_number,
            finish: createdItems[idx].finish,
            condition: createdItems[idx].condition,
            quantity: chunk.quantity,
            imageUrl: createdItems[idx].image_url,
            locationId: chunk.bin.id,
            locationCode: chunk.slotCode,
            binCurrentCount: chunk.bin.current_slot_count ?? null,
            binCapacity: chunk.bin.slot_capacity ?? chunk.bin.max_capacity ?? null,
          }),
        );
        presentPutAwayOutcome(putAwayItems);
        return;
      }
      assignedLocationId = null;
    } else if (payload.locationId) {
      const alloc = await allocateLocationSlot(orgId, payload.locationId);
      assignedLocationId = alloc.locationId;
      assignedSlot = alloc.slotCode;
    }

    const newItem: InventoryItem = {
      ...payload.item,
      source_currency: payload.item.source_currency ?? 'USD',
      market_price_usd:
        payload.item.market_price_usd !== undefined
          ? payload.item.market_price_usd
          : payload.item.market_price,
      id: crypto.randomUUID(),
      org_id: orgId,
      location_id: assignedLocationId,
      location_slot: assignedSlot,
      created_at: now,
      updated_at: now,
    };

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: [newItem]},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Staff',
            action: 'inventory.created',
            entity_type: 'inventory_item',
            entity_id: newItem.id,
            summary: `Added ${newItem.title} (${newItem.sku}) to ${assignedSlot || 'unassigned'}.`,
            metadata: {sku: newItem.sku, slot: assignedSlot},
            created_at: now,
          },
        ],
      },
    });

    await reloadCurrentOrg();

    const assignedLoc = assignedLocationId
      ? workspace.storageLocations.find((l) => l.id === assignedLocationId)
      : undefined;
    const binCapacity = assignedLoc
      ? (assignedLoc.slot_capacity ?? assignedLoc.max_capacity ?? null)
      : null;
    const binCurrentCount = assignedLoc
      ? (assignedLoc.current_slot_count ?? assignedLoc.last_sequence_num ?? 0) +
        Math.max(1, newItem.quantity)
      : null;

    presentPutAwayOutcome([
      {
        id: newItem.id,
        inventoryItemId: newItem.id,
        cardName: newItem.title,
        setName: newItem.set_name,
        cardNumber: newItem.card_number,
        finish: newItem.finish,
        condition: newItem.condition,
        quantity: Math.max(1, newItem.quantity),
        imageUrl: newItem.image_url,
        locationId: assignedLocationId,
        locationCode: assignedSlot,
        binCurrentCount,
        binCapacity,
      },
    ]);
  };

  const handleUpdateInventoryItem = async (item: InventoryItem) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const previous = workspace.inventoryItems.find((i) => i.id === item.id);
    const now = new Date().toISOString();
    const qtyChanged = previous && previous.quantity !== item.quantity;
    const updatedListings = qtyChanged
      ? workspace.marketplaceListings
          .filter((l) => l.inventory_item_id === item.id)
          .map((l) => ({
            ...l,
            listed_quantity: Math.min(l.listed_quantity, item.quantity),
            status: item.quantity <= 0 ? ('sold_out' as const) : l.status,
            updated_at: now,
          }))
      : [];
    const syncJobs = qtyChanged
      ? buildCrossChannelSyncJobs({
          orgId,
          inventoryItemId: item.id,
          sku: item.sku,
          newQuantity: item.quantity,
          connections: workspace.marketplaceConnections,
          listings: workspace.marketplaceListings,
        })
      : [];

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: [{...item, updated_at: now}]},
      marketplaceListings: updatedListings.length > 0 ? {upserts: updatedListings} : undefined,
      syncQueue: syncJobs.length > 0 ? {upserts: syncJobs} : undefined,
    });
    await reloadCurrentOrg();
  };

  const handleBulkUpdateInventoryItems = async (items: InventoryItem[]) => {
    if (!workspace || items.length === 0) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    await persistWorkspaceDiff(orgId, {
      inventoryItems: {
        upserts: items.map((item) => ({...item, updated_at: now})),
      },
    });
    await reloadCurrentOrg();
  };

  const handleDeleteInventoryItem = async (itemId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      inventoryItems: {deleteIds: [itemId]},
    });
    await reloadCurrentOrg();
  };

  const handleBulkDeleteInventoryItems = async (itemIds: string[]) => {
    if (!workspace || itemIds.length === 0) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      inventoryItems: {deleteIds: itemIds},
    });
    await reloadCurrentOrg();
  };

  const handleAllocateNextSlot = async (locationId: string) => {
    if (!workspace) {
      return '';
    }
    const alloc = await allocateLocationSlot(workspace.organization.id, locationId);
    await reloadCurrentOrg();
    return alloc.slotCode;
  };

  const handleCreateLocationWithId = async (payload: {
    name: string;
    prefix: string;
    zone: string;
    maxCapacity: number;
    nextPrefix: string | null;
    pickSequence?: number;
    slotCapacity?: number | null;
  }): Promise<string | undefined> => {
    if (!workspace) {
      return undefined;
    }
    const now = new Date().toISOString();
    const newId = crypto.randomUUID();
    await persistWorkspaceDiff(workspace.organization.id, {
      storageLocations: {
        upserts: [
          {
            id: newId,
            org_id: workspace.organization.id,
            name: payload.name,
            prefix: payload.prefix,
            zone: payload.zone,
            pick_sequence: payload.pickSequence ?? (workspace.storageLocations.length + 1) * 10,
            slot_capacity: payload.slotCapacity ?? payload.maxCapacity,
            current_slot_count: 0,
            max_capacity: payload.maxCapacity,
            last_sequence_num: 0,
            next_prefix: payload.nextPrefix,
            is_active: true,
            created_at: now,
            updated_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
    return newId;
  };

  const handleCreateLocation = async (payload: {
    name: string;
    prefix: string;
    zone: string;
    maxCapacity: number;
    nextPrefix: string | null;
    pickSequence?: number;
    slotCapacity?: number | null;
  }): Promise<void> => {
    await handleCreateLocationWithId(payload);
  };

  const handleUpdateLocation = async (location: StorageLocation) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      storageLocations: {upserts: [location]},
    });
    await reloadCurrentOrg();
  };

  const handleSaveChaosStream = async (stream: import('@/src/types/domain').ChaosStream) => {
    if (!workspace) return;
    await persistWorkspaceDiff(workspace.organization.id, {
      chaosStreams: {upserts: [stream]},
    });
    await reloadCurrentOrg();
  };

  const handleDeleteChaosStream = async (streamId: string) => {
    if (!workspace) return;
    await persistWorkspaceDiff(workspace.organization.id, {
      chaosStreams: {deleteIds: [streamId]},
    });
    await reloadCurrentOrg();
  };

  const handleAutoAssignUnassigned = async (): Promise<{
    assignedCount: number;
    skippedCount: number;
  }> => {
    if (!workspace) return {assignedCount: 0, skippedCount: 0};
    const unassigned = workspace.inventoryItems.filter(
      (i) => i.status !== 'archived' && !i.deleted_at && (!i.location_slot || !i.location_id),
    );
    if (unassigned.length === 0) return {assignedCount: 0, skippedCount: 0};

    const now = new Date().toISOString();
    const workingStreams = (workspace.chaosStreams ?? []).map((s) => ({...s}));
    const workingLocations = workspace.storageLocations.map((l) => ({...l}));
    const changedStreamIds = new Set<string>();
    const changedLocationIds = new Set<string>();
    const updatedItems: InventoryItem[] = [];
    let skippedCount = 0;

    for (const item of unassigned) {
      const matched = resolveChaosStreamForCard(workingStreams, {
        game: item.category,
        marketPrice: item.market_price,
        finish: item.finish,
        isGraded: Boolean(item.grading_company || item.grade_value),
      });
      if (!matched) {
        skippedCount += 1;
        continue;
      }

      const chaosAlloc = allocateChaosSlot({
        stream: matched,
        locations: workingLocations,
        incomingQty: Math.max(1, item.quantity || 1),
        now,
      });

      const sIdx = workingStreams.findIndex((s) => s.id === matched.id);
      if (sIdx >= 0) {
        workingStreams[sIdx] = chaosAlloc.updatedStream;
        changedStreamIds.add(matched.id);
      }

      for (const bin of chaosAlloc.upsertedBins) {
        const bIdx = workingLocations.findIndex((l) => l.id === bin.id);
        if (bIdx >= 0) {
          workingLocations[bIdx] = bin;
        } else {
          workingLocations.push(bin);
        }
        changedLocationIds.add(bin.id);
      }

      updatedItems.push({
        ...item,
        location_id: chaosAlloc.primaryBin.id,
        location_slot: chaosAlloc.primarySlotCode,
        updated_at: now,
      });
    }

    if (updatedItems.length > 0) {
      await persistWorkspaceDiff(workspace.organization.id, {
        inventoryItems: {upserts: updatedItems},
        chaosStreams:
          changedStreamIds.size > 0
            ? {upserts: workingStreams.filter((s) => changedStreamIds.has(s.id))}
            : undefined,
        storageLocations:
          changedLocationIds.size > 0
            ? {upserts: workingLocations.filter((l) => changedLocationIds.has(l.id))}
            : undefined,
      });
      await reloadCurrentOrg();
    }

    return {assignedCount: updatedItems.length, skippedCount};
  };

  const handleDeleteLocation = async (
    locationId: string,
    destinationLocationId?: string | null,
  ) => {
    if (!workspace) {
      return;
    }
    const sourceLocation = workspace.storageLocations.find((l) => l.id === locationId);
    if (!sourceLocation) {
      return;
    }

    const plan = planDeleteLocationWithReassignment({
      sourceLocation,
      destinationLocationId: destinationLocationId ?? null,
      locations: workspace.storageLocations,
      inventoryItems: workspace.inventoryItems,
    });

    const now = new Date().toISOString();
    await persistWorkspaceDiff(workspace.organization.id, {
      ...(plan.updatedItems.length > 0
        ? {inventoryItems: {upserts: plan.updatedItems}}
        : {}),
      storageLocations: {
        ...(plan.updatedLocations.length > 0 ? {upserts: plan.updatedLocations} : {}),
        deleteIds: [locationId],
      },
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: workspace.organization.id,
            actor_user_id: null,
            actor_label: userEmail || 'Owner',
            action: 'storage.location_deleted',
            entity_type: 'storage_location',
            entity_id: locationId,
            summary:
              plan.movedCount > 0 && plan.destinationName
                ? `Deleted ${sourceLocation.name} and reassigned ${plan.movedCount} card(s) to sequential slots in ${plan.destinationName}.`
                : plan.movedCount > 0
                  ? `Deleted ${sourceLocation.name} and unassigned ${plan.movedCount} card(s).`
                  : `Deleted empty storage box ${sourceLocation.name}.`,
            metadata: {
              source_location_id: locationId,
              destination_location_id: destinationLocationId ?? null,
              moved_count: plan.movedCount,
            },
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleMergeDuplicateGroup = async (items: InventoryItem[]) => {
    if (!workspace || items.length < 2) {
      return;
    }
    const {mergedItem, deleteIds} = mergeDuplicateGroup(items);
    const now = new Date().toISOString();
    await persistWorkspaceDiff(workspace.organization.id, {
      inventoryItems: {
        upserts: [mergedItem],
        deleteIds,
      },
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: workspace.organization.id,
            actor_user_id: null,
            actor_label: userEmail || 'Cleanup',
            action: 'inventory.merged_duplicates',
            entity_type: 'inventory_item',
            entity_id: mergedItem.id,
            summary: `Merged ${items.length} duplicate entries of ${mergedItem.title} (Qty ${mergedItem.quantity}).`,
            metadata: {deleted_ids: deleteIds},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleImportCsvRows = async (
    rows: ParsedCsvImportRow[],
    locationId: string | null,
  ) => {
    if (!workspace || rows.length === 0) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const newItems: InventoryItem[] = [];
    const currencyCtx = getOrgCurrencyContext(workspace.organization);
    const hasActiveRules = workspace.repricingRules.some((r) => r.is_active);

    for (const row of rows) {
      const alloc = locationId ? await allocateLocationSlot(orgId, locationId) : null;
      const baseItem: InventoryItem = {
        id: crypto.randomUUID(),
        org_id: orgId,
        sku: row.sku,
        category: row.category,
        title: row.title,
        set_name: row.setName,
        card_number: row.cardNumber,
        condition: row.condition,
        finish: row.finish,
        language: row.language,
        grading_company: null,
        grade_value: null,
        quantity: row.quantity,
        is_bulk: false,
        cost_basis: row.costBasis,
        market_price: row.listPrice,
        market_price_usd: row.listPrice,
        list_price: row.listPrice ?? 0,
        location_id: alloc?.locationId ?? null,
        location_slot: alloc?.slotCode ?? null,
        image_url: null,
        status: row.quantity === 0 ? 'sold_out' : 'in_stock',
        notes: row.tcgplayerId ? `TCGPLAYER:${row.tcgplayerId}` : 'Imported via CSV wizard.',
        tcgplayer_id: row.tcgplayerId,
        created_at: now,
        updated_at: now,
      };
      if (row.listPrice && row.listPrice > 0 && hasActiveRules) {
        baseItem.list_price = computeDefaultIntakeListPrice({
          item: baseItem,
          rules: workspace.repricingRules,
          feeConfigs: workspace.platformFeeConfigs,
          currencyCtx,
        });
      }
      newItems.push(baseItem);
    }

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: newItems},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'CSV Import',
            action: 'inventory.csv_imported',
            entity_type: 'inventory_item',
            entity_id: newItems[0]?.id ?? null,
            summary: `Imported ${newItems.length} item(s) via CSV Import Wizard.`,
            metadata: {count: newItems.length},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleSaveSiftRule = async (rule: SiftRule) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      siftRules: {upserts: [rule]},
    });
    await reloadCurrentOrg();
  };

  const handleDeleteSiftRule = async (ruleId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      siftRules: {deleteIds: [ruleId]},
    });
    await reloadCurrentOrg();
  };

  const handleUpdateSiftBin = async (bin: SiftBin) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      siftBins: {upserts: [bin]},
    });
    await reloadCurrentOrg();
  };

  const handleBinItemAction = async (
    scanItem: ScanItem,
    action: BinItemActionType,
    channelSelections?: BinListChannelSelection[],
  ) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();

    if (action === 'skip') {
      await persistWorkspaceDiff(orgId, {
        scanItems: {deleteIds: [scanItem.id]},
      });
      await reloadCurrentOrg();
      return;
    }

    const isBulk = action === 'mark_bulk';
    const assignedBin = workspace.siftBins.find((b) => b.id === scanItem.assigned_bin_id);
    const bulkLocation = workspace.storageLocations.find((l) => l.prefix === 'BLK');
    const targetLocationId = isBulk
      ? (bulkLocation?.id ?? workspace.storageLocations[0]?.id ?? null)
      : (assignedBin?.destination_location_id ?? workspace.storageLocations[0]?.id ?? null);

    const alloc = targetLocationId ? await allocateLocationSlot(orgId, targetLocationId) : null;
    const payload = scanItem.raw_ai_payload ?? {};
    const finish = typeof payload.finish === 'string' && payload.finish ? payload.finish : 'normal';
    const newInvId = crypto.randomUUID();

    const newItem: InventoryItem = {
      id: newInvId,
      org_id: orgId,
      sku: `SFT-${(scanItem.card_number || 'CARD').replace(/[^A-Za-z0-9-]/g, '')}-${newInvId.slice(0, 6).toUpperCase()}`,
      category: scanItem.category,
      title: scanItem.title,
      set_name: scanItem.set_name,
      card_number: scanItem.card_number,
      condition: scanItem.condition,
      finish,
      grading_company: null,
      grade_value: null,
      quantity: 1,
      is_bulk: isBulk,
      cost_basis: 0,
      market_price: scanItem.estimated_price,
      list_price: scanItem.estimated_price,
      location_id: alloc?.locationId ?? null,
      location_slot: alloc?.slotCode ?? null,
      image_url: scanItem.image_url,
      scan_image_url: scanItem.image_url,
      catalog_image_url: extractCatalogImageFromScanItem(scanItem),
      listing_image_source: 'auto',
      status: action === 'add_and_list' ? 'listed' : 'in_stock',
      notes: `Committed from Scan & Sift (${assignedBin?.name ?? 'Bin'}).`,
      created_at: now,
      updated_at: now,
    };

    if (
      runtimeMode === 'supabase' &&
      scanItem.image_url &&
      workspace.organization.settings?.watermarkEnabled
    ) {
      try {
        const wm = await applyAutoWatermarkToScanUrl({
          scanUrl: scanItem.image_url,
          orgId,
          itemId: newItem.id,
          settings: {
            enabled: workspace.organization.settings.watermarkEnabled,
            text: workspace.organization.settings.watermarkText,
            position: workspace.organization.settings.watermarkPosition,
            opacity: workspace.organization.settings.watermarkOpacity,
          },
          shopName: workspace.organization.name,
          source: 'scan',
        });
        if (wm?.watermarkedUrl) newItem.watermarked_image_url = wm.watermarkedUrl;
      } catch {
        // Watermark generation is best-effort and never blocks intake.
      }
    }

    const newListings: MarketplaceListing[] = [];
    const syncJobs: MarketplaceSyncQueueItem[] = [];
    let livePublishJobCount = 0;

    if (action === 'add_and_list') {
      const effectiveSelections: BinListChannelSelection[] =
        channelSelections && channelSelections.length > 0
          ? channelSelections
          : workspace.marketplaceConnections
              .filter((c) => c.status === 'connected')
              .map((c) => ({platform: c.platform, templateId: ''}));

      const fallbackSelections: BinListChannelSelection[] =
        effectiveSelections.length > 0
          ? effectiveSelections
          : [{platform: 'ebay', templateId: ''}];

      const currencyCtx = getOrgCurrencyContext(workspace.organization);
      const baseUsdPrice = scanItem.estimated_price > 0 ? scanItem.estimated_price : 0.99;

      for (const sel of fallbackSelections) {
        const conn =
          workspace.marketplaceConnections.find((c) => c.platform === sel.platform) ?? null;
        const isLiveChannel = conn?.status === 'connected' && conn.mode === 'live';
        const limitCheck = checkChannelListingLimit({
          platform: sel.platform,
          existingListings: workspace.marketplaceListings,
          settings: conn?.settings ?? readLocalMarketplaceSettings(orgId, sel.platform),
        });
        if (!limitCheck.allowed) {
          throw new Error(limitCheck.message ?? 'Listing limit reached for this channel.');
        }
        const tpl =
          workspace.listingTemplates.find((t) => t.id === sel.templateId) ??
          workspace.listingTemplates.find((t) => t.platform === sel.platform && t.is_default) ??
          workspace.listingTemplates.find((t) => t.platform === sel.platform) ??
          null;
        const channelCurrency = getChannelCurrency(
          sel.platform,
          workspace.platformFeeConfigs,
          currencyCtx.baseCurrency,
        );
        const listPrice =
          convertAmount(
            baseUsdPrice,
            'USD',
            channelCurrency,
            currencyCtx.fxRates,
            currencyCtx.fxBufferPct,
          ) ?? baseUsdPrice;

        const rendered = tpl
          ? renderListingTemplate(tpl, {
              ...inventoryItemToTemplateInput(newItem),
              rarity: typeof payload.rarity === 'string' ? payload.rarity : '',
            })
          : {
              title: `${newItem.title} ${newItem.set_name} #${newItem.card_number} ${newItem.condition}`.trim(),
              wasTruncated: false,
              description: `Stored in slot ${alloc?.slotCode ?? 'Pending'}.`,
              tags: [newItem.category],
              condition: newItem.condition,
              categoryConfig: {},
              shippingConfig: {},
              platformAttributes: {},
              warnings: [],
            };

        const calc = calculatePlatformFees(
          sel.platform,
          listPrice,
          workspace.platformFeeConfigs,
        );
        const listingId = crypto.randomUUID();
        newListings.push({
          id: listingId,
          org_id: orgId,
          inventory_item_id: newInvId,
          connection_id: conn?.id ?? null,
          platform: sel.platform,
          currency: channelCurrency,
          external_listing_id: isLiveChannel
            ? null
            : `DL-${sel.platform.slice(0, 3).toUpperCase()}-${Math.floor(10000 + Math.random() * 90000)}`,
          status: isLiveChannel ? 'pending' : 'active',
          listed_price: listPrice,
          listed_quantity: 1,
          estimated_fees: calc.estimatedFees,
          estimated_earnings: calc.estimatedEarnings,
          template_id: tpl?.id ?? null,
          rendered_title: rendered.title,
          rendered_description: rendered.description,
          rendered_payload: {
            tags: rendered.tags,
            condition: rendered.condition,
            categoryConfig: rendered.categoryConfig,
            shippingConfig: rendered.shippingConfig,
            platformAttributes: rendered.platformAttributes,
          },
          last_synced_at: isLiveChannel ? null : now,
          created_at: now,
          updated_at: now,
        });

        if (isLiveChannel) livePublishJobCount += 1;
        syncJobs.push({
          id: crypto.randomUUID(),
          org_id: orgId,
          connection_id: conn?.id ?? null,
          listing_id: listingId,
          platform: sel.platform,
          operation: 'publish_listing',
          payload: {
            inventoryItemId: newInvId,
            sku: newItem.sku,
            imageUrl:
              resolveListingImageUrl(
                {...newItem, list_price: listPrice},
                workspace.organization.settings,
              ) ?? undefined,
            title: rendered.title,
            description: rendered.description,
            price: listPrice,
            quantity: 1,
            condition: rendered.condition,
            tags: rendered.tags,
          },
          status: isLiveChannel ? 'queued' : 'succeeded',
          attempts: isLiveChannel ? 0 : 1,
          max_attempts: 5,
          next_attempt_at: now,
          last_error: null,
          created_at: now,
          updated_at: now,
        });
      }
    }

    const assignedLoc = alloc?.locationId
      ? workspace.storageLocations.find((l) => l.id === alloc.locationId)
      : undefined;
    const binCapacity = assignedLoc
      ? (assignedLoc.slot_capacity ?? assignedLoc.max_capacity ?? null)
      : null;
    const binCurrentCount = assignedLoc
      ? (assignedLoc.current_slot_count ?? assignedLoc.last_sequence_num ?? 0) + 1
      : null;

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: [newItem]},
      marketplaceListings: newListings.length > 0 ? {upserts: newListings} : undefined,
      syncQueue: syncJobs.length > 0 ? {upserts: syncJobs} : undefined,
      scanItems: {
        upserts: [
          {
            ...scanItem,
            inventory_item_id: newInvId,
            status: 'committed',
            raw_ai_payload: {
              ...(scanItem.raw_ai_payload && typeof scanItem.raw_ai_payload === 'object'
                ? scanItem.raw_ai_payload
                : {}),
              location_code: alloc?.slotCode ?? null,
              location_id: alloc?.locationId ?? null,
              bin_current_count: binCurrentCount,
              bin_capacity: binCapacity,
              location_summary: {
                location_code: alloc?.slotCode ?? null,
                location_id: alloc?.locationId ?? null,
                bin_current_count: binCurrentCount,
                bin_capacity: binCapacity,
              },
            },
            updated_at: now,
          },
        ],
      },
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Scan & Sift',
            action: `scan_sift.${action}`,
            entity_type: 'inventory_item',
            entity_id: newInvId,
            summary: `Processed ${newItem.title} via Scan & Sift (${action.replace(/_/g, ' ')}).`,
            metadata: {slot: alloc?.slotCode ?? null, channels: newListings.map((l) => l.platform)},
            created_at: now,
          },
        ],
      },
    });
    let syncError: unknown = null;
    try {
      await triggerPublishSync(orgId, livePublishJobCount);
    } catch (err) {
      syncError = err;
    }
    await reloadCurrentOrg();
    if (syncError) throw syncError;

    presentPutAwayOutcome([
      {
        id: newItem.id,
        inventoryItemId: newItem.id,
        cardName: newItem.title,
        setName: newItem.set_name,
        cardNumber: newItem.card_number,
        finish: newItem.finish,
        condition: newItem.condition,
        quantity: 1,
        imageUrl: newItem.image_url,
        locationId: alloc?.locationId ?? null,
        locationCode: alloc?.slotCode ?? null,
        binCurrentCount,
        binCapacity,
      },
    ]);
  };

  const handleSavePriceRule = async (rule: PriceRule) => {
    if (!workspace) return;
    await persistWorkspaceDiff(workspace.organization.id, {
      priceRules: {upserts: [rule]},
    });
    await reloadCurrentOrg();
  };

  const handleDeletePriceRule = async (ruleId: string) => {
    if (!workspace) return;
    await persistWorkspaceDiff(workspace.organization.id, {
      priceRules: {deleteIds: [ruleId]},
    });
    await reloadCurrentOrg();
  };

  const handleEvaluatePriceRules = async (dryRun: boolean) => {
    if (!workspace) {
      return {queuedCount: 0, autoAppliedCount: 0, candidates: []};
    }
    const orgId = workspace.organization.id;
    const nowIso = new Date().toISOString();
    const evalRes = evaluateRepricingRules({
      items: workspace.inventoryItems,
      rules: workspace.priceRules ?? [],
    });

    if (dryRun || evalRes.candidates.length === 0) {
      return {
        queuedCount: evalRes.candidates.filter((c) => c.effectiveApprovalMode === 'queue').length,
        autoAppliedCount: evalRes.candidates.filter((c) => c.effectiveApprovalMode === 'auto').length,
        candidates: evalRes.candidates,
      };
    }

    const existingPending = workspace.pendingPriceChanges ?? [];
    const pendingUpserts: PendingPriceChange[] = [];
    const itemUpserts: InventoryItem[] = [];
    const logInserts: PriceChangeLogEntry[] = [];

    for (const c of evalRes.candidates) {
      if (c.effectiveApprovalMode === 'queue') {
        const match = existingPending.find(
          (p) => p.inventory_item_id === c.inventoryItemId && p.status === 'pending',
        );
        pendingUpserts.push({
          id: match?.id ?? crypto.randomUUID(),
          org_id: orgId,
          inventory_item_id: c.inventoryItemId,
          rule_id: c.ruleId,
          old_price: c.oldPrice,
          proposed_price: c.proposedPrice,
          market_price_at_eval: c.marketPriceAtEval,
          reason: c.reason,
          status: 'pending',
          reviewed_at: null,
          created_at: match?.created_at ?? nowIso,
        });
      } else {
        const inv = workspace.inventoryItems.find((i) => i.id === c.inventoryItemId);
        if (inv) {
          itemUpserts.push({
            ...inv,
            list_price: c.proposedPrice,
            last_repriced_at: nowIso,
            updated_at: nowIso,
          });
          logInserts.push({
            id: crypto.randomUUID(),
            org_id: orgId,
            inventory_item_id: inv.id,
            rule_id: c.ruleId,
            old_price: c.oldPrice,
            new_price: c.proposedPrice,
            reason: c.reason,
            applied_by: 'rule_auto',
            applied_at: nowIso,
          });
        }
      }
    }

    await persistWorkspaceDiff(orgId, {
      ...(pendingUpserts.length > 0 ? {pendingPriceChanges: {upserts: pendingUpserts}} : {}),
      ...(itemUpserts.length > 0 ? {inventoryItems: {upserts: itemUpserts}} : {}),
      ...(logInserts.length > 0 ? {priceChangeLogs: {inserts: logInserts}} : {}),
    });
    await reloadCurrentOrg();

    return {
      queuedCount: pendingUpserts.length,
      autoAppliedCount: itemUpserts.length,
      candidates: evalRes.candidates,
    };
  };

  const handleApprovePendingPriceChanges = async (changeIds: string[]) => {
    if (!workspace || changeIds.length === 0) return [];
    const orgId = workspace.organization.id;
    const nowIso = new Date().toISOString();
    const idSet = new Set(changeIds);
    const targets = (workspace.pendingPriceChanges ?? []).filter(
      (p) => idSet.has(p.id) && p.status === 'pending',
    );
    if (targets.length === 0) return [];

    const pendingUpserts: PendingPriceChange[] = [];
    const itemUpserts: InventoryItem[] = [];
    const logInserts: PriceChangeLogEntry[] = [];
    const undoRecords: Array<{changeId: string; itemId: string; oldPrice: number}> = [];

    for (const p of targets) {
      const inv = workspace.inventoryItems.find((i) => i.id === p.inventory_item_id);
      if (inv) {
        undoRecords.push({
          changeId: p.id,
          itemId: inv.id,
          oldPrice: inv.list_price,
        });
        itemUpserts.push({
          ...inv,
          list_price: p.proposed_price,
          last_repriced_at: nowIso,
          updated_at: nowIso,
        });
        logInserts.push({
          id: crypto.randomUUID(),
          org_id: orgId,
          inventory_item_id: inv.id,
          rule_id: p.rule_id,
          old_price: inv.list_price,
          new_price: p.proposed_price,
          reason: p.reason,
          applied_by: 'user_approved',
          applied_at: nowIso,
        });
      }
      pendingUpserts.push({
        ...p,
        status: 'approved',
        reviewed_at: nowIso,
      });
    }

    await persistWorkspaceDiff(orgId, {
      pendingPriceChanges: {upserts: pendingUpserts},
      inventoryItems: {upserts: itemUpserts},
      priceChangeLogs: {inserts: logInserts},
    });
    await reloadCurrentOrg();
    return undoRecords;
  };

  const handleRejectPendingPriceChanges = async (changeIds: string[]) => {
    if (!workspace || changeIds.length === 0) return;
    const nowIso = new Date().toISOString();
    const idSet = new Set(changeIds);
    const targets = (workspace.pendingPriceChanges ?? []).filter(
      (p) => idSet.has(p.id) && p.status === 'pending',
    );
    if (targets.length === 0) return;
    await persistWorkspaceDiff(workspace.organization.id, {
      pendingPriceChanges: {
        upserts: targets.map((p) => ({
          ...p,
          status: 'rejected' as const,
          reviewed_at: nowIso,
        })),
      },
    });
    await reloadCurrentOrg();
  };

  const handleUndoApprovedPriceChanges = async (
    items: Array<{changeId: string; itemId: string; oldPrice: number}>,
  ) => {
    if (!workspace || items.length === 0) return;
    const nowIso = new Date().toISOString();
    const itemUpserts: InventoryItem[] = [];
    const pendingUpserts: PendingPriceChange[] = [];
    for (const rec of items) {
      const inv = workspace.inventoryItems.find((i) => i.id === rec.itemId);
      if (inv) {
        itemUpserts.push({
          ...inv,
          list_price: rec.oldPrice,
          updated_at: nowIso,
        });
      }
      const pending = (workspace.pendingPriceChanges ?? []).find((p) => p.id === rec.changeId);
      if (pending) {
        pendingUpserts.push({
          ...pending,
          status: 'pending',
          reviewed_at: null,
        });
      }
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      inventoryItems: {upserts: itemUpserts},
      pendingPriceChanges: {upserts: pendingUpserts},
    });
    await reloadCurrentOrg();
  };

  const handleApproveProposal = async (proposalId: string) => {
    if (!workspace) {
      return;
    }
    const prop = workspace.repricingProposals.find((p) => p.id === proposalId);
    const listing = workspace.marketplaceListings.find((l) => l.id === prop?.listing_id);
    if (!prop || !listing) {
      return;
    }
    const calc = calculatePlatformFees(
      listing.platform,
      prop.proposed_price,
      workspace.platformFeeConfigs,
    );
    const now = new Date().toISOString();
    await persistWorkspaceDiff(workspace.organization.id, {
      marketplaceListings: {
        upserts: [
          {
            ...listing,
            listed_price: prop.proposed_price,
            estimated_fees: calc.estimatedFees,
            estimated_earnings: calc.estimatedEarnings,
            updated_at: now,
          },
        ],
      },
      repricingProposals: {
        upserts: [{...prop, status: 'applied', updated_at: now}],
      },
    });
    await reloadCurrentOrg();
  };

  const handleRejectProposal = async (proposalId: string) => {
    if (!workspace) {
      return;
    }
    const prop = workspace.repricingProposals.find((p) => p.id === proposalId);
    if (!prop) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      repricingProposals: {
        upserts: [{...prop, status: 'rejected', updated_at: new Date().toISOString()}],
      },
    });
    await reloadCurrentOrg();
  };

  const handleConfirmScanItem = async (scanItemId: string) => {
    if (!workspace) {
      return;
    }
    const scanItem = workspace.scanItems.find((s) => s.id === scanItemId);
    if (!scanItem) {
      return;
    }
    const orgId = workspace.organization.id;
    const defaultLoc = workspace.storageLocations[0];
    const workingLocations = workspace.storageLocations.map((l) => ({...l}));
    const workingStreams = (workspace.chaosStreams ?? []).map((s) => ({...s}));
    const updatedLocationIds = new Set<string>();
    const updatedStreamIds = new Set<string>();
    const alloc = defaultLoc ? await allocateLocationSlot(orgId, defaultLoc.id) : null;
    const now = new Date().toISOString();
    const newInvId = crypto.randomUUID();

    const cleanedName = stripTrailingCollectorNumber(scanItem.title) || scanItem.title;
    const cleanedNum = cleanCollectorNumber(scanItem.card_number);
    const rawPayloadRarity =
      scanItem.raw_ai_payload &&
      typeof scanItem.raw_ai_payload === 'object' &&
      'rarity' in scanItem.raw_ai_payload &&
      typeof (scanItem.raw_ai_payload as {rarity?: unknown}).rarity === 'string'
        ? (scanItem.raw_ai_payload as {rarity: string}).rarity
        : null;

    const newItem: InventoryItem = {
      id: newInvId,
      org_id: orgId,
      sku: `SCN-${(cleanedNum || 'CARD').replace(/[^A-Za-z0-9-]/g, '')}-${newInvId.slice(0, 6).toUpperCase()}`,
      category: scanItem.category,
      title: cleanedName,
      card_name: cleanedName,
      set_name: scanItem.set_name,
      card_number: cleanedNum,
      collector_number: cleanedNum,
      rarity: sanitizeRarityValue(rawPayloadRarity),
      condition: scanItem.condition,
      finish: 'Regular',
      grading_company: null,
      grade_value: null,
      quantity: 1,
      is_bulk: false,
      cost_basis: 0,
      market_price: scanItem.estimated_price,
      market_price_usd: scanItem.estimated_price,
      source_currency: 'USD',
      list_price: 0,
      location_id: alloc?.locationId ?? null,
      location_slot: alloc?.slotCode ?? null,
      image_url: scanItem.image_url,
      scan_image_url: scanItem.image_url,
      catalog_image_url: extractCatalogImageFromScanItem(scanItem),
      listing_image_source: 'auto',
      status: 'in_stock',
      notes: 'Committed from scan session.',
      created_at: now,
      updated_at: now,
    };
    if (scanItem.estimated_price > 0) {
      newItem.list_price = computeDefaultIntakeListPrice({
        item: newItem,
        rules: workspace.repricingRules,
        feeConfigs: workspace.platformFeeConfigs,
        currencyCtx: getOrgCurrencyContext(workspace.organization),
      });
    }

    const assignedLoc = alloc?.locationId
      ? workspace.storageLocations.find((l) => l.id === alloc.locationId)
      : undefined;
    const binCapacity = assignedLoc
      ? (assignedLoc.slot_capacity ?? assignedLoc.max_capacity ?? null)
      : null;
    const binCurrentCount = assignedLoc
      ? (assignedLoc.current_slot_count ?? assignedLoc.last_sequence_num ?? 0) + 1
      : null;

    if (
      runtimeMode === 'supabase' &&
      newItem.scan_image_url &&
      workspace.organization.settings?.watermarkEnabled
    ) {
      try {
        const wm = await applyAutoWatermarkToScanUrl({
          scanUrl: newItem.scan_image_url,
          orgId,
          itemId: newItem.id,
          settings: {
            enabled: workspace.organization.settings.watermarkEnabled,
            text: workspace.organization.settings.watermarkText,
            position: workspace.organization.settings.watermarkPosition,
            opacity: workspace.organization.settings.watermarkOpacity,
          },
          shopName: workspace.organization.name,
          source: 'scan',
        });
        if (wm?.watermarkedUrl) newItem.watermarked_image_url = wm.watermarkedUrl;
      } catch {
        // Watermark generation is best-effort and never blocks intake.
      }
    }

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {
        upserts: [newItem],
      },
      scanItems: {
        upserts: [
          {
            ...scanItem,
            inventory_item_id: newInvId,
            status: 'committed',
            raw_ai_payload: {
              ...(scanItem.raw_ai_payload && typeof scanItem.raw_ai_payload === 'object'
                ? scanItem.raw_ai_payload
                : {}),
              location_code: alloc?.slotCode ?? null,
              location_id: alloc?.locationId ?? null,
              bin_current_count: binCurrentCount,
              bin_capacity: binCapacity,
              location_summary: {
                location_code: alloc?.slotCode ?? null,
                location_id: alloc?.locationId ?? null,
                bin_current_count: binCurrentCount,
                bin_capacity: binCapacity,
              },
            },
            updated_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();

    presentPutAwayOutcome([
      {
        id: newItem.id,
        inventoryItemId: newItem.id,
        cardName: newItem.title,
        setName: newItem.set_name,
        cardNumber: newItem.card_number,
        finish: newItem.finish,
        condition: newItem.condition,
        quantity: 1,
        imageUrl: newItem.image_url,
        locationId: alloc?.locationId ?? null,
        locationCode: alloc?.slotCode ?? null,
        binCurrentCount,
        binCapacity,
      },
    ]);
  };

  const handleUpdateListingPrice = async (listing: MarketplaceListing, newPrice: number) => {
    if (!workspace) {
      return;
    }
    const calc = calculatePlatformFees(
      listing.platform,
      newPrice,
      workspace.platformFeeConfigs,
    );
    const inv = workspace.inventoryItems.find((i) => i.id === listing.inventory_item_id);
    const now = new Date().toISOString();
    await persistWorkspaceDiff(workspace.organization.id, {
      marketplaceListings: {
        upserts: [
          {
            ...listing,
            listed_price: newPrice,
            estimated_fees: calc.estimatedFees,
            estimated_earnings: calc.estimatedEarnings,
            manual_price_override: true,
            updated_at: now,
          },
        ],
      },
      inventoryItems: inv
        ? {upserts: [{...inv, manual_price_override: true, updated_at: now}]}
        : undefined,
    });
    await reloadCurrentOrg();
  };

  const handleCreateMultiChannelListings = async (payload: MultiChannelCreatePayload) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const inv = workspace.inventoryItems.find((i) => i.id === payload.inventoryItemId);
    if (!inv) {
      return;
    }
    const now = new Date().toISOString();
    const upserts: MarketplaceListing[] = [];
    const syncJobs: MarketplaceSyncQueueItem[] = [];
    let livePublishJobCount = 0;

    for (const ch of payload.channels) {
      const existing = workspace.marketplaceListings.find(
        (l) => l.inventory_item_id === inv.id && l.platform === ch.platform,
      );
      const conn =
        workspace.marketplaceConnections.find((c) => c.platform === ch.platform) ?? null;
      const isLiveChannel = conn?.status === 'connected' && conn.mode === 'live';
      const limitCheck = checkChannelListingLimit({
        platform: ch.platform,
        existingListings: workspace.marketplaceListings,
        settings: conn?.settings ?? readLocalMarketplaceSettings(orgId, ch.platform),
        isUpdatingExisting: Boolean(existing),
      });
      if (!limitCheck.allowed) {
        throw new Error(limitCheck.message ?? 'Listing limit reached for this channel.');
      }
      const calc = calculatePlatformFees(
        ch.platform,
        ch.listedPrice,
        workspace.platformFeeConfigs,
      );
      const listingId = existing?.id ?? crypto.randomUUID();
      upserts.push({
        id: listingId,
        org_id: orgId,
        inventory_item_id: inv.id,
        connection_id: ch.connectionId,
        platform: ch.platform,
        currency: ch.currency,
        external_listing_id: isLiveChannel
          ? null
          : (existing?.external_listing_id ??
            `DL-${ch.platform.slice(0, 3).toUpperCase()}-${Math.floor(10000 + Math.random() * 90000)}`),
        status: isLiveChannel ? 'pending' : 'active',
        listed_price: ch.listedPrice,
        listed_quantity: ch.listedQuantity,
        estimated_fees: calc.estimatedFees,
        estimated_earnings: calc.estimatedEarnings,
        template_id: ch.templateId,
        rendered_title: ch.renderedTitle,
        rendered_description: ch.renderedDescription,
        rendered_payload: ch.renderedPayload,
        last_synced_at: isLiveChannel ? null : now,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      });

      if (isLiveChannel) livePublishJobCount += 1;
      syncJobs.push({
        id: crypto.randomUUID(),
        org_id: orgId,
        connection_id: ch.connectionId,
        listing_id: listingId,
        platform: ch.platform,
        operation: 'publish_listing',
        payload: {
          inventoryItemId: inv.id,
          sku: inv.sku,
          imageUrl:
            resolveListingImageUrl(inv, workspace.organization.settings) ??
            undefined,
          title: ch.renderedTitle,
          description: ch.renderedDescription,
          price: ch.listedPrice,
          quantity: ch.listedQuantity,
        },
        status: isLiveChannel ? 'queued' : 'succeeded',
        attempts: isLiveChannel ? 0 : 1,
        max_attempts: 5,
        next_attempt_at: now,
        last_error: null,
        created_at: now,
        updated_at: now,
      });
    }

    const primaryChannel = payload.channels[0];
    const orgCtx = getOrgCurrencyContext(workspace.organization);
    const convertedBasePrice = primaryChannel
      ? (convertAmount(
          primaryChannel.listedPrice,
          primaryChannel.currency,
          orgCtx.baseCurrency,
          orgCtx.fxRates,
          0,
        ) ?? primaryChannel.listedPrice)
      : inv.list_price;
    const nextListPrice =
      inv.list_price <= 0 && convertedBasePrice > 0 ? convertedBasePrice : inv.list_price;
    const nextManualOverride =
      payload.setPriceLocked !== undefined
        ? payload.setPriceLocked
        : inv.manual_price_override;

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {
        upserts: [
          {
            ...inv,
            status: 'listed',
            list_price: nextListPrice,
            manual_price_override: nextManualOverride,
            updated_at: now,
          },
        ],
      },
      marketplaceListings: {upserts},
      syncQueue: {upserts: syncJobs},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Listings',
            action: 'listings.published',
            entity_type: 'inventory_item',
            entity_id: inv.id,
            summary: `Published ${inv.title} to ${payload.channels.map((c) => c.platform.toUpperCase()).join(', ')}.`,
            metadata: {platforms: payload.channels.map((c) => c.platform)},
            created_at: now,
          },
        ],
      },
    });
    let syncError: unknown = null;
    try {
      await triggerPublishSync(orgId, livePublishJobCount);
    } catch (err) {
      syncError = err;
    }
    await reloadCurrentOrg();
    if (syncError) throw syncError;
  };

  const handleSimulateOrder = async (params: {
    platform: OrderPlatform;
    externalOrderId?: string;
    orderedAt?: string;
    status?: Order['status'];
    buyerName: string;
    buyerEmail?: string;
    notes?: string;
    trackingNumber?: string;
    shippingAmount?: number;
    items: Array<{inventoryItemId: string; quantity: number; unitPrice?: number}>;
  }) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const resolvedItems = params.items.map((line) => {
      const inv = workspace.inventoryItems.find((i) => i.id === line.inventoryItemId);
      if (!inv) {
        throw new Error('Selected inventory item not found');
      }
      if (inv.quantity < line.quantity) {
        throw new Error(`Insufficient stock for ${inv.title} (only ${inv.quantity} available)`);
      }
      return {
        inv,
        quantity: line.quantity,
        unitPrice: line.unitPrice ?? inv.list_price,
      };
    });
    if (resolvedItems.length === 0) {
      throw new Error('Add at least one item to record an order');
    }

    const subtotal = resolvedItems.reduce(
      (sum, line) => sum + line.unitPrice * line.quantity,
      0,
    );
    const shippingAmount = params.shippingAmount ?? 0;
    const fee =
      params.platform === 'manual'
        ? 0
        : calculatePlatformFees(params.platform, subtotal, workspace.platformFeeConfigs).estimatedFees;

    const createdOrder = await processMarketplaceOrder({
      orgId,
      platform: params.platform,
      externalOrderId:
        params.externalOrderId?.trim() || `ORD-${Math.floor(10000 + Math.random() * 90000)}`,
      buyerName: params.buyerName,
      subtotal,
      shippingAmount,
      feeAmount: fee,
      totalAmount: subtotal + shippingAmount,
      items: resolvedItems.map((line) => ({
        inventoryItemId: line.inv.id,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
      })),
    });

    const noteParts = [params.buyerEmail ? `Email: ${params.buyerEmail}` : null, params.notes]
      .filter(Boolean)
      .join(' · ');
    const needsOrderPatch =
      (params.status && params.status !== createdOrder.status) ||
      Boolean(params.orderedAt) ||
      Boolean(params.trackingNumber) ||
      Boolean(noteParts);

    if (needsOrderPatch) {
      await persistWorkspaceDiff(orgId, {
        orders: {
          upserts: [
            {
              ...createdOrder,
              status: params.status ?? createdOrder.status,
              ordered_at: params.orderedAt ?? createdOrder.ordered_at,
              tracking_number: params.trackingNumber?.trim() || createdOrder.tracking_number || null,
              fulfillment_note: noteParts || createdOrder.fulfillment_note || null,
              value_of_products: subtotal,
              updated_at: new Date().toISOString(),
            },
          ],
        },
      });
    }

    const allSyncJobs = resolvedItems.flatMap((line) => {
      const newQty = Math.max(0, line.inv.quantity - line.quantity);
      return buildCrossChannelSyncJobs({
        orgId,
        inventoryItemId: line.inv.id,
        sku: line.inv.sku,
        newQuantity: newQty,
        connections: workspace.marketplaceConnections,
        listings: workspace.marketplaceListings,
        excludePlatform: params.platform,
      });
    });
    if (allSyncJobs.length > 0) {
      await persistWorkspaceDiff(orgId, {
        syncQueue: {upserts: allSyncJobs},
      });
    }
    await reloadCurrentOrg();
  };

  const handleUpdateOrderStatus = async (order: Order, nextStatus: Order['status']) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      orders: {upserts: [{...order, status: nextStatus, updated_at: new Date().toISOString()}]},
    });
    await reloadCurrentOrg();
  };

  const handleBulkUpdateOrders = async (updatedOrders: Order[]) => {
    if (!workspace || updatedOrders.length === 0) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      orders: {upserts: updatedOrders},
    });
    await reloadCurrentOrg();
  };

  const handleUpdateOrderTracking = async (
    order: Order,
    trackingNumber: string,
    carrier: string,
  ) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      orders: {
        upserts: [
          {
            ...order,
            tracking_number: trackingNumber.trim() || null,
            carrier: carrier.trim() || null,
            updated_at: new Date().toISOString(),
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleImportTcgplayerOrders = async (payload: {
    newOrders: Order[];
    newOrderItems: OrderItem[];
    updatedInventoryItems: InventoryItem[];
  }) => {
    if (!workspace || payload.newOrders.length === 0) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    await persistWorkspaceDiff(orgId, {
      orders: {upserts: payload.newOrders},
      orderItems: {upserts: payload.newOrderItems},
      inventoryItems:
        payload.updatedInventoryItems.length > 0
          ? {upserts: payload.updatedInventoryItems}
          : undefined,
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Owner',
            action: 'orders.tcgplayer_csv_imported',
            entity_type: 'order',
            entity_id: payload.newOrders[0]?.id ?? null,
            summary: `Imported ${payload.newOrders.length} TCGplayer order(s) via CSV.`,
            metadata: {orderCount: payload.newOrders.length},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleLinkTcgplayerSku = async (params: {
    inventoryItemId: string;
    tcgplayerId: string;
    orderNumber?: string;
  }) => {
    if (!workspace) {
      return;
    }
    const inv = workspace.inventoryItems.find((i) => i.id === params.inventoryItemId);
    if (!inv) {
      return;
    }
    const now = new Date().toISOString();
    const cleanId = params.tcgplayerId.trim();
    const unlinkedOrderItems = workspace.orderItems.filter(
      (oi) =>
        !oi.inventory_item_id &&
        (oi.sku === cleanId || oi.sku === inv.sku || oi.title === inv.title),
    );
    await persistWorkspaceDiff(workspace.organization.id, {
      inventoryItems: {
        upserts: [
          {
            ...inv,
            tcgplayer_id: cleanId || inv.tcgplayer_id || null,
            tcgplayer_match_meta: {
              status: 'matched',
              note: params.orderNumber
                ? `Linked from TCGplayer order #${params.orderNumber}`
                : 'Linked manually via SKU Matcher',
              updated_at: now,
            },
            updated_at: now,
          },
        ],
      },
      orderItems:
        unlinkedOrderItems.length > 0
          ? {
              upserts: unlinkedOrderItems.map((oi) => ({
                ...oi,
                inventory_item_id: inv.id,
                sku: inv.sku,
              })),
            }
          : undefined,
    });
    await reloadCurrentOrg();
  };

  const handleUpdateFeeConfig = async (cfg: PlatformFeeConfig) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      platformFeeConfigs: {upserts: [{...cfg, updated_at: new Date().toISOString()}]},
    });
    await reloadCurrentOrg();
  };

  const handleSaveRepricingRule = async (rule: RepricingRule) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      repricingRules: {upserts: [rule]},
    });
    await reloadCurrentOrg();
  };

  const handleDeleteRepricingRule = async (ruleId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      repricingRules: {deleteIds: [ruleId]},
    });
    await reloadCurrentOrg();
  };

  const handleRunRepricing = async () => {
    if (!workspace) {
      return {generated: 0, skippedManual: 0, skippedNullMarket: 0};
    }
    const orgId = workspace.organization.id;
    const currencyContext = getOrgCurrencyContext(workspace.organization);
    const evalOut = generateRepricingProposals({
      orgId,
      rules: workspace.repricingRules,
      listings: workspace.marketplaceListings,
      inventoryItems: workspace.inventoryItems,
      feeConfigs: workspace.platformFeeConfigs,
      currencyContext,
    });

    const autoAppliedListings: MarketplaceListing[] = [];
    for (const prop of evalOut.proposals) {
      if (prop.status === 'applied') {
        const lst = workspace.marketplaceListings.find((l) => l.id === prop.listing_id);
        if (lst) {
          autoAppliedListings.push({
            ...lst,
            listed_price: prop.proposed_price,
            estimated_fees: prop.estimated_fees,
            estimated_earnings: prop.estimated_earnings,
            updated_at: new Date().toISOString(),
          });
        }
      }
    }

    if (evalOut.proposals.length > 0 || autoAppliedListings.length > 0) {
      await persistWorkspaceDiff(orgId, {
        repricingProposals:
          evalOut.proposals.length > 0 ? {upserts: evalOut.proposals} : undefined,
        marketplaceListings:
          autoAppliedListings.length > 0 ? {upserts: autoAppliedListings} : undefined,
      });
      await reloadCurrentOrg();
    }

    return {
      generated: evalOut.proposals.length,
      skippedManual: evalOut.skippedManualOverrideCount,
      skippedNullMarket: evalOut.skippedNullMarketCount,
    };
  };

  const handleClearManualOverride = async (itemId: string) => {
    if (!workspace) {
      return;
    }
    const item = workspace.inventoryItems.find((i) => i.id === itemId);
    if (!item) {
      return;
    }
    const now = new Date().toISOString();
    const affectedListings = workspace.marketplaceListings
      .filter((l) => l.inventory_item_id === itemId && l.manual_price_override)
      .map((l) => ({...l, manual_price_override: false, updated_at: now}));
    await persistWorkspaceDiff(workspace.organization.id, {
      inventoryItems: {upserts: [{...item, manual_price_override: false, updated_at: now}]},
      marketplaceListings:
        affectedListings.length > 0 ? {upserts: affectedListings} : undefined,
    });
    await reloadCurrentOrg();
  };

  const handleAddConnection = async (platform: MarketplacePlatform) => {
    if (!workspace) {
      return;
    }
    const existing = workspace.marketplaceConnections.find((c) => c.platform === platform);
    if (existing) {
      return;
    }
    const now = new Date().toISOString();
    const newConn: MarketplaceConnectionSafe = {
      id: crypto.randomUUID(),
      org_id: workspace.organization.id,
      platform,
      account_label: `${workspace.organization.slug}-${platform}`,
      external_store_id: null,
      status: 'connected',
      mode: 'simulated',
      token_expires_at: null,
      last_synced_at: now,
      created_at: now,
      updated_at: now,
    };
    await persistWorkspaceDiff(workspace.organization.id, {
      marketplaceConnections: {upserts: [newConn]},
    });
    await reloadCurrentOrg();
  };

  const handleRemoveConnection = async (conn: MarketplaceConnectionSafe) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      marketplaceConnections: {deleteIds: [conn.id]},
    });
    await reloadCurrentOrg();
  };

  const handleSaveConnectionSettings = async (
    conn: MarketplaceConnectionSafe,
    settings: NonNullable<MarketplaceConnectionSafe['settings']>,
  ) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      marketplaceConnections: {
        upserts: [
          {
            ...conn,
            settings,
            updated_at: new Date().toISOString(),
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleConnectCredentials = async (payload: CredentialConnectPayload) => {
    if (!workspace) return;
    const orgId = workspace.organization.id;
    const isOfflineDemo = !isSupabaseConfigured || orgId === 'org-lighthouse-demo';

    if (isOfflineDemo) {
      const now = new Date().toISOString();
      const existing = workspace.marketplaceConnections.find(
        (c) => c.platform === payload.platform,
      );
      const label =
        payload.platform === 'mana_pool'
          ? payload.email || 'Mana Pool Seller'
          : payload.platform === 'woocommerce'
            ? (payload.storeUrl || 'WooCommerce Store').replace(/^https?:\/\//i, '')
            : payload.platform === 'tcgplayer'
              ? payload.tcgplayerMode === 'api'
                ? 'TCGplayer Legacy API'
                : 'TCGplayer CSV Export / Import'
              : payload.cardmarketMode === 'api'
                ? 'Cardmarket API 2.0'
                : 'Cardmarket CSV Export';

      await persistWorkspaceDiff(orgId, {
        marketplaceConnections: {
          upserts: [
            {
              id: existing?.id ?? crypto.randomUUID(),
              org_id: orgId,
              platform: payload.platform,
              account_label: label,
              external_store_id: payload.storeUrl || payload.email || 'csv-mode',
              status: 'connected',
              mode: 'live',
              token_expires_at: null,
              last_synced_at: now,
              created_at: existing?.created_at ?? now,
              updated_at: now,
            },
          ],
        },
      });
      await reloadCurrentOrg();
      return;
    }

    const res = await fetchWithAuth('/api/marketplaces/connect-credentials', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({orgId, ...payload}),
    });
    const data = (await res.json()) as {error?: string};
    if (!res.ok) {
      throw new Error(data.error || 'Could not connect marketplace.');
    }
    await reloadCurrentOrg();
  };

  const handleToggleConnection = async (conn: MarketplaceConnectionSafe) => {
    if (!workspace) {
      return;
    }
    const nextStatus = conn.status === 'connected' ? 'disconnected' : 'connected';
    if (nextStatus === 'connected') {
      const connectedPlatforms = workspace.marketplaceConnections
        .filter((c) => c.status === 'connected')
        .map((c) => c.platform);
      const syncCheck = checkMarketplaceSyncLimit({
        billing: getCurrentBillingRecord(),
        connectedPlatforms,
        targetPlatform: conn.platform,
      });
      if (!syncCheck.allowed) {
        pushToast({
          tone: 'error',
          title: 'Live marketplace sync limit reached',
          description: syncCheck.error,
        });
        return;
      }
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      marketplaceConnections: {
        upserts: [
          {
            ...conn,
            status: nextStatus,
            account_label:
              nextStatus === 'connected' && conn.account_label === 'Not connected'
                ? `${workspace.organization.slug}-${conn.platform}`
                : conn.account_label,
            last_synced_at: nextStatus === 'connected' ? new Date().toISOString() : conn.last_synced_at,
            updated_at: new Date().toISOString(),
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleVerifyConnections = async (
    platform?: MarketplacePlatform,
  ): Promise<MarketplaceConnectionHealth[]> => {
    if (!workspace) {
      return [];
    }
    let res: Response;
    try {
      res = await fetchWithAuth('/api/marketplaces/verify', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          orgId: workspace.organization.id,
          platform,
          connections: runtimeMode === 'demo' ? workspace.marketplaceConnections : undefined,
        }),
      });
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        const formatted = formatMerchantError(
          err,
          'Could not check your connection status. Please try again.',
        );
        recordPersistentFailure({
          key: 'connection-check-failed',
          title: 'Connection check failed',
          summary: formatted.summary,
          details: formatted.details,
        });
      }
      return [];
    }
    if (!res.ok) {
      return [];
    }
    const data = (await res.json()) as {results?: MarketplaceConnectionHealth[]};
    dismissPersistentFailure('connection-check-failed');
    return data.results ?? [];
  };

  const handleConnectOAuth = async (
    platform: MarketplacePlatform,
    shopDomain?: string,
  ) => {
    if (!workspace) {
      return;
    }
    const qs = new URLSearchParams({
      platform,
      orgId: workspace.organization.id,
      ...(shopDomain ? {shopDomain} : {}),
    });
    let res: Response;
    try {
      res = await fetchWithAuth(`/api/marketplaces/${platform}/connect?${qs.toString()}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: `${platform} connection failed`,
        description:
          err instanceof SessionExpiredError
            ? err.message
            : err instanceof Error
              ? err.message
              : `Could not start ${platform} authorization.`,
      });
      return;
    }
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {error?: string};
      pushToast({
        tone: 'error',
        title: `${platform} connection failed`,
        description: errJson.error || `Could not start ${platform} authorization (HTTP ${res.status}).`,
      });
      return;
    }
    const connectData = (await res.json()) as {
      authorizeUrl?: string;
      authUrl?: string;
      url?: string;
    };
    const authorizeUrl = connectData.authorizeUrl ?? connectData.authUrl ?? connectData.url;
    if (!authorizeUrl) {
      pushToast({
        tone: 'error',
        title: `${platform} connection failed`,
        description: 'Authorization URL was not returned by the server.',
      });
      return;
    }
    window.location.assign(authorizeUrl);
  };

  const handleSyncPriceDrift = async (drifted: PriceDriftListingItem[]) => {
    if (!workspace || drifted.length === 0) return;
    const now = new Date().toISOString();
    const batchId = crypto.randomUUID();
    const updatedListings = drifted.map((d) => ({
      ...d.listing,
      listed_price: d.expectedRulePrice,
      expected_rule_price: d.expectedRulePrice,
      applied_rule_id: d.appliedRuleId,
      pricing_source: d.pricingSource,
      updated_at: now,
    }));
    const jobs = drifted.map((d) => ({
      id: crypto.randomUUID(),
      org_id: workspace.organization.id,
      connection_id: d.listing.connection_id,
      listing_id: d.listing.id,
      batch_id: batchId,
      idempotency_key: buildListingIdempotencyKey({
        orgId: workspace.organization.id,
        inventoryItemId: d.item.id,
        platform: d.listing.platform,
        batchId,
      }),
      platform: d.listing.platform,
      operation: 'update_price' as const,
      payload: {
        listingId: d.listing.id,
        inventoryItemId: d.item.id,
        price: d.expectedRulePrice,
      },
      status: 'queued' as const,
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: now,
      last_error: null,
      created_at: now,
      updated_at: now,
    }));
    await persistWorkspaceDiff(workspace.organization.id, {
      marketplaceListings: {upserts: updatedListings},
      listingBatches: {
        upserts: [
          {
            id: batchId,
            org_id: workspace.organization.id,
            label: `Rule Sync · ${drifted.length} listings`,
            target_channels: Array.from(
              new Set(drifted.map((d) => d.listing.platform)),
            ),
            status: 'queued',
            total_jobs: jobs.length,
            published_jobs: 0,
            failed_jobs: 0,
            created_at: now,
            updated_at: now,
          },
        ],
      },
      syncQueue: {upserts: jobs},
    });
    await reloadCurrentOrg();
  };

  const handleRetryBatchFailedJobs = async (batch: import('@/src/types/domain').ListingBatch) => {
    if (!workspace) return;
    const now = new Date().toISOString();
    const failed = workspace.syncQueue.filter(
      (j) =>
        j.status === 'dead_letter' &&
        (j.batch_id === batch.id ||
          (!j.batch_id && batch.target_channels.includes(j.platform))),
    );
    await persistWorkspaceDiff(workspace.organization.id, {
      listingBatches: {
        upserts: [
          {
            ...batch,
            status: 'queued',
            failed_jobs: 0,
            updated_at: now,
          },
        ],
      },
      syncQueue:
        failed.length > 0
          ? {
              upserts: failed.map((j) => ({
                ...j,
                status: 'queued' as const,
                next_attempt_at: now,
                last_error: null,
                updated_at: now,
              })),
            }
          : undefined,
    });
    await reloadCurrentOrg();
  };

  const handleRetrySyncJob = async (jobId: string) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    try {
      await fetchWithAuth('/api/marketplaces/sync-worker', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orgId, retryJobId: jobId}),
      });
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        const formatted = formatMerchantError(
          err,
          'Could not retry this sync job. Please try again.',
        );
        recordPersistentFailure({
          key: `sync-retry-failed:${jobId}`,
          title: 'Sync retry failed',
          summary: formatted.summary,
          details: formatted.details,
        });
        return;
      }
    }

    if (runtimeMode === 'demo') {
      const existing = workspace.syncQueue.find((j) => j.id === jobId);
      if (existing) {
        const now = new Date().toISOString();
        await persistWorkspaceDiff(orgId, {
          syncQueue: {
            upserts: [
              {
                ...existing,
                status: 'succeeded',
                attempts: 1,
                last_error: null,
                updated_at: now,
              },
            ],
          },
          activityLog: {
            inserts: [
              {
                id: crypto.randomUUID(),
                org_id: orgId,
                actor_user_id: null,
                actor_label: userEmail || 'Sync Worker',
                action: 'sync_queue.retried',
                entity_type: 'marketplace_sync_queue',
                entity_id: jobId,
                summary: `Retried ${existing.platform.toUpperCase()} ${existing.operation} job (${String(existing.payload?.sku ?? '')}) successfully.`,
                metadata: {platform: existing.platform},
                created_at: now,
              },
            ],
          },
        });
      }
    }
    dismissPersistentFailure(`sync-retry-failed:${jobId}`);
    await reloadCurrentOrg();
  };

  const handleSyncChannelNow = async (platform: MarketplacePlatform) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const pendingStatuses = new Set(['queued', 'retrying', 'dead_letter']);
    const channelJobs = workspace.syncQueue.filter(
      (job) => job.platform === platform && pendingStatuses.has(job.status),
    );
    const retryableJobs = channelJobs.filter(
      (job) => job.status === 'retrying' || job.status === 'dead_letter',
    );

    if (runtimeMode === 'demo') {
      const conn = workspace.marketplaceConnections.find((c) => c.platform === platform) ?? null;
      const activeListings = workspace.marketplaceListings.filter(
        (listing) => listing.platform === platform && listing.status === 'active',
      );
      await persistWorkspaceDiff(orgId, {
        marketplaceConnections: conn
          ? {
              upserts: [
                {
                  ...conn,
                  last_synced_at: now,
                  updated_at: now,
                },
              ],
            }
          : undefined,
        marketplaceListings:
          activeListings.length > 0
            ? {
                upserts: activeListings.map((listing) => ({
                  ...listing,
                  last_error: null,
                  last_synced_at: now,
                  updated_at: now,
                })),
              }
            : undefined,
        syncQueue:
          channelJobs.length > 0
            ? {
                upserts: channelJobs.map((job) => ({
                  ...job,
                  status: 'succeeded' as const,
                  attempts: Math.min(job.max_attempts, job.attempts + 1),
                  last_error: null,
                  updated_at: now,
                })),
              }
            : undefined,
        activityLog: {
          inserts: [
            {
              id: crypto.randomUUID(),
              org_id: orgId,
              actor_user_id: null,
              actor_label: userEmail || 'Sync Worker',
              action: 'sync_queue.channel_synced',
              entity_type: 'marketplace_connection',
              entity_id: conn?.id ?? platform,
              summary: `Synced ${platform.toUpperCase()} listings now (${activeListings.length}).`,
              metadata: {platform},
              created_at: now,
            },
          ],
        },
      });
      await reloadCurrentOrg();
      return;
    }

    if (retryableJobs.length > 0) {
      for (const job of retryableJobs) {
        await handleRetrySyncJob(job.id);
      }
      return;
    }
    await triggerMarketplaceSyncWorker(orgId);
    await reloadCurrentOrg();
  };

  const handleSaveTemplate = async (template: ListingTemplate) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const existingForPlatform = workspace.listingTemplates.filter(
      (t) => t.platform === template.platform && t.id !== template.id,
    );
    const demoted = template.is_default
      ? existingForPlatform
          .filter((t) => t.is_default)
          .map((t) => ({...t, is_default: false, updated_at: now}))
      : [];
    await persistWorkspaceDiff(orgId, {
      listingTemplates: {upserts: [...demoted, {...template, updated_at: now}]},
    });
    await reloadCurrentOrg();
  };

  const handleDeleteTemplate = async (templateId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      listingTemplates: {deleteIds: [templateId]},
    });
    await reloadCurrentOrg();
  };

  const handleSetDefaultTemplate = async (template: ListingTemplate) => {
    if (!workspace) {
      return;
    }
    const updates = workspace.listingTemplates
      .filter((t) => t.platform === template.platform)
      .map((t) => ({
        ...t,
        is_default: t.id === template.id,
        updated_at: new Date().toISOString(),
      }));
    await persistWorkspaceDiff(workspace.organization.id, {
      listingTemplates: {upserts: updates},
    });
    await reloadCurrentOrg();
  };

  const handleCreateScanSession = async (name: string, mode: 'scan' | 'scan_and_sift') => {
    if (!workspace) {
      return;
    }
    const now = new Date().toISOString();
    await persistWorkspaceDiff(workspace.organization.id, {
      scanSessions: {
        upserts: [
          {
            id: crypto.randomUUID(),
            org_id: workspace.organization.id,
            created_by: null,
            name,
            mode,
            rule_set_id: workspace.siftRuleSets[0]?.id ?? null,
            mobile_token_hash: null,
            mobile_token_expires_at: null,
            is_active: true,
            total_scanned: 0,
            created_at: now,
            updated_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleUpdateOrgName = async (name: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      organization: {...workspace.organization, name, updated_at: new Date().toISOString()},
    });
    await reloadCurrentOrg();
  };

  const handleUpdateOrgSettings = async (settings: OrgImageSettings) => {
    if (!workspace) return;
    await persistWorkspaceDiff(workspace.organization.id, {
      organization: {
        ...workspace.organization,
        settings: {...(workspace.organization.settings ?? {}), ...settings},
        updated_at: new Date().toISOString(),
      },
    });
    await reloadCurrentOrg();
  };

  const handleUpdateOrgCurrency = async (payload: {
    baseCurrency: SupportedCurrency;
    fxBufferPct: number;
    fxRates: FxRatesMap;
    fxUpdatedAt?: string | null;
    syncChannelCurrencies?: boolean;
  }) => {
    if (!workspace) {
      return;
    }
    const now = new Date().toISOString();
    const updatedOrg = {
      ...workspace.organization,
      base_currency: payload.baseCurrency,
      fx_buffer_pct: payload.fxBufferPct,
      fx_rates_json: payload.fxRates,
      fx_updated_at: payload.fxUpdatedAt ?? now,
      updated_at: now,
    };

    const syncedFeeConfigs = payload.syncChannelCurrencies
      ? workspace.platformFeeConfigs.map((cfg) => ({
          ...cfg,
          currency: payload.baseCurrency,
          updated_at: now,
        }))
      : undefined;

    await persistWorkspaceDiff(workspace.organization.id, {
      organization: updatedOrg,
      platformFeeConfigs: syncedFeeConfigs ? {upserts: syncedFeeConfigs} : undefined,
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: workspace.organization.id,
            actor_user_id: null,
            actor_label: userEmail || 'Owner',
            action: 'settings.currency_updated',
            entity_type: 'organization',
            entity_id: workspace.organization.id,
            summary: `Updated base currency to ${payload.baseCurrency} (FX buffer ${payload.fxBufferPct.toFixed(2)}%; existing list prices preserved).`,
            metadata: {
              base_currency: payload.baseCurrency,
              fx_buffer_pct: payload.fxBufferPct,
            },
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleCreateSorterDevice = async (device: SorterDevice) => {
    if (!workspace) {
      return;
    }
    const now = new Date().toISOString();
    await persistWorkspaceDiff(workspace.organization.id, {
      sorterDevices: {upserts: [device]},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: workspace.organization.id,
            actor_user_id: null,
            actor_label: userEmail || 'Owner',
            action: 'sorter_device.paired',
            entity_type: 'sorter_device',
            entity_id: device.id,
            summary: `Paired tabletop sorter device "${device.name}".`,
            metadata: {device_id: device.id},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleToggleSorterDevice = async (device: SorterDevice) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      sorterDevices: {
        upserts: [{...device, is_active: !device.is_active}],
      },
    });
    await reloadCurrentOrg();
  };

  const handleDeleteSorterDevice = async (deviceId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      sorterDevices: {deleteIds: [deviceId]},
    });
    await reloadCurrentOrg();
  };

  const handleStageHardwareScan = async (
    item: ScanQueueItem,
    hardware: SorterScanHardwareResponse,
  ) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const activeSession =
      workspace.scanSessions.find((s) => s.is_active) ?? workspace.scanSessions[0] ?? null;
    if (!activeSession) {
      return;
    }
    const matchedBin =
      workspace.siftBins.find((b) => b.sorter_bin_code === hardware.binCode) ??
      workspace.siftBins.find((b) => b.name === hardware.binName) ??
      workspace.siftBins.find((b) => b.is_system_locked) ??
      null;

    // In live mode `/api/sorter/scan` already wrote the scan_item row; only persist locally in demo mode or when not present yet
    const alreadyExists = workspace.scanItems.some((s) => s.id === hardware.scanItemId);
    if (!alreadyExists && runtimeMode === 'demo') {
      const scanItem: ScanItem = {
        id: hardware.scanItemId,
        org_id: orgId,
        session_id: activeSession.id,
        inventory_item_id: null,
        title: item.result.cardName,
        category: item.result.game,
        set_name: item.result.setName ?? '',
        card_number: item.result.collectorNumber ?? '',
        condition: item.result.conditionEstimate || 'NM',
        estimated_price: item.result.marketPrice ?? 0,
        confidence: Math.max(0, Math.min(1, hardware.confidence / 100)),
        assigned_bin_id: matchedBin?.id ?? null,
        status: hardware.needsReview ? 'manual_review' : 'confirmed',
        image_url: null,
        raw_ai_payload: {
          finish: item.result.finish,
          rarity: item.result.rarity,
          setCode: item.result.setCode,
          sorter_bin_code: hardware.binCode,
          sorter_bin_name: hardware.binName,
          sorter_reason: item.result.diagnosticReason,
        },
        created_at: now,
        updated_at: now,
      };
      await persistWorkspaceDiff(orgId, {
        scanItems: {upserts: [scanItem]},
        scanSessions: {
          upserts: [
            {
              ...activeSession,
              total_scanned: activeSession.total_scanned + 1,
              updated_at: now,
            },
          ],
        },
      });
      await reloadCurrentOrg();
    } else if (runtimeMode !== 'demo') {
      await reloadCurrentOrg();
    }
  };

  const updateHubTab = useCallback(
    (nextTab: string) => {
      setHubTab(nextTab);
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        const basePath = VIEW_TO_PATH[activeView] ?? '/dashboard';
        window.history.replaceState(null, '', `${basePath}?tab=${encodeURIComponent(nextTab)}`);
      }
    },
    [activeView],
  );

  const navigateToView = useCallback((view: NavViewId, preset?: NavigationPresetFilter) => {
    const mapped = LEGACY_VIEW_MAP[view];
    const requestedView = mapped ? mapped.view : view;
    const targetView: NavViewId =
      !FEATURES.buylistEnabled && requestedView === 'buylist' ? 'dashboard' : requestedView;
    const targetTab = targetView === 'dashboard' && requestedView === 'buylist' ? null : (preset?.tab ?? mapped?.tab ?? null);

    setMobileMenuOpen(false);
    setActiveView(targetView);
    setHubTab(targetTab);
    setNavPreset(preset ?? {});
    if (typeof window !== 'undefined') {
      window.scrollTo({top: 0, behavior: 'auto'});
    }
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const targetPath = VIEW_TO_PATH[targetView] ?? '/dashboard';
      const nextUrl = targetTab
        ? `${targetPath}?tab=${encodeURIComponent(targetTab)}`
        : targetPath;
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    }
  }, []);

  const urgentAlertPreviews = useMemo<TopBarUrgentAlert[]>(() => {
    if (!actionCenterCounts) return [];
    const items: TopBarUrgentAlert[] = [];
    const openAlerts = () => navigateToView('action_center', {tab: 'alerts'});
    for (const job of actionCenterCounts.failedSyncJobs) {
      items.push({
        id: `sync_job:${job.id}`,
        label: `${job.platform.toUpperCase()} sync failed`,
        detail: `${job.operation.replace(/_/g, ' ')} (${String(job.payload?.sku ?? '')})`,
        count: 1,
        onClick: openAlerts,
      });
    }
    for (const conn of actionCenterCounts.errorConnections) {
      items.push({
        id: `expired_conn:${conn.id}`,
        label: `${conn.platform.toUpperCase()} needs reconnection`,
        detail: conn.account_label || 'Connection expired',
        count: 1,
        onClick: openAlerts,
      });
    }
    if (actionCenterCounts.openOrders.length > 0) {
      items.push({
        id: 'open_orders',
        label: `${actionCenterCounts.openOrders.length} ${actionCenterCounts.openOrders.length === 1 ? 'order needs' : 'orders need'} shipping`,
        detail: 'Open the Pull Sheet to pack and ship.',
        count: actionCenterCounts.openOrders.length,
        onClick: () => navigateToView('orders', {ordersStatus: 'open'}),
      });
    }
    if (actionCenterCounts.pendingBuylists.length > 0) {
      items.push({
        id: 'pending_buylists',
        label: `${actionCenterCounts.pendingBuylists.length} trade-in ${actionCenterCounts.pendingBuylists.length === 1 ? 'quote needs' : 'quotes need'} review`,
        count: actionCenterCounts.pendingBuylists.length,
        onClick: openAlerts,
      });
    }
    if (actionCenterCounts.priceOutlierEntries.length > 0) {
      items.push({
        id: 'price_guard',
        label: `${actionCenterCounts.priceOutlierEntries.length} price ${actionCenterCounts.priceOutlierEntries.length === 1 ? 'alert' : 'alerts'}`,
        detail: 'Review large price differences before listing.',
        count: actionCenterCounts.priceOutlierEntries.length,
        onClick: openAlerts,
      });
    }
    if (actionCenterCounts.manualReviewItems.length > 0) {
      items.push({
        id: 'scan_review',
        label: `${actionCenterCounts.manualReviewItems.length} ${actionCenterCounts.manualReviewItems.length === 1 ? 'scan needs' : 'scans need'} review`,
        count: actionCenterCounts.manualReviewItems.length,
        onClick: openAlerts,
      });
    }
    return items;
  }, [actionCenterCounts, navigateToView]);

  // --- Buylist & Trade-In Counter Intake Handlers ---
  const handleCreateBuylistSession = async (
    customerName = '',
    customerEmail = '',
  ): Promise<BuylistSession> => {
    if (!workspace) {
      throw new Error('Workspace not loaded.');
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const maxNum = workspace.buylistSessions.reduce((max, s) => {
      const match = s.reference_code.match(/(\d+)$/);
      const parsed = match ? Number(match[1]) : 1040;
      return Math.max(max, Number.isFinite(parsed) ? parsed : 1040);
    }, 1041);
    const nextCode = `BL-${maxNum + 1}`;
    const newSession: BuylistSession = {
      id: crypto.randomUUID(),
      org_id: orgId,
      reference_code: nextCode,
      customer_name: customerName,
      customer_email: customerEmail,
      payout_type: 'cash',
      status: 'draft',
      total_market_value: 0,
      total_cash_offer: 0,
      total_credit_offer: 0,
      final_payout_amount: 0,
      split_cash_amount: null,
      notes: '',
      accepted_at: null,
      created_at: now,
      updated_at: now,
    };
    await persistWorkspaceDiff(orgId, {
      buylistSessions: {upserts: [newSession]},
    });
    await reloadCurrentOrg();
    return newSession;
  };

  const handleDeleteBuylistSession = async (sessionId: string) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const sessionItemIds = workspace.buylistItems
      .filter((item) => item.session_id === sessionId)
      .map((item) => item.id);
    await persistWorkspaceDiff(orgId, {
      ...(sessionItemIds.length > 0 ? {buylistItems: {deleteIds: sessionItemIds}} : {}),
      buylistSessions: {deleteIds: [sessionId]},
    });
    await reloadCurrentOrg();
  };

  const handleUpdateBuylistSession = async (session: BuylistSession) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    await persistWorkspaceDiff(orgId, {
      buylistSessions: {
        upserts: [{...session, updated_at: new Date().toISOString()}],
      },
    });
    await reloadCurrentOrg();
  };

  const handleUpsertBuylistItem = async (item: BuylistItem) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    await persistWorkspaceDiff(orgId, {
      buylistItems: {
        upserts: [{...item, org_id: orgId, updated_at: new Date().toISOString()}],
      },
    });
    await reloadCurrentOrg();
  };

  const handleUpsertBuylistItems = async (items: BuylistItem[]) => {
    if (!workspace || items.length === 0) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    await persistWorkspaceDiff(orgId, {
      buylistItems: {
        upserts: items.map((item) => ({...item, org_id: orgId, updated_at: now})),
      },
    });
    await reloadCurrentOrg();
  };

  const handleDeleteBuylistItem = async (itemId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      buylistItems: {deleteIds: [itemId]},
    });
    await reloadCurrentOrg();
  };

  const handleSaveBuylistPayoutRule = async (rule: BuylistPayoutRule) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    await persistWorkspaceDiff(orgId, {
      buylistPayoutRules: {
        upserts: [{...rule, org_id: orgId, updated_at: new Date().toISOString()}],
      },
    });
    await reloadCurrentOrg();
  };

  const handleDeleteBuylistPayoutRule = async (ruleId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      buylistPayoutRules: {deleteIds: [ruleId]},
    });
    await reloadCurrentOrg();
  };

  const handleCommitBuylistSession = async (params: {
    sessionId: string;
    locationMode: BuylistLocationAssignmentMode;
    targetLocationId: string | null;
  }) => {
    if (!workspace) {
      throw new Error('Workspace not loaded.');
    }
    const session = workspace.buylistSessions.find((s) => s.id === params.sessionId);
    if (!session) {
      throw new Error('Trade-in session not found.');
    }
    const sessionItems = workspace.buylistItems.filter((i) => i.session_id === session.id);
    const result = commitBuylistSessionToInventory({
      session,
      sessionItems,
      inventoryItems: workspace.inventoryItems,
      storageLocations: workspace.storageLocations,
      orgId: workspace.organization.id,
      actorLabel: userEmail || 'Counter Staff',
      locationMode: params.locationMode,
      targetLocationId: params.targetLocationId,
    });

    await persistWorkspaceDiff(workspace.organization.id, {
      buylistSessions: {upserts: [result.updatedSession]},
      buylistItems: {upserts: result.updatedSessionItems},
      inventoryItems: {upserts: result.upsertedInventoryItems},
      storageLocations:
        result.updatedLocations.length > 0 ? {upserts: result.updatedLocations} : undefined,
      activityLog: {inserts: [result.activityEntry]},
    });
    await reloadCurrentOrg();
    return {
      committedLineCount: result.committedLineCount,
      committedUnitCount: result.committedUnitCount,
      finalPayout: result.updatedSession.final_payout_amount,
    };
  };

  // --- Catalog Intelligence & Growth Tool Handlers ---
  const handleAgingStockAction = async (item: InventoryItem, action: AgingStockActionType) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    let updated: InventoryItem = {...item, updated_at: now};
    let summary = '';

    if (action === 'step_down_10') {
      const nextPrice = Math.max(0.25, Math.round(item.list_price * 0.9 * 100) / 100);
      updated = {...updated, list_price: nextPrice, manual_price_override: true};
      summary = `Markdown -10% applied to aging card "${item.title}" → ${nextPrice.toFixed(2)}.`;
    } else if (action === 'step_down_15') {
      const nextPrice = Math.max(0.25, Math.round(item.list_price * 0.85 * 100) / 100);
      updated = {...updated, list_price: nextPrice, manual_price_override: true};
      summary = `Markdown -15% applied to aging card "${item.title}" → ${nextPrice.toFixed(2)}.`;
    } else if (action === 'bundle_lot') {
      updated = {
        ...updated,
        is_bulk: true,
        notes: [item.notes, 'Marked for Bundle Lot'].filter(Boolean).join(' · '),
      };
      summary = `Moved aging card "${item.title}" into Bundle Lot prep.`;
    } else {
      updated = {
        ...updated,
        status: 'reserved',
        notes: [item.notes, 'Moved to Trade-In / Clearance Binder'].filter(Boolean).join(' · '),
      };
      summary = `Moved aging card "${item.title}" to Trade-In / Clearance Binder.`;
    }

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: [updated]},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Shop Staff',
            action: `catalog.aging_${action}`,
            entity_type: 'inventory_item',
            entity_id: item.id,
            summary,
            metadata: {action, previousPrice: item.list_price, newPrice: updated.list_price},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleBulkAgingAction = async (items: InventoryItem[], action: AgingBulkAction) => {
    if (!workspace || items.length === 0) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const {updatedItems, actionLabel} = computeBulkAgingMarkdown(items, action, now);
    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: updatedItems},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Shop Staff',
            action: `catalog.aging_bulk_${action}`,
            entity_type: 'inventory_item',
            entity_id: updatedItems[0].id,
            summary: `${actionLabel} applied to ${updatedItems.length} aging cards.`,
            metadata: {action, count: updatedItems.length},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleApplyTieredAgingRules = async (): Promise<number> => {
    if (!workspace) {
      return 0;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const {updatedItems, appliedCount, tierCounts} = applyTieredAgingRules(
      workspace.inventoryItems,
    );
    if (appliedCount === 0) {
      return 0;
    }
    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: updatedItems},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Shop Staff',
            action: 'catalog.aging_tiered_rules',
            entity_type: 'inventory_item',
            entity_id: updatedItems[0].id,
            summary: `Applied 60/90/180d aging markdown rules to ${appliedCount} cards.`,
            metadata: {appliedCount, tierCounts},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
    return appliedCount;
  };

  const handleSaveLots = async (
    lots: LotBuilderLotPayload[],
    options: {listNow: boolean},
  ) => {
    if (!workspace) return;
    const orgId = workspace.organization.id;
    let createdLotIds: string[] = [];

    if (runtimeMode === 'demo') {
      const now = new Date().toISOString();
      const updatedItems = new Map<string, InventoryItem>(
        workspace.inventoryItems.map((item) => [item.id, item]),
      );
      const lotItemRows: NonNullable<TenantWorkspace['inventoryLotItems']> = [];
      const createdItemIds: string[] = [];
      for (const payload of lots) {
        const parentId = payload.clientId;
        let totalCards = 0;
        let totalMarket = 0;
        let totalCost = 0;
        for (const component of payload.components) {
          const item = updatedItems.get(component.inventoryItemId);
          if (!item) throw new Error('A selected component card could not be found.');
          if (item.quantity < component.quantity) {
            throw new Error(`Not enough stock for "${item.title}".`);
          }
          const unitMarket = Number(item.market_price ?? item.list_price ?? 0) || 0;
          const unitCost = Number(item.cost_basis ?? 0) || 0;
          totalCards += component.quantity;
          totalMarket += unitMarket * component.quantity;
          totalCost += unitCost * component.quantity;
          const nextQuantity = item.quantity - component.quantity;
          updatedItems.set(item.id, {
            ...item,
            quantity: nextQuantity,
            status: nextQuantity === 0 ? 'sold_out' : item.status,
            updated_at: now,
          });
          lotItemRows.push({
            id: crypto.randomUUID(),
            org_id: orgId,
            lot_item_id: parentId,
            component_item_id: item.id,
            quantity: component.quantity,
            unit_market_price_snapshot: Math.round(unitMarket * 100) / 100,
            unit_cost_snapshot: Math.round(unitCost * 100) / 100,
            card_name_snapshot: item.card_name || item.title,
            set_name_snapshot: item.set_name ?? '',
            condition_snapshot: item.condition ?? 'NM',
            created_at: now,
          });
        }
        const cardCount = totalCards > 0 ? totalCards : payload.uncataloguedCardCount ?? 0;
        updatedItems.set(parentId, {
          id: parentId,
          org_id: orgId,
          sku: `LOT-${parentId.replace(/-/g, '').slice(0, 8).toUpperCase()}`,
          category: payload.game || 'Mixed',
          title: payload.title,
          card_name: payload.title,
          set_name: payload.setName || 'Mixed Lot',
          card_number: 'LOT',
          collector_number: 'LOT',
          rarity: null,
          condition: payload.conditionSummary || 'NM',
          finish: 'Mixed',
          language: 'EN',
          grading_company: null,
          grade_value: null,
          quantity: 1,
          is_bulk: true,
          cost_basis: Math.round(totalCost * 100) / 100,
          purchase_cost: Math.round(totalCost * 100) / 100,
          market_price: Math.round(totalMarket * 100) / 100,
          market_price_usd: Math.round(totalMarket * 100) / 100,
          list_price: payload.listPrice,
          location_id: null,
          location_slot: null,
          image_url: payload.imageUrl ?? null,
          scan_image_url: payload.imageUrl ?? null,
          listing_image_source: 'auto',
          status: 'in_stock',
          notes: payload.notes ?? '',
          item_type: 'lot',
          lot_card_count: cardCount,
          lot_pricing_mode: payload.pricingMode,
          lot_config: {
            pricingValue: payload.pricingValue,
            uncataloguedCardCount:
              payload.components.length === 0 ? cardCount : undefined,
            manifestHtml: payload.manifestHtml,
          },
          manual_price_override: true,
          created_at: now,
          updated_at: now,
        });
        createdItemIds.push(parentId);
      }
      await persistWorkspaceDiff(orgId, {
        inventoryItems: {upserts: Array.from(updatedItems.values())},
        inventoryLotItems: {upserts: lotItemRows},
      });
      createdLotIds = createdItemIds;
    } else {
      const res = await fetchWithAuth('/api/inventory/lots', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({lots}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        lotIds?: string[];
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not create inventory lot.');
      }
      createdLotIds = data.lotIds ?? lots.map((lot) => lot.clientId);
    }

    await reloadCurrentOrg();
    pushToast({
      tone: 'success',
      title: `Created ${lots.length} lot${lots.length === 1 ? '' : 's'}`,
      description: options.listNow
        ? 'Opening the listing wizard with your new lot(s).'
        : 'Component card quantities were reserved for the lot.',
    });
    if (options.listNow && createdLotIds.length > 0) {
      setWizardInitialItemIds(createdLotIds);
      navigateToView('listings_new');
    }
  };

  const handleBreakUpLot = async (lot: InventoryItem) => {
    if (!workspace) return;
    const orgId = workspace.organization.id;
    const activeListing = workspace.marketplaceListings.find(
      (listing) =>
        listing.inventory_item_id === lot.id &&
        (listing.status === 'active' || listing.status === 'pending'),
    );
    if (activeListing) {
      const message =
        'This lot has an active or pending marketplace listing. End or archive the listing first, then break up the lot.';
      pushToast({tone: 'error', title: 'Could not break up lot', description: message});
      throw new Error(message);
    }
    try {
      if (runtimeMode === 'demo') {
        const now = new Date().toISOString();
        const components = (workspace.inventoryLotItems ?? []).filter(
          (row) => row.lot_item_id === lot.id,
        );
        const updated = new Map<string, InventoryItem>();
        for (const component of components) {
          if (!component.component_item_id) continue;
          const parent = workspace.inventoryItems.find(
            (item) => item.id === component.component_item_id,
          );
          if (!parent) continue;
          const nextQuantity = parent.quantity + component.quantity;
          updated.set(parent.id, {
            ...parent,
            quantity: nextQuantity,
            status:
              nextQuantity > 0 && (parent.status === 'sold_out' || !parent.status)
                ? 'in_stock'
                : parent.status,
            updated_at: now,
          });
        }
        await persistWorkspaceDiff(orgId, {
          inventoryItems: {
            upserts: Array.from(updated.values()),
            deleteIds: [lot.id],
          },
          inventoryLotItems: {
            deleteIds: components.map((component) => component.id),
          },
        });
      } else {
        const res = await fetchWithAuth(`/api/inventory/lots/${lot.id}/break-up`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({}),
        });
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        if (!res.ok) {
          throw new Error(data.error || 'Could not break up inventory lot.');
        }
      }
      await reloadCurrentOrg();
      pushToast({
        tone: 'success',
        title: `Broke up "${lot.title}"`,
        description: 'Component card quantities were restored.',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not break up inventory lot.';
      pushToast({tone: 'error', title: 'Could not break up lot', description: message});
      throw err;
    }
  };

  const handleFixPriceGuardOutlier = async (item: InventoryItem, targetPrice: number) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const rounded = Math.round(targetPrice * 100) / 100;
    const updated: InventoryItem = {
      ...item,
      list_price: rounded,
      updated_at: now,
    };
    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: [updated]},
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Shop Staff',
            action: 'catalog.price_guard_aligned',
            entity_type: 'inventory_item',
            entity_id: item.id,
            summary: `Aligned "${item.title}" list price from ${item.list_price.toFixed(2)} to sibling median ${rounded.toFixed(2)}.`,
            metadata: {previousPrice: item.list_price, newPrice: rounded},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
  };

  const handleExecuteLocationTransfer = async (payload: {
    label: string;
    fromLocationId: string;
    toLocationId: string;
    itemIds: string[];
  }): Promise<TransferManifest> => {
    if (!workspace) {
      throw new Error('Workspace not loaded.');
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const fromLoc = workspace.storageLocations.find((l) => l.id === payload.fromLocationId);
    const isUnassigning = payload.toLocationId === 'unassigned';
    const isChaosDest = payload.toLocationId.startsWith('chaos:');
    const toLoc =
      isUnassigning || isChaosDest
        ? null
        : workspace.storageLocations.find((l) => l.id === payload.toLocationId) ?? null;
    if (!isUnassigning && !isChaosDest && !toLoc) {
      throw new Error('Destination storage location not found.');
    }

    const workingStreams = (workspace.chaosStreams ?? []).map((s) => ({...s}));
    const workingLocations = workspace.storageLocations.map((l) => ({...l}));
    const updatedStreamIds = new Set<string>();
    const updatedLocationIds = new Set<string>();

    const explicitChaosStream =
      isChaosDest && payload.toLocationId !== 'chaos:auto'
        ? workingStreams.find((s) => `chaos:${s.id}` === payload.toLocationId) ?? null
        : null;
    if (isChaosDest && payload.toLocationId !== 'chaos:auto' && !explicitChaosStream) {
      throw new Error('Destination Chaos Box Prefix not found.');
    }

    const destinationName = isUnassigning
      ? 'Unassigned Cards'
      : isChaosDest
        ? explicitChaosStream
          ? `${explicitChaosStream.prefix} — ${explicitChaosStream.name}`
          : 'Chaos Auto-Assign'
        : toLoc!.name;
    const updatedItems: InventoryItem[] = [];
    const manifestItems: TransferManifest['items'] = [];

    for (const id of payload.itemIds) {
      const item = workspace.inventoryItems.find((i) => i.id === id);
      if (!item) {
        continue;
      }
      if (isUnassigning) {
        updatedItems.push({
          ...item,
          location_id: null,
          location_slot: null,
          slot_position: null,
          internal_sku: null,
          updated_at: now,
        });
        manifestItems.push({
          inventoryItemId: item.id,
          sku: item.sku,
          title: item.title,
          setName: item.set_name,
          condition: item.condition,
          quantity: item.quantity,
          fromLocationName: fromLoc?.name ?? 'Unassigned',
          fromSlot: item.location_slot ?? '—',
          toLocationName: destinationName,
          toSlot: 'Unassigned',
        });
      } else if (isChaosDest) {
        const targetStream =
          payload.toLocationId === 'chaos:auto'
            ? resolveChaosStreamForCard(workingStreams, {
                game: item.category,
                marketPrice: item.market_price,
                finish: item.finish,
                isGraded: Boolean(item.grading_company),
              })
            : workingStreams.find((s) => `chaos:${s.id}` === payload.toLocationId) ?? null;

        if (!targetStream) {
          throw new Error(
            `No active Chaos Box Prefix matched "${item.title}". Choose a specific Chaos Box Prefix or set a Default fallback box.`,
          );
        }

        const chaosAlloc = allocateChaosSlot({
          stream: targetStream,
          locations: workingLocations,
          incomingQty: Math.max(1, item.quantity),
          now,
        });

        const sIdx = workingStreams.findIndex((s) => s.id === targetStream.id);
        if (sIdx >= 0) {
          workingStreams[sIdx] = chaosAlloc.updatedStream;
          updatedStreamIds.add(targetStream.id);
        }
        for (const bin of chaosAlloc.upsertedBins) {
          const bIdx = workingLocations.findIndex((l) => l.id === bin.id);
          if (bIdx >= 0) {
            workingLocations[bIdx] = bin;
          } else {
            workingLocations.push(bin);
          }
          updatedLocationIds.add(bin.id);
        }

        chaosAlloc.allocations.forEach((chunk, idx) => {
          updatedItems.push({
            ...item,
            id: idx === 0 ? item.id : crypto.randomUUID(),
            sku: idx === 0 ? item.sku : `${item.sku}-${idx + 1}`,
            quantity: chunk.quantity,
            location_id: chunk.bin.id,
            location_slot: chunk.slotCode,
            slot_position: chunk.bin.bin_number ?? null,
            updated_at: now,
          });
        });

        manifestItems.push({
          inventoryItemId: item.id,
          sku: item.sku,
          title: item.title,
          setName: item.set_name,
          condition: item.condition,
          quantity: item.quantity,
          fromLocationName: fromLoc?.name ?? 'Unassigned',
          fromSlot: item.location_slot ?? '—',
          toLocationName: chaosAlloc.primaryBin.name,
          toSlot: chaosAlloc.allocations.map((a) => a.slotCode).join(', '),
        });
      } else if (toLoc) {
        const alloc = await allocateLocationSlot(orgId, toLoc.id);
        const parsedPos = parseSlotPositionFromCode(alloc.slotCode);
        updatedItems.push({
          ...item,
          location_id: alloc.locationId,
          location_slot: alloc.slotCode,
          slot_position: parsedPos,
          internal_sku:
            parsedPos != null
              ? formatInternalCopySku(toLoc.prefix || toLoc.name, parsedPos)
              : null,
          updated_at: now,
        });
        manifestItems.push({
          inventoryItemId: item.id,
          sku: item.sku,
          title: item.title,
          setName: item.set_name,
          condition: item.condition,
          quantity: item.quantity,
          fromLocationName: fromLoc?.name ?? 'Unassigned',
          fromSlot: item.location_slot ?? '—',
          toLocationName: destinationName,
          toSlot: alloc.slotCode,
        });
      }
    }

    const manifest: TransferManifest = {
      id: `TRF-${Date.now().toString().slice(-6)}`,
      createdAt: now,
      label: payload.label,
      fromLocationName: fromLoc?.name ?? 'Unassigned',
      toLocationName: destinationName,
      items: manifestItems,
    };

    const changedLocations = workingLocations.filter((l) => updatedLocationIds.has(l.id));
    const changedStreams = workingStreams.filter((s) => updatedStreamIds.has(s.id));

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: updatedItems},
      storageLocations: changedLocations.length > 0 ? {upserts: changedLocations} : undefined,
      chaosStreams: changedStreams.length > 0 ? {upserts: changedStreams} : undefined,
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Shop Staff',
            action: 'location.transfer_manifest',
            entity_type: 'storage_location',
            entity_id: toLoc?.id ?? fromLoc?.id ?? orgId,
            summary: `Transferred ${updatedItems.length} card line(s) from ${manifest.fromLocationName} to ${manifest.toLocationName} (${manifest.label}).`,
            metadata: {manifestId: manifest.id, count: updatedItems.length},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
    pushToast(`Transferred ${updatedItems.length} card(s) to ${destinationName}`, 'success');
    return manifest;
  };

  const handleSaveCleanedPhoto = async (item: InventoryItem, cleanedDataUrl: string) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    let persistedImageUrl: string | null = null;

    if (runtimeMode === 'supabase') {
      const supabase = getSupabaseClient();
      if (!supabase) {
        throw new Error('Supabase client is not configured for photo upload.');
      }
      const res = await fetch(cleanedDataUrl);
      const rawBlob = await res.blob();
      const webpBlob =
        rawBlob.type === 'image/webp' ? rawBlob : new Blob([rawBlob], {type: 'image/webp'});
      const storagePath = `${orgId}/inventory-${item.id}.webp`;
      const {error: uploadErr} = await supabase.storage
        .from('card-photos')
        .upload(storagePath, webpBlob, {upsert: true, contentType: 'image/webp'});
      if (uploadErr) {
        throw new Error(`Failed to upload cleaned photo: ${uploadErr.message}`);
      }
      const {data: signed, error: signErr} = await supabase.storage
        .from('card-photos')
        .createSignedUrl(storagePath, 3600);
      if (signErr || !signed?.signedUrl || !signed.signedUrl.startsWith('https://')) {
        throw new Error('Could not generate signed Storage URL for cleaned photo.');
      }
      persistedImageUrl = signed.signedUrl;
    } else if (!/^data:image\//i.test(cleanedDataUrl.trim())) {
      persistedImageUrl = cleanedDataUrl;
    }

    await persistWorkspaceDiff(orgId, {
      inventoryItems: {
        upserts: [
          {
            ...item,
            image_url: persistedImageUrl,
            watermarked_image_url: persistedImageUrl,
            scan_image_url: item.scan_image_url ?? item.image_url,
            updated_at: now,
          },
        ],
      },
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Shop Staff',
            action: 'catalog.photo_cleaned',
            entity_type: 'inventory_item',
            entity_id: item.id,
            summary: `Saved studio-cleaned watermarked photo for "${item.title}".`,
            metadata: {},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
    pushToast(`Saved studio photo for ${item.title}`, 'success');
  };

  const handleSubmitBinderHoldRequest = async (payload: {
    buyerName: string;
    buyerContact: string;
    note: string;
    itemIds: string[];
  }) => {
    if (!workspace) {
      return;
    }
    const orgId = workspace.organization.id;
    const now = new Date().toISOString();
    const titles = payload.itemIds
      .map((id) => workspace.inventoryItems.find((i) => i.id === id)?.title)
      .filter(Boolean);
    await persistWorkspaceDiff(orgId, {
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: payload.buyerName || 'Public Buyer',
            action: 'binder.hold_request',
            entity_type: 'inventory_item',
            entity_id: payload.itemIds[0] ?? null,
            summary: `Trade Binder hold request from ${payload.buyerName} (${payload.buyerContact}) for ${payload.itemIds.length} card(s): ${titles.slice(0, 3).join(', ')}.`,
            metadata: {
              buyerName: payload.buyerName,
              buyerContact: payload.buyerContact,
              note: payload.note,
              itemIds: payload.itemIds,
            },
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
    pushToast(`Hold request logged for ${payload.buyerName}`, 'success');
  };

  const updateScanSessionUrl = useCallback((sessionId: string | null) => {
    setScanSessionId(sessionId);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const nextUrl = sessionId
        ? `/scanning?session=${encodeURIComponent(sessionId)}`
        : '/scanning';
      window.history.replaceState(null, '', nextUrl);
    }
  }, []);

  const handleCreateScanningSession = async (payload: {
    name: string;
    method: 'computer' | 'mobile';
  }): Promise<ScanSession> => {
    if (!workspace) {
      throw new Error('Workspace not loaded.');
    }
    const now = new Date().toISOString();
    const session: ScanSession = {
      id: crypto.randomUUID(),
      org_id: workspace.organization.id,
      created_by: null,
      name: payload.name,
      mode: 'scan',
      rule_set_id: workspace.siftRuleSets[0]?.id ?? null,
      mobile_token_hash: payload.method === 'mobile' ? crypto.randomUUID() : null,
      mobile_token_expires_at:
        payload.method === 'mobile'
          ? new Date(Date.now() + 24 * 3600 * 1000).toISOString()
          : null,
      is_active: true,
      status: 'open',
      closed_at: null,
      close_reason: null,
      total_scanned: 0,
      created_at: now,
      updated_at: now,
    };
    await persistWorkspaceDiff(workspace.organization.id, {
      scanSessions: {upserts: [session]},
    });
    await reloadCurrentOrg();
    return session;
  };

  const handleUpdateScanningSession = async (session: ScanSession) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      scanSessions: {upserts: [session]},
    });
    await reloadCurrentOrg();
  };

  const handleDeleteScanningSession = async (sessionId: string) => {
    if (!workspace) {
      return;
    }
    const existing = workspace.scanSessions.find((s) => s.id === sessionId);
    if (!existing) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      scanSessions: {
        upserts: [{...existing, is_active: false, updated_at: new Date().toISOString()}],
      },
    });
    await reloadCurrentOrg();
  };

  const handleCloseScanningSession = async (
    sessionId: string,
    reason: ScanSessionCloseReason,
  ) => {
    if (!workspace) {
      return;
    }
    const existing = workspace.scanSessions.find((s) => s.id === sessionId);
    if (!existing) {
      return;
    }
    const now = new Date().toISOString();
    const closedSession = closeSessionModel(existing, reason, now);
    const dismissedItems =
      reason === 'manual_end'
        ? dismissUnaddedSessionItems(workspace.scanItems, sessionId, now)
        : [];
    await persistWorkspaceDiff(workspace.organization.id, {
      scanSessions: {upserts: [closedSession]},
      ...(dismissedItems.length > 0 ? {scanItems: {upserts: dismissedItems}} : {}),
    });
    if (scanSessionId === sessionId) {
      updateScanSessionUrl(null);
    }
    await reloadCurrentOrg();
  };

  const handleReopenScanningSession = async (sessionId: string) => {
    if (!workspace) {
      return;
    }
    const existing = workspace.scanSessions.find((s) => s.id === sessionId);
    if (!existing) {
      return;
    }
    const now = new Date().toISOString();
    const {updatedSession, restoredItems} = reopenSessionModel(
      existing,
      workspace.scanItems,
      now,
    );
    await persistWorkspaceDiff(workspace.organization.id, {
      scanSessions: {upserts: [updatedSession]},
      ...(restoredItems.length > 0 ? {scanItems: {upserts: restoredItems}} : {}),
    });
    await reloadCurrentOrg();
    pushToast(`Reopened "${existing.name}"`, 'success');
  };

  const handleSaveScanItems = async (items: ScanItem[]) => {
    if (!workspace || items.length === 0) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      scanItems: {upserts: items},
    });
    try {
      await reloadCurrentOrg();
    } catch (refreshErr) {
      console.warn(
        '[DeckLedger:ScanRefresh] Post-save workspace refresh failed; card was saved:',
        refreshErr,
      );
    }
  };

  const handleDeleteScanItem = async (scanItemId: string) => {
    if (!workspace) {
      return;
    }
    await persistWorkspaceDiff(workspace.organization.id, {
      scanItems: {deleteIds: [scanItemId]},
    });
    await reloadCurrentOrg();
  };

  const handleCommitScanQueue = async (items: ScanQueueItem[]) => {
    if (!workspace || items.length === 0) {
      return;
    }
    const orgId = workspace.organization.id;
    const defaultLoc = workspace.storageLocations[0];
    const workingLocations = workspace.storageLocations.map((l) => ({...l}));
    const workingStreams = (workspace.chaosStreams ?? []).map((s) => ({...s}));
    const updatedLocationIds = new Set<string>();
    const updatedStreamIds = new Set<string>();
    const now = new Date().toISOString();
    const upsertedInventoryItems: InventoryItem[] = [];
    const committedScanItems: ScanItem[] = [];
    const putAwayDrafts: Array<{
      entry: ScanQueueItem;
      invItem: InventoryItem;
      scanIndex: number;
    }> = [];

    const buildMatchKey = (params: {
      game: string;
      setName: string;
      cardNumber: string;
      finish: string;
      condition: string;
      language: string;
    }) =>
      [
        params.game.trim().toLowerCase(),
        params.setName.trim().toLowerCase(),
        params.cardNumber.trim().toLowerCase(),
        params.finish.trim().toLowerCase(),
        params.condition.trim().toLowerCase(),
        normalizeLanguage(params.language).toLowerCase(),
      ].join('|');

    // Index existing in-stock inventory + newly upserted items in this batch by card key
    const matchByKey = new Map<string, InventoryItem>();
    for (const inv of workspace.inventoryItems) {
      if (inv.quantity > 0 && inv.status !== 'sold_out') {
        const key = buildMatchKey({
          game: inv.category,
          setName: inv.set_name,
          cardNumber: inv.card_number,
          finish: inv.finish,
          condition: inv.condition,
          language: inv.language ?? 'EN',
        });
        if (!matchByKey.has(key)) {
          matchByKey.set(key, inv);
        }
      }
    }

    let addedCopyCount = 0;
    for (const entry of items) {
      const res = entry.result;
      const cond = res.conditionEstimate || 'NM';
      const lang = normalizeLanguage(res.language);
      const matchKey = buildMatchKey({
        game: res.game,
        setName: res.setName ?? '',
        cardNumber: res.collectorNumber ?? '',
        finish: res.finish,
        condition: cond,
        language: lang,
      });

      const existingMatch = matchByKey.get(matchKey);
      let targetInvId: string;

      if (existingMatch) {
        const nextQty = existingMatch.quantity + 1;
        const resolvedMarket =
          typeof res.marketPrice === 'number' && res.marketPrice > 0
            ? res.marketPrice
            : existingMatch.market_price;
        const resolvedMarketUsd =
          typeof res.marketPrice === 'number' && res.marketPrice > 0
            ? res.marketPrice
            : existingMatch.market_price_usd;
        const updatedItem: InventoryItem = {
          ...existingMatch,
          quantity: nextQty,
          market_price: resolvedMarket,
          market_price_usd: resolvedMarketUsd,
          status: existingMatch.status === 'sold_out' ? 'in_stock' : existingMatch.status,
          updated_at: now,
        };
        if (
          updatedItem.list_price <= 0 &&
          !updatedItem.manual_price_override &&
          resolvedMarket &&
          resolvedMarket > 0
        ) {
          updatedItem.list_price = computeDefaultIntakeListPrice({
            item: updatedItem,
            rules: workspace.repricingRules,
            feeConfigs: workspace.platformFeeConfigs,
            currencyCtx: getOrgCurrencyContext(workspace.organization),
          });
        }
        matchByKey.set(matchKey, updatedItem);
        const existingIdx = upsertedInventoryItems.findIndex((i) => i.id === updatedItem.id);
        if (existingIdx >= 0) {
          upsertedInventoryItems[existingIdx] = updatedItem;
        } else {
          upsertedInventoryItems.push(updatedItem);
        }
        targetInvId = updatedItem.id;
        putAwayDrafts.push({
          entry,
          invItem: updatedItem,
          scanIndex: addedCopyCount + 1,
        });
      } else {
        const targetLocId = entry.destinationLocationId || defaultLoc?.id || null;
        let alloc: {locationId: string; slotCode: string} | null = null;
        let chaosAssign: ReturnType<typeof assignNextChaosSlot> | null = null;

        if (targetLocId && targetLocId.startsWith('chaos:')) {
          const targetStream =
            targetLocId === 'chaos:auto'
              ? resolveChaosStreamForCard(workingStreams, {
                  game: res.game,
                  marketPrice: res.marketPrice ?? null,
                  finish: res.finish,
                  isGraded: false,
                })
              : workingStreams.find((s) => `chaos:${s.id}` === targetLocId) ?? null;

          if (targetStream) {
            const chaosAlloc = allocateChaosSlot({
              stream: targetStream,
              locations: workingLocations,
              incomingQty: 1,
              now,
            });
            const sIdx = workingStreams.findIndex((s) => s.id === targetStream.id);
            if (sIdx >= 0) {
              workingStreams[sIdx] = chaosAlloc.updatedStream;
              updatedStreamIds.add(targetStream.id);
            }
            for (const bin of chaosAlloc.upsertedBins) {
              const bIdx = workingLocations.findIndex((l) => l.id === bin.id);
              if (bIdx >= 0) {
                workingLocations[bIdx] = bin;
              } else {
                workingLocations.push(bin);
              }
              updatedLocationIds.add(bin.id);
            }
            alloc = {
              locationId: chaosAlloc.primaryBin.id,
              slotCode: chaosAlloc.primarySlotCode,
            };
          }
        } else {
          const targetLoc = targetLocId
            ? workingLocations.find((l) => l.id === targetLocId) ?? null
            : null;
          chaosAssign = targetLoc
            ? assignNextChaosSlot({targetLocation: targetLoc, allLocations: workingLocations})
            : null;
          const resolvedLocId = chaosAssign?.location.id ?? targetLocId;
          if (chaosAssign) {
            const locIdx = workingLocations.findIndex((l) => l.id === chaosAssign!.location.id);
            if (locIdx >= 0) {
              workingLocations[locIdx] = {
                ...workingLocations[locIdx],
                current_slot_count: chaosAssign.slotPosition,
                updated_at: now,
              };
              updatedLocationIds.add(chaosAssign.location.id);
            }
          }
          alloc = resolvedLocId ? await allocateLocationSlot(orgId, resolvedLocId) : null;
        }
        const newInvId = crypto.randomUUID();
        const resolvedMarket =
          typeof res.marketPrice === 'number' && res.marketPrice > 0 ? res.marketPrice : null;
        const rawPreview =
          (
            entry.cropPreviews.find((c) => c.region === 'full') ??
            entry.cropPreviews.find((c) => c.region !== 'composite') ??
            entry.cropPreviews[0]
          )?.dataUrl ?? null;
        const safeImageUrl =
          runtimeMode === 'supabase' && rawPreview?.startsWith('data:') ? null : rawPreview;

        const cleanedCardName =
          stripTrailingCollectorNumber(res.cardName) || res.cardName;
        const cleanedCollectorNumber = cleanCollectorNumber(res.collectorNumber);
        const cleanedRarity = sanitizeRarityValue(res.rarity);

        const hasManualListPrice =
          typeof entry.listPrice === 'number' &&
          Number.isFinite(entry.listPrice) &&
          entry.listPrice > 0;
        const createdItem: InventoryItem = {
          id: newInvId,
          org_id: orgId,
          sku: generateSku({
            setCode: res.setCode,
            game: res.game,
            collectorNumber: cleanedCollectorNumber,
            idSuffix: entry.id,
          }),
          internal_sku: chaosAssign?.internalSku ?? null,
          slot_position: chaosAssign?.slotPosition ?? null,
          category: res.game,
          title: cleanedCardName,
          card_name: cleanedCardName,
          set_name: res.setName ?? '',
          card_number: cleanedCollectorNumber,
          collector_number: cleanedCollectorNumber,
          rarity: cleanedRarity,
          condition: cond,
          finish: res.finish,
          language: lang,
          grading_company: null,
          grade_value: null,
          quantity: 1,
          is_bulk: false,
          cost_basis:
            typeof entry.costBasis === 'number' && Number.isFinite(entry.costBasis)
              ? entry.costBasis
              : 0,
          market_price: resolvedMarket,
          market_price_usd: resolvedMarket,
          source_currency: 'USD',
          list_price: hasManualListPrice ? entry.listPrice! : 0,
          manual_price_override: hasManualListPrice,
          location_id: alloc?.locationId ?? null,
          location_slot: alloc?.slotCode ?? null,
          image_url: safeImageUrl,
          scan_image_url: safeImageUrl,
          listing_image_source: 'auto',
          status: 'in_stock',
          notes: [
            entry.sorterBinCode ? `Chute ${entry.sorterBinCode}` : null,
            res.rarity,
            res.year ? String(res.year) : null,
            res.diagnosticReason,
          ]
            .filter(Boolean)
            .join(' · '),
          created_at: now,
          updated_at: now,
        };
        if (!hasManualListPrice && resolvedMarket && resolvedMarket > 0) {
          createdItem.list_price = computeDefaultIntakeListPrice({
            item: createdItem,
            rules: workspace.repricingRules,
            feeConfigs: workspace.platformFeeConfigs,
            currencyCtx: getOrgCurrencyContext(workspace.organization),
          });
        }
        matchByKey.set(matchKey, createdItem);
        upsertedInventoryItems.push(createdItem);
        targetInvId = newInvId;
        putAwayDrafts.push({
          entry,
          invItem: createdItem,
          scanIndex: addedCopyCount + 1,
        });
      }

      addedCopyCount += 1;
    }

    const workingLocById = new Map(workingLocations.map((l) => [l.id, l]));
    const putAwayItems: PutAwayItemInput[] = putAwayDrafts.map(
      ({entry, invItem, scanIndex}) => {
        const loc = invItem.location_id
          ? workingLocById.get(invItem.location_id)
          : undefined;
        const binCurrentCount = loc
          ? (loc.current_slot_count ?? loc.last_sequence_num ?? null)
          : null;
        const binCapacity = loc
          ? (loc.slot_capacity ?? loc.max_capacity ?? null)
          : null;

        if (entry.scanItemId) {
          const existingScan = workspace.scanItems.find(
            (s) => s.id === entry.scanItemId,
          );
          if (existingScan) {
            committedScanItems.push({
              ...existingScan,
              inventory_item_id: invItem.id,
              status: 'committed',
              raw_ai_payload: {
                ...(existingScan.raw_ai_payload &&
                typeof existingScan.raw_ai_payload === 'object'
                  ? existingScan.raw_ai_payload
                  : {}),
                location_code: invItem.location_slot ?? null,
                location_id: invItem.location_id ?? null,
                bin_current_count: binCurrentCount,
                bin_capacity: binCapacity,
                scan_index: scanIndex,
                finish: invItem.finish,
                quantity: 1,
                location_summary: {
                  location_code: invItem.location_slot ?? null,
                  location_id: invItem.location_id ?? null,
                  bin_current_count: binCurrentCount,
                  bin_capacity: binCapacity,
                  scan_index: scanIndex,
                },
              },
              updated_at: now,
            });
          }
        }

        return {
          id: entry.id || invItem.id,
          inventoryItemId: invItem.id,
          cardName: invItem.card_name || invItem.title,
          setName: invItem.set_name,
          cardNumber: invItem.collector_number || invItem.card_number,
          finish: invItem.finish,
          condition: invItem.condition,
          quantity: 1,
          imageUrl: invItem.image_url,
          locationId: invItem.location_id,
          locationCode: invItem.location_slot,
          binCurrentCount,
          binCapacity,
          scanIndex,
        };
      },
    );

    const changedLocations = workingLocations.filter((l) => updatedLocationIds.has(l.id));
    const changedStreams = workingStreams.filter((s) => updatedStreamIds.has(s.id));
    await persistWorkspaceDiff(orgId, {
      inventoryItems: {upserts: upsertedInventoryItems},
      storageLocations: changedLocations.length > 0 ? {upserts: changedLocations} : undefined,
      chaosStreams: changedStreams.length > 0 ? {upserts: changedStreams} : undefined,
      scanItems: committedScanItems.length > 0 ? {upserts: committedScanItems} : undefined,
      activityLog: {
        inserts: [
          {
            id: crypto.randomUUID(),
            org_id: orgId,
            actor_user_id: null,
            actor_label: userEmail || 'Scanner',
            action: 'scanning.committed',
            entity_type: 'inventory_item',
            entity_id: upsertedInventoryItems[0]?.id ?? null,
            summary: `Committed ${addedCopyCount} scanned card(s) to inventory.`,
            metadata: {count: addedCopyCount, uniqueRows: upsertedInventoryItems.length},
            created_at: now,
          },
        ],
      },
    });
    await reloadCurrentOrg();
    presentPutAwayOutcome(putAwayItems);
  };

  const decodedPublicBinder = useMemo(() => {
    if (!publicBinderToken) {
      return null;
    }
    return decodeBinderConfig(publicBinderToken);
  }, [publicBinderToken]);

  if (pairRoute.isPairRoute) {
    return <MobilePairPage initialToken={pairRoute.token} />;
  }

  if (decodedPublicBinder && workspace) {
    const publicItems =
      decodedPublicBinder.itemIds.length > 0
        ? workspace.inventoryItems.filter((item) =>
            decodedPublicBinder.itemIds.includes(item.id),
          )
        : workspace.inventoryItems.filter((item) => item.quantity > 0);
    return (
      <PublicBinderView
        config={decodedPublicBinder}
        items={publicItems}
        onSubmitHoldRequest={handleSubmitBinderHoldRequest}
        onExitPublicView={() => {
          setPublicBinderToken(null);
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState(null, '', '/');
          }
        }}
      />
    );
  }

  if (showLanding) {
    return (
      <>
        <LandingPage
          runtimeMode={runtimeMode}
          onSignIn={() => {
            setAuthModalInitialTab('signin');
            setAuthModalInitialPlan(undefined);
            setAuthModalOpen(true);
          }}
          onGetStarted={(planTier) => {
            if (runtimeMode === 'demo') {
              setShowLanding(false);
              setActiveView('dashboard');
              if (typeof window !== 'undefined' && window.history?.pushState) {
                window.history.pushState(null, '', '/dashboard');
              }
              return;
            }
            setAuthModalInitialTab('signup');
            setAuthModalInitialPlan(planTier);
            setAuthModalOpen(true);
          }}
          onEnterDemo={() => {
            void handleEnterDemo();
          }}
        />

      <AuthPlanModal
          open={authModalOpen}
          canClose
          runtimeMode={runtimeMode}
          isAuthenticated={isAuthenticated}
          userEmail={userEmail}
          organization={workspace?.organization ?? null}
          initialTab={authModalInitialTab}
          initialPlan={authModalInitialPlan}
          onClose={() => setAuthModalOpen(false)}
          onSignIn={handleSignIn}
          onSignUp={handleSignUp}
          onSignInWithGoogle={handleSignInWithGoogle}
          onSignOut={handleSignOut}
          onCreateOrg={handleCreateOrg}
          onChangePlan={handleChangePlan}
          onResetDemo={handleResetDemo}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeView={activeView}
        onSelectView={navigateToView}
        orgName={workspace?.organization.name ?? ''}
        planTier={workspace?.organization.plan_tier ?? 'starter'}
        actionCount={topBarUnreadCount ?? actionCount}
        orgBilling={workspace ? getCurrentBillingRecord() : null}
        onOpenAccountModal={() => setAuthModalOpen(true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {demoSandboxActive && (
          <div className="bg-emerald-950 text-emerald-50 px-3 sm:px-6 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 print:hidden">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="inline-flex w-fit items-center rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2 py-0.5 text-[11px] font-semibold text-emerald-200 shrink-0">
                Interactive Demo Sandbox
              </span>
              <span className="text-emerald-100/90 line-clamp-2 sm:truncate">
                Exploring Cobalt Crown Cards with sample inventory, card images, orders &amp; price rules. Changes stay in your browser.
              </span>
            </div>
            <div className="flex w-full sm:w-auto flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex min-h-[44px] sm:min-h-[32px] items-center justify-center rounded-lg border border-emerald-700 bg-emerald-900/70 px-2.5 py-1 font-medium text-emerald-100 hover:bg-emerald-800 transition-colors"
              >
                Reset Demo
              </button>
              <button
                type="button"
                onClick={() => handleExitDemo(true)}
                className="inline-flex min-h-[44px] sm:min-h-[32px] items-center justify-center rounded-lg bg-emerald-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                Start 7-Day Free Trial →
              </button>
              <button
                type="button"
                onClick={() => handleExitDemo(false)}
                className="inline-flex min-h-[44px] sm:min-h-[32px] items-center justify-center rounded-lg px-2 py-1 font-medium text-emerald-200 hover:text-white hover:bg-emerald-900 transition-colors"
              >
                Exit Demo
              </button>
            </div>
          </div>
        )}
        <TopBar
          activeView={activeView}
          runtimeMode={runtimeMode}
          userEmail={userEmail}
          orgBilling={workspace ? getCurrentBillingRecord() : null}
          actionCount={actionCount}
          urgentAlerts={urgentAlertPreviews}
          onUnreadCountChange={setTopBarUnreadCount}
          onOpenAddInventory={() => setAddModalOpen(true)}
          onQuickScan={() => navigateToView('scanning')}
          onOpenActionCenter={() => navigateToView('action_center')}
          onOpenAccountModal={() => setAuthModalOpen(true)}
        />

        {persistentFailures.some(
          (failure) =>
            failure.key === 'connection-check-failed' ||
            failure.key.startsWith('sync-retry-failed:'),
        ) && (
          <div className="mx-auto w-full max-w-[1440px] px-4 pt-4 sm:px-6">
            <PersistentFailureBanner
              failures={persistentFailures.filter(
                (failure) =>
                  failure.key === 'connection-check-failed' ||
                  failure.key.startsWith('sync-retry-failed:'),
              )}
              onDismiss={dismissPersistentFailure}
              onRetry={(key) => {
                if (key === 'connection-check-failed') void handleVerifyConnections();
                if (key.startsWith('sync-retry-failed:')) {
                  void handleRetrySyncJob(key.slice('sync-retry-failed:'.length));
                }
              }}
            />
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0 max-w-[1440px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-28 rounded-xl border border-slate-200 bg-white animate-pulse" />
                ))}
              </div>
              <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
            </div>
          ) : loadError ? (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800 space-y-3"
            >
              <div className="font-medium">{loadError}</div>
              <button
                type="button"
                onClick={() => void hydrateWorkspace()}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
              >
                Retry
              </button>
            </div>
          ) : !workspace ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <h2 className="text-base font-semibold text-slate-900">Shop Sign-In Required</h2>
              <p className="mt-1 text-sm text-slate-500">
                Sign in and choose a subscription plan to open your card shop workspace.
              </p>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="mt-4 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Open Sign In &amp; Plans
              </button>
            </div>
          ) : activeView === 'listings_new' ? (
            <ErrorBoundary key="listings_new" sectionName="listings_new">
              <CreateListingWizard
                orgId={workspace.organization.id}
                inventoryItems={workspace.inventoryItems}
                inventoryTotalCount={workspace.inventoryTotalCount}
                hasMoreInventory={
                  workspace.inventoryTotalCount != null &&
                  workspace.inventoryItems.length < workspace.inventoryTotalCount
                }
                isLoadingMoreInventory={loadingMoreInventory}
                onLoadMoreInventory={handleLoadMoreInventory}
                existingListings={workspace.marketplaceListings}
                scanItems={workspace.scanItems}
                storageLocations={workspace.storageLocations}
                connections={workspace.marketplaceConnections}
                templates={workspace.listingTemplates}
                repricingRules={workspace.repricingRules}
                feeConfigs={workspace.platformFeeConfigs}
                currencyCtx={getOrgCurrencyContext(workspace.organization)}
                orgSettings={workspace.organization.settings}
                initialSelectedItemIds={wizardInitialItemIds}
                onBackToListings={() => {
                  setWizardInitialItemIds([]);
                  navigateToView('listings');
                }}
                onOpenPriceRules={() => {
                  setWizardInitialItemIds([]);
                  navigateToView('price_rules');
                }}
                onSaveRepricingRule={handleSaveRepricingRule}
                onPublish={async (payload: WizardPublishPayload) => {
                  const orgId = workspace.organization.id;
                  await persistWorkspaceDiff(orgId, {
                    listingBatches: {upserts: [payload.batch]},
                    marketplaceListings: {upserts: payload.listings},
                    syncQueue:
                      payload.jobs.length > 0
                        ? {upserts: payload.jobs}
                        : undefined,
                  });
                  let syncError: unknown = null;
                  let syncOutcome: MarketplaceSyncOutcomeSummary | null = null;
                  try {
                    syncOutcome = await triggerPublishSync(orgId, payload.jobs.length);
                  } catch (err) {
                    syncError = err;
                  }
                  await reloadCurrentOrg();
                  if (syncError) throw syncError;
                  setWizardInitialItemIds([]);
                  navigateToView('listings');
                  if (
                    payload.jobs.length > 0 &&
                    runtimeMode !== 'demo' &&
                    syncOutcome?.tone !== 'success'
                  ) {
                    return;
                  }
                  const syncSummary =
                    syncOutcome?.tone === 'success'
                      ? `${payload.publishedCount} synced`
                      : `${payload.publishedCount} queued for sync`;
                  pushToast(
                    `Created ${payload.listings.length} listing${payload.listings.length === 1 ? '' : 's'} (${syncSummary}, ${payload.draftCount} saved as draft).`,
                    'success',
                  );
                }}
              />
            </ErrorBoundary>
          ) : (
            <ErrorBoundary key={activeView} sectionName={activeView}>
            <div className="animate-page-enter">
              {(activeView === 'dashboard' ||
                activeView === 'action_center' ||
                activeView === 'analytics') && (
                <OverviewViews
                  view={activeView}
                  workspace={workspace}
                  actionCenterTab={
                    hubTab === 'cleanup' || hubTab === 'pricing'
                      ? (hubTab as ActionCenterTab)
                      : 'alerts'
                  }
                  onActionCenterTabChange={(tab) => updateHubTab(tab)}
                  cleanupContent={
                    <InventoryViews
                      view="inventory_cleanup"
                      workspace={workspace}
                      categories={categories}
                      onNavigate={navigateToView}
                      onOpenAddModal={() => setAddModalOpen(true)}
                      onUpdateInventoryItem={handleUpdateInventoryItem}
                      onDeleteInventoryItem={handleDeleteInventoryItem}
                      onAllocateNextSlot={handleAllocateNextSlot}
                      onCreateLocation={handleCreateLocation}
                      onUpdateLocation={handleUpdateLocation}
                      onDeleteLocation={handleDeleteLocation}
                      onMergeDuplicateGroup={handleMergeDuplicateGroup}
                      onImportCsvRows={handleImportCsvRows}
                    />
                  }
                  onNavigate={navigateToView}
                  onOpenAddInventory={() => setAddModalOpen(true)}
                  onApproveProposal={handleApproveProposal}
                  onRejectProposal={handleRejectProposal}
                  onApprovePendingPriceChanges={handleApprovePendingPriceChanges}
                  onRejectPendingPriceChanges={handleRejectPendingPriceChanges}
                  onUndoApprovedPriceChanges={handleUndoApprovedPriceChanges}
                  onConfirmScanItem={handleConfirmScanItem}
                  onRetrySyncJob={handleRetrySyncJob}
                  onAgingStockAction={handleAgingStockAction}
                  onBulkAgingAction={handleBulkAgingAction}
                  onApplyTieredAgingRules={handleApplyTieredAgingRules}
                  onOpenBundleBuilder={(ids) => {
                    setBundleBuilderInitialIds(ids);
                    setBundleBuilderOpen(true);
                  }}
                  onFixPriceGuardOutlier={handleFixPriceGuardOutlier}
                  onOpenBulkListing={(items) => setBulkListingItems(items)}
                  onSyncPriceDrift={handleSyncPriceDrift}
                  onRetryBatchFailedJobs={handleRetryBatchFailedJobs}
                  onAutoPriceAll={async () => {
                    if (!workspace) return 0;
                    const orgId = workspace.organization.id;
                    const now = new Date().toISOString();
                    const currencyCtx = getOrgCurrencyContext(workspace.organization);
                    const unpriced = findUnpricedItems(workspace.inventoryItems);
                    const updatedItems: InventoryItem[] = [];
                    for (const item of unpriced) {
                      if (item.manual_price_override || item.is_bulk || item.exclude_from_listing) {
                        continue;
                      }
                      const nextPrice = computeDefaultIntakeListPrice({
                        item,
                        rules: workspace.repricingRules,
                        feeConfigs: workspace.platformFeeConfigs,
                        currencyCtx,
                      });
                      if (nextPrice > 0) {
                        updatedItems.push({
                          ...item,
                          list_price: nextPrice,
                          manual_price_override: false,
                          updated_at: now,
                        });
                      }
                    }
                    if (updatedItems.length === 0) {
                      pushToast({
                        tone: 'info',
                        title: 'No market prices available',
                        description:
                          'Remaining unpriced cards have no market price yet — set prices in Inventory → Needs Price.',
                      });
                      return 0;
                    }
                    await persistWorkspaceDiff(orgId, {
                      inventoryItems: {upserts: updatedItems},
                      activityLog: {
                        inserts: [
                          {
                            id: crypto.randomUUID(),
                            org_id: orgId,
                            actor_user_id: null,
                            actor_label: userEmail || 'Auto-Price',
                            action: 'inventory.auto_priced',
                            entity_type: 'inventory_item',
                            entity_id: updatedItems[0]?.id ?? null,
                            summary: `Auto-priced ${updatedItems.length} unpriced card(s) using default Price Rule.`,
                            metadata: {count: updatedItems.length},
                            created_at: now,
                          },
                        ],
                      },
                    });
                    await reloadCurrentOrg();
                    pushToast({
                      tone: 'success',
                      title: `Auto-priced ${updatedItems.length} ${updatedItems.length === 1 ? 'card' : 'cards'}`,
                      description: 'Applied active default Price Rule with minimum floor.',
                    });
                    return updatedItems.length;
                  }}
                />
              )}

              {activeView === 'csv_center' && (
                <CsvHubView
                  workspace={workspace}
                  categories={categories}
                  mode={runtimeMode}
                  actorLabel={userEmail || undefined}
                  initialTab={
                    navPreset.tab === 'export' ||
                    navPreset.tab === 'templates' ||
                    navPreset.tab === 'import'
                      ? navPreset.tab
                      : initialRoute.tab === 'export' ||
                          initialRoute.tab === 'templates' ||
                          initialRoute.tab === 'import'
                        ? initialRoute.tab
                        : undefined
                  }
                  onTabConsumed={() =>
                    setNavPreset((prev) => ({...prev, tab: undefined}))
                  }
                  onRefreshWorkspace={reloadCurrentOrg}
                />
              )}

              {(activeView === 'inventory' || activeView === 'locations') && (
                <InventoryViews
                  view={activeView}
                  workspace={workspace}
                  categories={categories}
                  initialStatusFilter={navPreset.inventoryStatus}
                  initialCategoryFilter={navPreset.inventoryCategory}
                  initialBatchItemIds={navPreset.inventoryItemIds}
                  initialLocationIds={navPreset.inventoryLocationIds}
                  onBatchFilterConsumed={() =>
                    setNavPreset((prev) => ({
                      ...prev,
                      inventoryItemIds: undefined,
                      inventoryLocationIds: undefined,
                    }))
                  }
                  initialOpenImportCsv={navPreset.openImportCsv}
                  onImportCsvPresetConsumed={() =>
                    setNavPreset((prev) => ({...prev, openImportCsv: undefined}))
                  }
                  initialOpenNewLocation={navPreset.openNewLocation}
                  onNewLocationPresetConsumed={() =>
                    setNavPreset((prev) => ({...prev, openNewLocation: undefined}))
                  }
                  onNavigate={navigateToView}
                  onOpenCreateListing={(item) => {
                    setWizardInitialItemIds([item.id]);
                    navigateToView('listings_new');
                  }}
                  onOpenBulkListing={(items) => setBulkListingItems(items)}
                  onSyncPriceDrift={handleSyncPriceDrift}
                  onOpenAddModal={() => setAddModalOpen(true)}
                  onOpenPublicBinder={() => setPublicBinderOpen(true)}
                  onOpenPhotoStudio={(item) => setPhotoStudioItem(item)}
                  onOpenLocationTransfer={() => setLocationTransferOpen(true)}
                  onOpenBundleBuilder={(ids) => {
                    setBundleBuilderInitialIds(ids);
                    setBundleBuilderOpen(true);
                  }}
                  onBreakUpLot={handleBreakUpLot}
                  onUpdateInventoryItem={handleUpdateInventoryItem}
                  onBulkUpdateInventoryItems={handleBulkUpdateInventoryItems}
                  onDeleteInventoryItem={handleDeleteInventoryItem}
                  onBulkDeleteInventoryItems={handleBulkDeleteInventoryItems}
                  onLoadMoreInventory={handleLoadMoreInventory}
                  loadingMoreInventory={loadingMoreInventory}
                  onAllocateNextSlot={handleAllocateNextSlot}
                  onCreateLocation={handleCreateLocation}
                  onUpdateLocation={handleUpdateLocation}
                  onDeleteLocation={handleDeleteLocation}
                  onSaveChaosStream={handleSaveChaosStream}
                  onDeleteChaosStream={handleDeleteChaosStream}
                  onAutoAssignUnassigned={handleAutoAssignUnassigned}
                  onMergeDuplicateGroup={handleMergeDuplicateGroup}
                  onImportCsvRows={handleImportCsvRows}
                  mode={runtimeMode}
                  actorLabel={userEmail || undefined}
                  onRefreshWorkspace={reloadCurrentOrg}
                />
              )}

              {(activeView === 'listings' ||
                activeView === 'orders' ||
                activeView === 'price_rules' ||
                activeView === 'marketplaces') && (
                <SellingViews
                  view={activeView}
                  workspace={workspace}
                  categories={categories}
                  initialListingsTab={initialListingsTab}
                  onListingsTabHandled={() => setInitialListingsTab(undefined)}
                  initialOrderStatusFilter={navPreset.ordersStatus}
                  onOrderStatusFilterConsumed={() =>
                    setNavPreset((prev) => ({...prev, ordersStatus: undefined}))
                  }
                  onOpenTemplatesFromMarketplaces={() => {
                    setInitialListingsTab('templates');
                    navigateToView('listings');
                  }}
                  onNavigate={navigateToView}
                  onOpenPhotoStudio={(item) => {
                    const target = item ?? workspace.inventoryItems[0] ?? null;
                    if (target) {
                      setPhotoStudioItem(target);
                    }
                  }}
                  onOpenPublicBinder={() => setPublicBinderOpen(true)}
                  onUpdateListingPrice={handleUpdateListingPrice}
                  onCreateMultiChannelListings={handleCreateMultiChannelListings}
                  onSimulateOrder={handleSimulateOrder}
                  onUpdateOrderStatus={handleUpdateOrderStatus}
                  onBulkUpdateOrders={handleBulkUpdateOrders}
                  onUpdateOrderTracking={handleUpdateOrderTracking}
                  onUpdateOrderShippingCost={async (order, shippingCost) => {
                    if (!workspace) return;
                    const nowIso = new Date().toISOString();
                    await persistWorkspaceDiff(workspace.organization.id, {
                      orders: {
                        upserts: [
                          {
                            ...order,
                            shipping_cost: Math.max(0, Math.round(shippingCost * 100) / 100),
                            shipping_cost_source: 'manual',
                            updated_at: nowIso,
                          },
                        ],
                      },
                    });
                    await reloadCurrentOrg();
                  }}
                  onImportTcgplayerOrders={handleImportTcgplayerOrders}
                  onLinkTcgplayerSku={handleLinkTcgplayerSku}
                  onReassignItemLocation={async (inventoryItemId, nextLocationId) => {
                    const item = workspace.inventoryItems.find((i) => i.id === inventoryItemId);
                    const loc = workspace.storageLocations.find((l) => l.id === nextLocationId);
                    if (!item || !loc) return;
                    const reseq = resequenceItemsToBatch({items: [item], targetLocation: loc});
                    await persistWorkspaceDiff(workspace.organization.id, {
                      inventoryItems: {upserts: reseq.updatedItems},
                      storageLocations: {upserts: [reseq.updatedLocation]},
                    });
                    await reloadCurrentOrg();
                  }}
                  onUpdateFeeConfig={handleUpdateFeeConfig}
                  onSaveRepricingRule={handleSaveRepricingRule}
                  onDeleteRepricingRule={handleDeleteRepricingRule}
                  onRunRepricing={handleRunRepricing}
                  onApproveProposal={handleApproveProposal}
                  onRejectProposal={handleRejectProposal}
                  onClearManualOverride={handleClearManualOverride}
                  onToggleConnection={handleToggleConnection}
                  onAddConnection={handleAddConnection}
                  onRemoveConnection={handleRemoveConnection}
                  onSaveConnectionSettings={handleSaveConnectionSettings}
                  onOpenPriceRules={() => setActiveView('price_rules')}
                  onOpenMarketplaces={() => setActiveView('marketplaces')}
                  onOpenActionCenterPricing={() => navigateToView('action_center', {tab: 'pricing'})}
                  onConnectOAuth={handleConnectOAuth}
                  onConnectCredentials={handleConnectCredentials}
                  onVerifyConnections={handleVerifyConnections}
                  onRetrySyncJob={handleRetrySyncJob}
                  onSyncChannelNow={handleSyncChannelNow}
                  onSaveTemplate={handleSaveTemplate}
                  onDeleteTemplate={handleDeleteTemplate}
                  onSetDefaultTemplate={handleSetDefaultTemplate}
                  onSavePriceRule={handleSavePriceRule}
                  onDeletePriceRule={handleDeletePriceRule}
                  onEvaluatePriceRules={handleEvaluatePriceRules}
                />
              )}

              {FEATURES.buylistEnabled && activeView === 'buylist' && (
                <BuylistView
                  workspace={workspace}
                  categories={categories}
                  onCreateSession={handleCreateBuylistSession}
                  onUpdateSession={handleUpdateBuylistSession}
                  onDeleteSession={handleDeleteBuylistSession}
                  onUpsertBuylistItem={handleUpsertBuylistItem}
                  onUpsertBuylistItems={handleUpsertBuylistItems}
                  onDeleteBuylistItem={handleDeleteBuylistItem}
                  onSavePayoutRule={handleSaveBuylistPayoutRule}
                  onDeletePayoutRule={handleDeleteBuylistPayoutRule}
                  onCommitSession={handleCommitBuylistSession}
                />
              )}

              {activeView === 'scanning' && (
                <ScanningHub
                  activeTab={hubTab === 'history' ? 'history' : 'queue'}
                  onTabChange={(tab) => updateHubTab(tab)}
                  historyCount={getClosedSessions(workspace.scanSessions).length}
                  queueContent={
                    <ScanningView
                      workspace={workspace}
                      categories={categories}
                      initialSessionId={scanSessionId}
                      initialNeedsReviewFilter={navPreset.scanningNeedsReview}
                      onSessionIdChange={updateScanSessionUrl}
                      onCreateSession={handleCreateScanningSession}
                      onUpdateSession={handleUpdateScanningSession}
                      onDeleteSession={handleDeleteScanningSession}
                      onCloseSession={handleCloseScanningSession}
                      onReopenSession={handleReopenScanningSession}
                      onViewHistory={() => updateHubTab('history')}
                      onViewInventory={() => navigateToView('inventory')}
                      onCreateLocation={handleCreateLocationWithId}
                      onSaveScanItems={handleSaveScanItems}
                      onDeleteScanItem={handleDeleteScanItem}
                      onCommitScanQueue={handleCommitScanQueue}
                      onCreateSorterDevice={handleCreateSorterDevice}
                      onToggleSorterDevice={handleToggleSorterDevice}
                      onDeleteSorterDevice={handleDeleteSorterDevice}
                      onStageHardwareScan={handleStageHardwareScan}
                      onOpenPricing={() => navigateToView('pricing')}
                      onBuyScanPack={handleBuyScanPack}
                      onOpenBulkListing={(items) => setBulkListingItems(items)}
                    />
                  }
                  historyContent={
                    <ScanAndWorkspaceViews
                      view="scan_history"
                      workspace={workspace}
                      categories={categories}
                      onCreateScanSession={handleCreateScanSession}
                      onCommitScanItem={handleConfirmScanItem}
                      onReopenSession={handleReopenScanningSession}
                      onOpenPutAwaySummary={(sess) => {
                        const sessItems = workspace.scanItems.filter(
                          (i) => i.session_id === sess.id,
                        );
                        const items = buildPutAwayItemsFromScanItems({
                          scanItems: sessItems,
                          inventoryItems: workspace.inventoryItems,
                          storageLocations: workspace.storageLocations,
                        });
                        setPutAwaySummaryState({
                          open: true,
                          items,
                          subtitle: `Put-away summary for "${sess.name}"`,
                        });
                      }}
                      onUpdateOrgName={handleUpdateOrgName}
                      onUpdateOrgSettings={handleUpdateOrgSettings}
                      onUpdateOrgCurrency={handleUpdateOrgCurrency}
                      onChangePlan={handleChangePlan}
                      onAddCustomCategory={(cat) =>
                        setCustomCategories((prev) =>
                          prev.includes(cat) ? prev : [...prev, cat],
                        )
                      }
                    />
                  }
                />
              )}

              {activeView === 'scan_sift' && (
                <ScanSiftView
                  workspace={workspace}
                  categories={categories}
                  onCreateScanSession={handleCreateScanSession}
                  onSaveSiftRule={handleSaveSiftRule}
                  onDeleteSiftRule={handleDeleteSiftRule}
                  onUpdateSiftBin={handleUpdateSiftBin}
                  onBinItemAction={handleBinItemAction}
                />
              )}

              {activeView === 'settings' && (
                <ScanAndWorkspaceViews
                  view="settings"
                  workspace={workspace}
                  categories={categories}
                  settingsTab={
                    hubTab === 'team' ||
                    hubTab === 'billing' ||
                    hubTab === 'activity' ||
                    hubTab === 'help'
                      ? (hubTab as SettingsHubTab)
                      : 'general'
                  }
                  onSettingsTabChange={(tab) => updateHubTab(tab)}
                  onCreateScanSession={handleCreateScanSession}
                  onCommitScanItem={handleConfirmScanItem}
                  onUpdateOrgName={handleUpdateOrgName}
                  onUpdateOrgSettings={handleUpdateOrgSettings}
                  onUpdateOrgCurrency={handleUpdateOrgCurrency}
                  onChangePlan={handleChangePlan}
                  onAddCustomCategory={(cat) =>
                    setCustomCategories((prev) => (prev.includes(cat) ? prev : [...prev, cat]))
                  }
                  onOpenPricing={() => navigateToView('pricing')}
                  runtimeMode={runtimeMode}
                  onStartPlanCheckout={(planId) =>
                    handleStartBillingCheckout({purchaseType: 'subscription', planId})
                  }
                  onBuyScanPack={handleBuyScanPack}
                  onOpenBillingPortal={handleOpenBillingPortal}
                />
              )}

              {activeView === 'pricing' && (
                <PricingView
                  billing={getCurrentBillingRecord()}
                  onStartCheckout={handleStartBillingCheckout}
                  onOpenPortal={handleOpenBillingPortal}
                  onBackToSettings={() => {
                    navigateToView('settings');
                    updateHubTab('billing');
                  }}
                />
              )}
            </div>
            </ErrorBoundary>
          )}
        </main>
      </div>

      <MobileBottomNav
        activeView={activeView}
        onSelectView={navigateToView}
        onOpenMore={() => setMobileMenuOpen(true)}
      />

      {workspace && (
        <AddInventoryModal
          open={addModalOpen}
          orgId={workspace.organization.id}
          categories={categories}
          locations={workspace.storageLocations}
          chaosStreams={workspace.chaosStreams}
          currency={getOrgCurrencyContext(workspace.organization).baseCurrency}
          onClose={() => setAddModalOpen(false)}
          onAdd={handleAddInventory}
        />
      )}

      {workspace && (
        <PutAwaySummaryModal
          open={putAwaySummaryState.open}
          items={putAwaySummaryState.items}
          title={putAwaySummaryState.title}
          subtitle={putAwaySummaryState.subtitle}
          onClose={() =>
            setPutAwaySummaryState((prev) => ({...prev, open: false}))
          }
          onViewInInventory={({itemIds, locationIds}) => {
            navigateToView('inventory', {
              inventoryItemIds: itemIds.length > 0 ? itemIds : undefined,
              inventoryLocationIds:
                locationIds.length > 0 ? locationIds : undefined,
            });
          }}
        />
      )}

      {workspace && (
        <PublicBinderModal
          open={publicBinderOpen}
          workspace={workspace}
          onClose={() => setPublicBinderOpen(false)}
          onSubmitHoldRequest={handleSubmitBinderHoldRequest}
        />
      )}

      {workspace && (
        <LocationTransferModal
          open={locationTransferOpen}
          workspace={workspace}
          onClose={() => setLocationTransferOpen(false)}
          onExecuteTransfer={handleExecuteLocationTransfer}
        />
      )}

      {workspace && (
        <PhotoWatermarkStudioModal
          open={Boolean(photoStudioItem)}
          item={photoStudioItem}
          shopName={workspace.organization.name}
          onClose={() => setPhotoStudioItem(null)}
          onSaveCleanedPhoto={handleSaveCleanedPhoto}
        />
      )}

      {workspace && (
        <BulkListingDrawer
          open={Boolean(bulkListingItems && bulkListingItems.length > 0)}
          orgId={workspace.organization.id}
          items={bulkListingItems ?? []}
          connections={workspace.marketplaceConnections}
          templates={workspace.listingTemplates}
          rules={workspace.repricingRules}
          feeConfigs={workspace.platformFeeConfigs}
          currencyCtx={getOrgCurrencyContext(workspace.organization)}
          orgSettings={workspace.organization.settings}
          existingSyncQueue={workspace.syncQueue}
          onClose={() => setBulkListingItems(null)}
          onUpdateItemInline={handleUpdateInventoryItem}
          onEnqueueBatch={async (payload: BulkListingEnqueuePayload) => {
            const orgId = workspace.organization.id;
            await persistWorkspaceDiff(orgId, {
              listingBatches: {upserts: [payload.batch]},
              marketplaceListings: {upserts: payload.listings},
              syncQueue: payload.jobs.length > 0 ? {upserts: payload.jobs} : undefined,
            });
            let syncError: unknown = null;
            try {
              await triggerPublishSync(orgId, payload.jobs.length);
            } catch (err) {
              syncError = err;
            }
            await reloadCurrentOrg();
            if (syncError) throw syncError;
          }}
          onRetryFailedJobs={async (failed) => {
            const now = new Date().toISOString();
            await persistWorkspaceDiff(workspace.organization.id, {
              syncQueue: {
                upserts: failed.map((j) => ({
                  ...j,
                  status: 'queued',
                  next_attempt_at: now,
                  last_error: null,
                  updated_at: now,
                })),
              },
            });
            await reloadCurrentOrg();
          }}
        />
      )}

      {workspace && (
        <LotBuilderModal
          open={bundleBuilderOpen}
          workspace={workspace}
          initialSelectedIds={bundleBuilderInitialIds}
          onClose={() => {
            setBundleBuilderOpen(false);
            setBundleBuilderInitialIds(undefined);
          }}
          onSave={handleSaveLots}
        />
      )}

      <AuthPlanModal
        open={authModalOpen}
        canClose={runtimeMode === 'demo' || Boolean(workspace) || showLanding}
        runtimeMode={runtimeMode}
        isAuthenticated={isAuthenticated}
        userEmail={userEmail}
        organization={workspace?.organization ?? null}
        initialTab={authModalInitialTab}
        initialPlan={authModalInitialPlan}
        onClose={() => setAuthModalOpen(false)}
        onSignIn={handleSignIn}
        onSignUp={handleSignUp}
        onSignInWithGoogle={handleSignInWithGoogle}
        onSignOut={handleSignOut}
        onCreateOrg={handleCreateOrg}
        onChangePlan={handleChangePlan}
        onResetDemo={handleResetDemo}
      />
    </div>
  );
}
