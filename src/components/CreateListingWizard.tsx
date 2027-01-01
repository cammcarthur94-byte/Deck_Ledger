import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  ImageOff,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {resolveInventoryThumbnailUrl} from '@/src/components/ui/CardTableCells';
import {formatMoneyOrDash, type OrgCurrencyContext} from '@/src/lib/currency';
import {
  formatConditionLabel,
  formatPlatformLabel,
  formatRepricingStrategyLabel,
  formatRoundingModeLabel,
} from '@/src/lib/merchantLabels';
import {CARD_PHOTOS_BUCKET, getSupabaseClient} from '@/src/lib/supabaseClient';
import {
  resolveListingImageUrl,
  type ListingImageOrgSettings,
} from '@/src/lib/images/listingImageResolver';
import {optimizeListingTitle} from '@/src/lib/marketplaces/titleOptimizer';
import {inventoryItemToTemplateInput} from '@/src/lib/templates/renderer';
import {
  buildWizardBatchPayload,
  computePlatformCardPrices,
  DEFAULT_WIZARD_CARD_FILTERS,
  filterAndSortWizardCards,
  getActiveRulesForPlatform,
  getItemMarketInCurrency,
  summarizePricingRule,
  type DateWindowPreset,
  type ListingWizardCardFilters,
  type ListingWizardSortBy,
  type PlatformPriceMode,
  type WizardCardPriceRow,
} from '@/src/lib/listings/listingWizard';
import type {
  InventoryItem,
  ListingBatch,
  ListingTemplate,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplacePlatform,
  MarketplaceSyncQueueItem,
  PlatformFeeConfig,
  RepricingRoundingMode,
  RepricingRule,
  RepricingStrategy,
  ScanItem,
  StorageLocation,
  SupportedCurrency,
} from '@/src/types/domain';

export interface WizardPublishPayload {
  batch: ListingBatch;
  listings: MarketplaceListing[];
  jobs: MarketplaceSyncQueueItem[];
  publishedCount: number;
  draftCount: number;
}

interface CreateListingWizardProps {
  orgId: string;
  inventoryItems: InventoryItem[];
  inventoryTotalCount?: number;
  hasMoreInventory?: boolean;
  isLoadingMoreInventory?: boolean;
  onLoadMoreInventory?: () => Promise<void>;
  existingListings: MarketplaceListing[];
  scanItems?: ScanItem[];
  storageLocations: StorageLocation[];
  connections: MarketplaceConnectionSafe[];
  templates: ListingTemplate[];
  repricingRules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx: OrgCurrencyContext;
  orgSettings?: ListingImageOrgSettings | null;
  initialSelectedItemIds?: string[];
  onBackToListings: () => void;
  onOpenPriceRules: () => void;
  onSaveRepricingRule?: (rule: RepricingRule) => Promise<void>;
  onPublish: (payload: WizardPublishPayload) => Promise<void>;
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

function currencySymbol(curr: SupportedCurrency): string {
  if (curr === 'CAD') return 'CA$';
  if (curr === 'EUR') return '€';
  return '$';
}

type WizardStep = 1 | 2 | 3;

export function CreateListingWizard({
  orgId,
  inventoryItems,
  inventoryTotalCount,
  hasMoreInventory = false,
  isLoadingMoreInventory = false,
  onLoadMoreInventory,
  existingListings,
  scanItems = [],
  storageLocations,
  connections,
  templates,
  repricingRules,
  feeConfigs,
  currencyCtx,
  orgSettings,
  initialSelectedItemIds = [],
  onBackToListings,
  onOpenPriceRules,
  onSaveRepricingRule,
  onPublish,
}: CreateListingWizardProps) {
  const currSymbol = currencySymbol(currencyCtx.baseCurrency);

  const connectedPlatforms = useMemo(
    () =>
      PLATFORMS.filter(
        (p) => connections.find((c) => c.platform === p)?.status === 'connected',
      ),
    [connections],
  );
  const disconnectedPlatforms = useMemo(
    () => PLATFORMS.filter((p) => !connectedPlatforms.includes(p)),
    [connectedPlatforms],
  );

  // Step navigation
  const [step, setStep] = useState<WizardStep>(1);

  // Step 1: Platforms
  const [selectedPlatforms, setSelectedPlatforms] = useState<MarketplacePlatform[]>(
    () => (connectedPlatforms.length > 0 ? connectedPlatforms : ['ebay']),
  );

  // Step 2: Cards
  const [filters, setFilters] = useState<ListingWizardCardFilters>(
    DEFAULT_WIZARD_CARD_FILTERS,
  );
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
    () => new Set(initialSelectedItemIds),
  );
  const lastClickedIndexRef = useRef<number | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const [footerHeight, setFooterHeight] = useState(0);
  const [failedThumbIds, setFailedThumbIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [signedThumbUrls, setSignedThumbUrls] = useState<Record<string, string>>({});
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [step2PageSize, setStep2PageSize] = useState<number>(20);
  const [step2Page, setStep2Page] = useState<number>(1);
  const [step3PageSize, setStep3PageSize] = useState<number>(20);
  const [step3Page, setStep3Page] = useState<number>(1);
  const [step3SelectedIds, setStep3SelectedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const step3LastClickedRef = useRef<number | null>(null);

  // Step 3: Pricing
  const [activePlatformTab, setActivePlatformTab] = useState<MarketplacePlatform>(
    () => selectedPlatforms[0] ?? 'ebay',
  );
  const [modeByPlatform, setModeByPlatform] = useState<
    Partial<Record<MarketplacePlatform, PlatformPriceMode>>
  >({});
  const [selectedRuleIdByPlatform, setSelectedRuleIdByPlatform] = useState<
    Partial<Record<MarketplacePlatform, string>>
  >({});
  const [manualPricesByPlatform, setManualPricesByPlatform] = useState<
    Partial<Record<MarketplacePlatform, Record<string, number | null>>>
  >({});
  const [lockedIdsByPlatform, setLockedIdsByPlatform] = useState<
    Partial<Record<MarketplacePlatform, Set<string>>>
  >({});
  const [templateIdByPlatform, setTemplateIdByPlatform] = useState<
    Record<MarketplacePlatform, string>
  >(() => {
    const map = {} as Record<MarketplacePlatform, string>;
    for (const p of PLATFORMS) {
      const def =
        templates.find((t) => t.platform === p && t.is_default) ??
        templates.find((t) => t.platform === p);
      map[p] = def?.id ?? '';
    }
    return map;
  });
  const [bulkPriceInput, setBulkPriceInput] = useState('');
  const [titleOverridesByPlatform, setTitleOverridesByPlatform] = useState<
    Partial<Record<MarketplacePlatform, Record<string, string>>>
  >({});
  const [imageSourceOverridesByItem, setImageSourceOverridesByItem] = useState<
    Record<string, 'auto' | 'scan' | 'catalog'>
  >({});
  const [filterNeedsPriceOnly, setFilterNeedsPriceOnly] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [ruleModalState, setRuleModalState] = useState<
    | {mode: 'view'; rule: RepricingRule}
    | {mode: 'create'}
    | null
  >(null);
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleStrategy, setNewRuleStrategy] =
    useState<RepricingStrategy>('pct_above');
  const [newRuleAdjustment, setNewRuleAdjustment] = useState('15');
  const [newRuleFloor, setNewRuleFloor] = useState('0.25');
  const [newRuleCeiling, setNewRuleCeiling] = useState('');
  const [newRuleMinMargin, setNewRuleMinMargin] = useState('15');
  const [newRuleRounding, setNewRuleRounding] =
    useState<RepricingRoundingMode>('charm');
  const [newRuleCategory, setNewRuleCategory] = useState('all');
  const [newRuleCondition, setNewRuleCondition] = useState('all');
  const [newRuleSetFilter, setNewRuleSetFilter] = useState('');
  const [newRuleAutoApply, setNewRuleAutoApply] = useState(false);
  const [isSavingRule, setIsSavingRule] = useState(false);
  const [ruleSaveError, setRuleSaveError] = useState<string | null>(null);
  const ruleModalRef = useRef<HTMLDivElement>(null);
  const isSavingRuleRef = useRef(isSavingRule);
  isSavingRuleRef.current = isSavingRule;

  useEffect(() => {
    if (!ruleModalState || typeof document === 'undefined') return;
    const dialog = ruleModalRef.current;
    const trigger =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const getFocusable = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const focusTimer = window.setTimeout(() => {
      const target = getFocusable()[0] ?? dialog;
      target?.focus({preventScroll: true});
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isSavingRuleRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        setRuleModalState(null);
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusables = getFocusable();
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus({preventScroll: true});
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({preventScroll: true});
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({preventScroll: true});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (trigger?.isConnected) trigger.focus({preventScroll: true});
    };
  }, [ruleModalState]);

  const openCreateRuleModal = () => {
    setNewRuleName(`${PLATFORM_NAMES[currentTabPlatform]} Custom Rule`);
    setNewRuleStrategy('pct_above');
    setNewRuleAdjustment('15');
    setNewRuleFloor('0.25');
    setNewRuleCeiling('');
    setNewRuleMinMargin('15');
    setNewRuleRounding('charm');
    setNewRuleCategory('all');
    setNewRuleCondition('all');
    setNewRuleSetFilter('');
    setNewRuleAutoApply(false);
    setRuleSaveError(null);
    setRuleModalState({mode: 'create'});
  };

  const handleSaveNewRule = async () => {
    if (!onSaveRepricingRule) return;
    const trimmedName = newRuleName.trim();
    if (!trimmedName) {
      setRuleSaveError('Please enter a rule name.');
      return;
    }
    setIsSavingRule(true);
    setRuleSaveError(null);
    try {
      const now = new Date().toISOString();
      const adj = Number(newRuleAdjustment);
      const floor = Number(newRuleFloor);
      const ceiling = newRuleCeiling.trim() ? Number(newRuleCeiling) : null;
      const minMargin = Number(newRuleMinMargin);
      const newRule: RepricingRule = {
        id: crypto.randomUUID(),
        org_id: orgId,
        name: trimmedName,
        platform: currentTabPlatform,
        platforms: [currentTabPlatform],
        category: newRuleCategory,
        set_filter: newRuleSetFilter.trim() || null,
        condition_filter: newRuleCondition,
        language_filter: 'ALL',
        min_market_price: null,
        max_market_price: null,
        strategy: newRuleStrategy,
        adjustment_value: Number.isFinite(adj) ? adj : 0,
        min_margin_percent: Number.isFinite(minMargin) ? minMargin : 15,
        floor_price: Number.isFinite(floor) && floor >= 0 ? floor : 0.25,
        ceiling_price:
          ceiling !== null && Number.isFinite(ceiling) && ceiling > 0
            ? ceiling
            : null,
        rounding_mode: newRuleRounding,
        priority: 10,
        auto_apply: newRuleAutoApply,
        is_active: true,
        created_at: now,
        updated_at: now,
      };
      await onSaveRepricingRule(newRule);
      setSelectedRuleIdByPlatform((prev) => ({
        ...prev,
        [currentTabPlatform]: newRule.id,
      }));
      setPlatformMode(currentTabPlatform, 'rule');
      setRuleModalState(null);
    } catch (err) {
      setRuleSaveError(
        err instanceof Error ? err.message : 'Failed to save pricing rule.',
      );
    } finally {
      setIsSavingRule(false);
    }
  };

  const locationMap = useMemo(() => {
    const map = new Map<string, StorageLocation>();
    for (const loc of storageLocations) map.set(loc.id, loc);
    return map;
  }, [storageLocations]);

  const existingPlatformsByItemId = useMemo(() => {
    const map = new Map<string, MarketplacePlatform[]>();
    for (const l of existingListings) {
      if (!l.inventory_item_id || l.status === 'ended') continue;
      const list = map.get(l.inventory_item_id) ?? [];
      if (!list.includes(l.platform)) list.push(l.platform);
      map.set(l.inventory_item_id, list);
    }
    return map;
  }, [existingListings]);

  const filterOptions = useMemo(() => {
    const games = new Set<string>();
    const sets = new Set<string>();
    const conditions = new Set<string>();
    const finishes = new Set<string>();
    for (const item of inventoryItems) {
      if (item.deleted_at || item.quantity <= 0) continue;
      if (item.category) games.add(item.category);
      if (item.set_name) sets.add(item.set_name);
      if (item.condition) conditions.add(item.condition);
      if (item.finish) finishes.add(item.finish);
    }
    return {
      games: Array.from(games).sort(),
      sets: Array.from(sets).sort(),
      conditions: Array.from(conditions).sort(),
      finishes: Array.from(finishes).sort(),
    };
  }, [inventoryItems]);

  const filteredCards = useMemo(() => {
    const base = filterAndSortWizardCards(
      inventoryItems,
      existingListings,
      filters,
      currencyCtx,
    );
    return showSelectedOnly
      ? base.filter((item) => selectedItemIds.has(item.id))
      : base;
  }, [
    inventoryItems,
    existingListings,
    filters,
    currencyCtx,
    showSelectedOnly,
    selectedItemIds,
  ]);

  const selectedItems = useMemo(
    () => inventoryItems.filter((item) => selectedItemIds.has(item.id)),
    [inventoryItems, selectedItemIds],
  );

  const currentTabPlatform = selectedPlatforms.includes(activePlatformTab)
    ? activePlatformTab
    : (selectedPlatforms[0] ?? 'ebay');

  const rulesByPlatform = useMemo(() => {
    const map = {} as Record<MarketplacePlatform, RepricingRule[]>;
    for (const p of PLATFORMS) {
      map[p] = getActiveRulesForPlatform(p, repricingRules);
    }
    return map;
  }, [repricingRules]);

  const getEffectiveMode = (platform: MarketplacePlatform): PlatformPriceMode => {
    const explicit = modeByPlatform[platform];
    if (explicit) return explicit;
    return rulesByPlatform[platform].length > 0 ? 'rule' : 'manual';
  };

  const getSelectedRuleForPlatform = (
    platform: MarketplacePlatform,
  ): RepricingRule | null => {
    const list = rulesByPlatform[platform] ?? [];
    if (list.length === 0) return null;
    const chosenId = selectedRuleIdByPlatform[platform];
    return list.find((r) => r.id === chosenId) ?? list[0];
  };

  const rowsByPlatform = useMemo(() => {
    const result = {} as Record<MarketplacePlatform, WizardCardPriceRow[]>;
    for (const p of selectedPlatforms) {
      const chosenRule = getSelectedRuleForPlatform(p);
      result[p] = computePlatformCardPrices({
        items: selectedItems,
        platform: p,
        mode: getEffectiveMode(p),
        rules: chosenRule ? [chosenRule] : [],
        feeConfigs,
        currencyCtx,
        manualPrices: manualPricesByPlatform[p] ?? {},
        lockedItemIds: lockedIdsByPlatform[p] ?? new Set<string>(),
      });
    }
    return result;
  }, [
    selectedPlatforms,
    selectedItems,
    modeByPlatform,
    selectedRuleIdByPlatform,
    rulesByPlatform,
    repricingRules,
    feeConfigs,
    currencyCtx,
    manualPricesByPlatform,
    lockedIdsByPlatform,
  ]);

  const totalNeedsPriceCount = useMemo(() => {
    let count = 0;
    for (const p of selectedPlatforms) {
      for (const row of rowsByPlatform[p] ?? []) {
        if (row.needsPrice) count += 1;
      }
    }
    return count;
  }, [selectedPlatforms, rowsByPlatform]);

  const totalReadyCount = useMemo(() => {
    let count = 0;
    for (const p of selectedPlatforms) {
      for (const row of rowsByPlatform[p] ?? []) {
        if (!row.needsPrice) count += 1;
      }
    }
    return count;
  }, [selectedPlatforms, rowsByPlatform]);

  const platformsWithRules = useMemo(
    () => selectedPlatforms.filter((p) => rulesByPlatform[p].length > 0),
    [selectedPlatforms, rulesByPlatform],
  );

  // Handlers
  const togglePlatform = (platform: MarketplacePlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform)
        ? prev.filter((p) => p !== platform)
        : [...prev, platform],
    );
  };

  const toggleCardSelection = (
    itemId: string,
    index: number,
    shiftKey: boolean,
  ) => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (
        shiftKey &&
        lastClickedIndexRef.current !== null &&
        lastClickedIndexRef.current >= 0 &&
        lastClickedIndexRef.current < filteredCards.length
      ) {
        const start = Math.min(lastClickedIndexRef.current, index);
        const end = Math.max(lastClickedIndexRef.current, index);
        const shouldSelect = !next.has(itemId);
        for (let i = start; i <= end; i += 1) {
          if (shouldSelect) next.add(filteredCards[i].id);
          else next.delete(filteredCards[i].id);
        }
      } else {
        if (next.has(itemId)) next.delete(itemId);
        else next.add(itemId);
      }
      lastClickedIndexRef.current = index;
      return next;
    });
  };

  const handleSelectAllMatching = () => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredCards) next.add(item.id);
      return next;
    });
  };

  const handleClearSelectedCards = () => {
    setSelectedItemIds(new Set());
    lastClickedIndexRef.current = null;
  };

  const setPlatformMode = (
    platform: MarketplacePlatform,
    mode: PlatformPriceMode,
  ) => {
    setModeByPlatform((prev) => ({...prev, [platform]: mode}));
    if (mode === 'rule') {
      // Clear manual locks when explicitly switching to Rule mode
      setLockedIdsByPlatform((prev) => ({...prev, [platform]: new Set()}));
    }
  };

  const handleApplyRulesToAll = () => {
    setModeByPlatform((prev) => {
      const next = {...prev};
      for (const p of platformsWithRules) {
        next[p] = 'rule';
      }
      return next;
    });
    setLockedIdsByPlatform((prev) => {
      const next = {...prev};
      for (const p of platformsWithRules) {
        next[p] = new Set();
      }
      return next;
    });
  };

  const handleInlinePriceChange = (
    platform: MarketplacePlatform,
    itemId: string,
    rawValue: string,
  ) => {
    const parsed = rawValue.trim() === '' ? null : Number(rawValue);
    setManualPricesByPlatform((prev) => ({
      ...prev,
      [platform]: {
        ...(prev[platform] ?? {}),
        [itemId]: parsed !== null && Number.isFinite(parsed) ? parsed : null,
      },
    }));
    // If platform is in rule mode, lock only this edited card as manual override
    if (getEffectiveMode(platform) === 'rule') {
      setLockedIdsByPlatform((prev) => {
        const nextSet = new Set(prev[platform] ?? []);
        nextSet.add(itemId);
        return {...prev, [platform]: nextSet};
      });
    }
  };

  const handleApplyBulkPriceToSelected = (platform: MarketplacePlatform) => {
    const parsed = Number(bulkPriceInput);
    if (!Number.isFinite(parsed) || parsed <= 0 || step3SelectedIds.size === 0) {
      return;
    }
    const rounded = Number(parsed.toFixed(2));
    setManualPricesByPlatform((prev) => {
      const nextMap: Record<string, number | null> = {...(prev[platform] ?? {})};
      for (const id of step3SelectedIds) {
        nextMap[id] = rounded;
      }
      return {...prev, [platform]: nextMap};
    });
    if (getEffectiveMode(platform) === 'rule') {
      setLockedIdsByPlatform((prev) => {
        const nextSet = new Set(prev[platform] ?? []);
        for (const id of step3SelectedIds) nextSet.add(id);
        return {...prev, [platform]: nextSet};
      });
    }
  };

  const handleApplyBulkPriceToPlatform = (platform: MarketplacePlatform) => {
    const parsed = Number(bulkPriceInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setModeByPlatform((prev) => ({...prev, [platform]: 'manual'}));
    setLockedIdsByPlatform((prev) => ({...prev, [platform]: new Set()}));
    setManualPricesByPlatform((prev) => {
      const nextMap: Record<string, number | null> = {...(prev[platform] ?? {})};
      for (const item of selectedItems) {
        nextMap[item.id] = Number(parsed.toFixed(2));
      }
      return {...prev, [platform]: nextMap};
    });
  };

  const handlePublish = async (saveUnpricedAsDraft: boolean) => {
    setPublishError(null);
    setIsPublishing(true);
    try {
      const payload = buildWizardBatchPayload({
        orgId,
        selectedPlatforms,
        rowsByPlatform,
        templateIdByPlatform,
        connections,
        templates,
        feeConfigs,
        currencyCtx,
        orgSettings,
        titleOverridesByPlatform,
        imageSourceOverridesByItem,
        saveUnpricedAsDraft,
      });
      await onPublish(payload);
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : 'Failed to create listings.',
      );
      setIsPublishing(false);
    }
  };

  const activeTabRows = rowsByPlatform[currentTabPlatform] ?? [];
  const displayedTabRows = filterNeedsPriceOnly
    ? activeTabRows.filter((r) => r.needsPrice)
    : activeTabRows;
  const activeTabMode = getEffectiveMode(currentTabPlatform);
  const activeTabRules = rulesByPlatform[currentTabPlatform] ?? [];
  const activeTabSelectedRule = getSelectedRuleForPlatform(currentTabPlatform);
  const activeTabTemplates = templates.filter(
    (t) => t.platform === currentTabPlatform,
  );

  // Step 2 & Step 3 pagination slices
  const step2TotalPages = Math.max(1, Math.ceil(filteredCards.length / step2PageSize));
  const safeStep2Page = Math.min(step2Page, step2TotalPages);
  const pagedStep2Cards = useMemo(() => {
    const start = (safeStep2Page - 1) * step2PageSize;
    return filteredCards.slice(start, start + step2PageSize);
  }, [filteredCards, safeStep2Page, step2PageSize]);

  const step3TotalPages = Math.max(1, Math.ceil(displayedTabRows.length / step3PageSize));
  const safeStep3Page = Math.min(step3Page, step3TotalPages);
  const pagedStep3Rows = useMemo(() => {
    const start = (safeStep3Page - 1) * step3PageSize;
    return displayedTabRows.slice(start, start + step3PageSize);
  }, [displayedTabRows, safeStep3Page, step3PageSize]);

  const scanImageByInventoryId = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of scanItems) {
      if (
        s.inventory_item_id &&
        s.image_url?.trim() &&
        !/^data:/i.test(s.image_url.trim())
      ) {
        map.set(s.inventory_item_id, s.image_url.trim());
      }
    }
    return map;
  }, [scanItems]);

  const getEffectiveImageSource = (item: InventoryItem): 'auto' | 'scan' | 'catalog' =>
    imageSourceOverridesByItem[item.id] ??
    (item.listing_image_source === 'scan' || item.listing_image_source === 'catalog'
      ? item.listing_image_source
      : 'auto');

  const hasBothItemImages = (item: InventoryItem) =>
    Boolean(
      (item.scan_image_url || scanImageByInventoryId.get(item.id)) &&
        item.catalog_image_url,
    );

  const cycleItemImageSource = (item: InventoryItem) => {
    const cur = getEffectiveImageSource(item);
    const next = cur === 'auto' ? 'scan' : cur === 'scan' ? 'catalog' : 'auto';
    setImageSourceOverridesByItem((prev) => ({...prev, [item.id]: next}));
  };

  const extractCardPhotosStoragePath = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed || /^data:/i.test(trimmed)) return null;
    const match = trimmed.match(
      /\/storage\/v1\/object\/(?:sign|public|authenticated)\/card-photos\/([^?#]+)/i,
    );
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    return null;
  };

  // Batch-resolve private card-photos Storage paths (including expired signed URLs)
  useEffect(() => {
    const visibleItems =
      step === 2
        ? pagedStep2Cards
        : step === 3
          ? pagedStep3Rows.map((r) => r.item)
          : [];
    const pathsToSign: Array<{id: string; path: string}> = [];
    for (const item of visibleItems) {
      if (signedThumbUrls[item.id]) continue;
      const raw =
        item.image_url?.trim() || scanImageByInventoryId.get(item.id) || '';
      if (!raw) continue;
      const storagePath = extractCardPhotosStoragePath(raw);
      if (storagePath) {
        pathsToSign.push({id: item.id, path: storagePath});
      }
    }
    if (pathsToSign.length === 0) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    let cancelled = false;
    void supabase.storage
      .from(CARD_PHOTOS_BUCKET)
      .createSignedUrls(
        pathsToSign.map((p) => p.path),
        3600,
      )
      .then(({data}) => {
        if (cancelled || !data) return;
        const updates: Record<string, string> = {};
        data.forEach((entry, idx) => {
          const itemId = pathsToSign[idx]?.id;
          if (itemId && entry.signedUrl) {
            updates[itemId] = entry.signedUrl;
          }
        });
        if (Object.keys(updates).length > 0) {
          setSignedThumbUrls((prev) => ({...prev, ...updates}));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [step, pagedStep2Cards, pagedStep3Rows, signedThumbUrls, scanImageByInventoryId]);

  const getCardThumbUrl = (item: InventoryItem): string | null => {
    if (failedThumbIds.has(item.id)) return null;
    if (signedThumbUrls[item.id]) return signedThumbUrls[item.id];
    const scanFallback = scanImageByInventoryId.get(item.id);
    if (
      scanFallback &&
      /^https?:\/\//i.test(scanFallback) &&
      !extractCardPhotosStoragePath(scanFallback)
    ) {
      return scanFallback;
    }
    const resolved = resolveInventoryThumbnailUrl(item);
    if (!resolved || /^data:/i.test(resolved)) return null;
    if (extractCardPhotosStoragePath(resolved)) return null;
    if (!/^https?:\/\//i.test(resolved)) return null;
    return resolved;
  };

  const allStep2PageSelected =
    pagedStep2Cards.length > 0 &&
    pagedStep2Cards.every((item) => selectedItemIds.has(item.id));

  const toggleAllStep2Page = () => {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (allStep2PageSelected) {
        for (const item of pagedStep2Cards) next.delete(item.id);
      } else {
        for (const item of pagedStep2Cards) next.add(item.id);
      }
      return next;
    });
  };

  const allStep3PageSelected =
    pagedStep3Rows.length > 0 &&
    pagedStep3Rows.every((r) => step3SelectedIds.has(r.item.id));

  const toggleAllStep3Page = () => {
    setStep3SelectedIds((prev) => {
      const next = new Set(prev);
      if (allStep3PageSelected) {
        for (const r of pagedStep3Rows) next.delete(r.item.id);
      } else {
        for (const r of pagedStep3Rows) next.add(r.item.id);
      }
      return next;
    });
  };

  const toggleStep3RowSelection = (
    itemId: string,
    index: number,
    shiftKey: boolean,
  ) => {
    setStep3SelectedIds((prev) => {
      const next = new Set(prev);
      if (
        shiftKey &&
        step3LastClickedRef.current !== null &&
        step3LastClickedRef.current >= 0 &&
        step3LastClickedRef.current < pagedStep3Rows.length
      ) {
        const start = Math.min(step3LastClickedRef.current, index);
        const end = Math.max(step3LastClickedRef.current, index);
        const shouldSelect = !next.has(itemId);
        for (let i = start; i <= end; i += 1) {
          if (shouldSelect) next.add(pagedStep3Rows[i].item.id);
          else next.delete(pagedStep3Rows[i].item.id);
        }
      } else {
        if (next.has(itemId)) next.delete(itemId);
        else next.add(itemId);
      }
      step3LastClickedRef.current = index;
      return next;
    });
  };

  const totalInventoryDisplay = inventoryTotalCount ?? inventoryItems.length;
  const effectiveFooterHeight = footerHeight || 88;
  const wizardRootStyle = {
    '--wizard-footer-h': `${effectiveFooterHeight}px`,
  } as CSSProperties;

  useEffect(() => {
    const el = footerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      if (next > 0) setFooterHeight(next);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  return (
    <div
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-[calc(var(--wizard-footer-h)+var(--mobile-nav-h)+1rem)] md:pb-[calc(var(--wizard-footer-h)+1.5rem)]"
      style={wizardRootStyle}
    >
      {/* Top Header + Stepper */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToListings}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Listings
            </button>
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                Create Listings
              </h1>
              <p className="text-xs text-slate-500">
                Choose platforms, pick cards from inventory, and set prices.
              </p>
            </div>
          </div>

          {/* 3-Step Progress Stepper */}
          <nav
            aria-label="Listing wizard steps"
            className="flex items-center gap-2 text-xs font-medium sm:text-sm"
          >
            {(
              [
                {id: 1 as WizardStep, label: '1. Platforms'},
                {id: 2 as WizardStep, label: '2. Cards'},
                {id: 3 as WizardStep, label: '3. Pricing'},
              ] as const
            ).map((item, idx) => {
              const isCurrent = step === item.id;
              const isCompleted = step > item.id;
              const canJump =
                item.id < step ||
                (item.id === 2 && selectedPlatforms.length > 0) ||
                (item.id === 3 &&
                  selectedPlatforms.length > 0 &&
                  selectedItemIds.size > 0);
              return (
                <div key={item.id} className="flex items-center gap-2">
                  {idx > 0 && (
                    <span className="text-slate-300" aria-hidden="true">
                      →
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!canJump}
                    onClick={() => canJump && setStep(item.id)}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 py-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                      isCurrent
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : isCompleted
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : canJump
                            ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            : 'cursor-not-allowed bg-slate-50 text-slate-400'
                    }`}
                  >
                    {isCompleted && <Check className="h-3.5 w-3.5" />}
                    <span>{item.label}</span>
                  </button>
                </div>
              );
            })}
          </nav>
        </div>
      </div>

      {/* STEP 1: SELECT PLATFORMS */}
      {step === 1 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Step 1: Select Platforms
              </h2>
              <p className="text-xs text-slate-500">
                Connected channels publish directly to your marketplace sync
                queue. Disconnected channels save as drafts.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedPlatforms(
                    connectedPlatforms.length > 0
                      ? connectedPlatforms
                      : [...PLATFORMS],
                  )
                }
                className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
              >
                Select all connected
              </button>
              <button
                type="button"
                onClick={() => setSelectedPlatforms([])}
                className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
              >
                Clear
              </button>
            </div>
          </div>

          {connectedPlatforms.length > 0 && (
            <div className="mb-5">
              <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Connected Channels ({connectedPlatforms.length})
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {connectedPlatforms.map((platform) => {
                  const checked = selectedPlatforms.includes(platform);
                  return (
                    <label
                      key={platform}
                      className={`flex min-h-[68px] cursor-pointer items-center justify-between gap-3 rounded-xl border p-3.5 transition ${
                        checked
                          ? 'border-emerald-600 bg-emerald-50/40 ring-1 ring-emerald-600/20'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePlatform(platform)}
                          className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                        />
                        <img
                          src={`https://www.google.com/s2/favicons?domain=${PLATFORM_DOMAINS[platform]}&sz=32`}
                          alt=""
                          className="h-5 w-5 rounded"
                        />
                        <div>
                          <div className="text-sm font-medium text-slate-900">
                            {PLATFORM_NAMES[platform]}
                          </div>
                          <div className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            Connected
                          </div>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {disconnectedPlatforms.length > 0 && (
            <div>
              <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Disconnected / Draft-Only ({disconnectedPlatforms.length})
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {disconnectedPlatforms.map((platform) => {
                  const checked = selectedPlatforms.includes(platform);
                  return (
                    <label
                      key={platform}
                      className={`flex min-h-[68px] cursor-pointer items-center justify-between gap-3 rounded-xl border p-3.5 transition ${
                        checked
                          ? 'border-emerald-600 bg-emerald-50/40 ring-1 ring-emerald-600/20'
                          : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePlatform(platform)}
                          className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                        />
                        <img
                          src={`https://www.google.com/s2/favicons?domain=${PLATFORM_DOMAINS[platform]}&sz=32`}
                          alt=""
                          className="h-5 w-5 rounded opacity-80"
                        />
                        <div>
                          <div className="text-sm font-medium text-slate-800">
                            {PLATFORM_NAMES[platform]}
                          </div>
                          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                            Draft only
                          </div>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 2: SELECT CARDS */}
      {step === 2 && (
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Step 2: Select Cards
                </h2>
                <p className="text-xs text-slate-500">
                  Use <kbd className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-[11px]">Shift</kbd> + Click to select a range.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedItemIds.size > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] font-semibold text-slate-500">Photo:</span>
                    {(['scan', 'catalog', 'auto'] as const).map((source) => (
                      <button
                        key={source}
                        type="button"
                        onClick={() =>
                          setImageSourceOverridesByItem((prev) => {
                            const next = {...prev};
                            for (const id of selectedItemIds) next[id] = source;
                            return next;
                          })
                        }
                        className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50"
                      >
                        {source === 'scan'
                          ? 'My Photo'
                          : source === 'catalog'
                            ? 'Catalog'
                            : 'Auto ($20+)'}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleSelectAllMatching}
                  className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
                >
                  Select all matching ({filteredCards.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowSelectedOnly((v) => !v);
                    setStep2Page(1);
                  }}
                  disabled={selectedItemIds.size === 0 && !showSelectedOnly}
                  className={`min-h-[44px] rounded-lg border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px] ${
                    showSelectedOnly
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Selected only ({selectedItemIds.size})
                </button>
                {selectedItemIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      handleClearSelectedCards();
                      setShowSelectedOnly(false);
                    }}
                    className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
                  >
                    Clear ({selectedItemIds.size})
                  </button>
                )}
              </div>
            </div>

            {/* Row 1: Search, Sort & Date Windows */}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
              <div className="md:col-span-5">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Search card, set, # or internal SKU
                </label>
                <input
                  type="text"
                  value={filters.search}
                  onChange={(e) => {
                    setFilters((f) => ({...f, search: e.target.value}));
                    setStep2Page(1);
                  }}
                  placeholder="e.g. Charizard, DL-B014-003..."
                  className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
                />
              </div>

              <div className="md:col-span-4">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Sort by
                </label>
                <select
                  value={filters.sortBy}
                  onChange={(e) => {
                    setFilters((f) => ({
                      ...f,
                      sortBy: e.target.value as ListingWizardSortBy,
                    }));
                    setStep2Page(1);
                  }}
                  className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
                >
                  <option value="recent_added">
                    Recently added (newest first)
                  </option>
                  <option value="market_desc">Market value: High → Low</option>
                  <option value="market_asc">Market value: Low → High</option>
                  <option value="name_asc">Card name: A → Z</option>
                  <option value="qty_desc">Quantity: High → Low</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Added to inventory
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      {id: 'all', label: 'All'},
                      {id: 'today', label: 'Today'},
                      {id: '7d', label: '7d'},
                      {id: '30d', label: '30d'},
                    ] as Array<{id: DateWindowPreset; label: string}>
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => {
                        setFilters((f) => ({...f, dateWindow: chip.id}));
                        setStep2Page(1);
                      }}
                      className={`min-h-[38px] rounded-lg border px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                        filters.dateWindow === chip.id
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Row 2: Min/Max + Quick Value Chips + Unlisted Only + More Filters Toggle */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label={`Min (${currSymbol})`}
                    value={filters.minMarketValue}
                    onChange={(e) => {
                      setFilters((f) => ({...f, minMarketValue: e.target.value}));
                      setStep2Page(1);
                    }}
                    placeholder={`Min (${currSymbol})`}
                    className="min-h-[36px] w-24 rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                  <span className="text-xs text-slate-400">–</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label={`Max (${currSymbol})`}
                    value={filters.maxMarketValue}
                    onChange={(e) => {
                      setFilters((f) => ({...f, maxMarketValue: e.target.value}));
                      setStep2Page(1);
                    }}
                    placeholder={`Max (${currSymbol})`}
                    className="min-h-[36px] w-24 rounded-lg border border-slate-200 bg-white px-2.5 text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    {label: 'Under $1', min: '', max: '1'},
                    {label: '$1–$5', min: '1', max: '5'},
                    {label: '$5–$20', min: '5', max: '20'},
                    {label: '$20+', min: '20', max: ''},
                  ].map((preset) => {
                    const active =
                      filters.minMarketValue === preset.min &&
                      filters.maxMarketValue === preset.max;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setFilters((f) => ({
                            ...f,
                            minMarketValue: preset.min,
                            maxMarketValue: preset.max,
                          }));
                          setStep2Page(1);
                        }}
                        className={`min-h-[34px] rounded-lg border px-2 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                          active
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                  {(filters.minMarketValue !== '' ||
                    filters.maxMarketValue !== '') && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilters((f) => ({
                          ...f,
                          minMarketValue: '',
                          maxMarketValue: '',
                        }));
                        setStep2Page(1);
                      }}
                      className="min-h-[34px] rounded-lg px-2 text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex min-h-[34px] cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={filters.unlistedOnly}
                    onChange={(e) => {
                      setFilters((f) => ({...f, unlistedOnly: e.target.checked}));
                      setStep2Page(1);
                    }}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                  />
                  Unlisted only
                </label>
                <button
                  type="button"
                  onClick={() => setMoreFiltersOpen((v) => !v)}
                  className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {moreFiltersOpen ||
                  filters.game !== 'all' ||
                  filters.setName !== 'all' ||
                  filters.condition !== 'all' ||
                  filters.finish !== 'all' ||
                  filters.locationId !== 'all'
                    ? 'Hide filters'
                    : 'More filters'}
                </button>
              </div>
            </div>

            {/* Row 3: Collapsible Attribute Filters */}
            {(moreFiltersOpen ||
              filters.game !== 'all' ||
              filters.setName !== 'all' ||
              filters.condition !== 'all' ||
              filters.finish !== 'all' ||
              filters.locationId !== 'all') && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by game"
                  value={filters.game}
                  onChange={(e) => {
                    setFilters((f) => ({...f, game: e.target.value}));
                    setStep2Page(1);
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <option value="all">All Games</option>
                  {filterOptions.games.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by set"
                  value={filters.setName}
                  onChange={(e) => {
                    setFilters((f) => ({...f, setName: e.target.value}));
                    setStep2Page(1);
                  }}
                  className="min-h-[36px] max-w-[180px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <option value="all">All Sets</option>
                  {filterOptions.sets.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by condition"
                  value={filters.condition}
                  onChange={(e) => {
                    setFilters((f) => ({...f, condition: e.target.value}));
                    setStep2Page(1);
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <option value="all">All Conditions</option>
                  {filterOptions.conditions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by finish"
                  value={filters.finish}
                  onChange={(e) => {
                    setFilters((f) => ({...f, finish: e.target.value}));
                    setStep2Page(1);
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <option value="all">All Finishes</option>
                  {filterOptions.finishes.map((fn) => (
                    <option key={fn} value={fn}>
                      {fn}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by location"
                  value={filters.locationId}
                  onChange={(e) => {
                    setFilters((f) => ({...f, locationId: e.target.value}));
                    setStep2Page(1);
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <option value="all">All Locations</option>
                  {storageLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Inventory Selection Table */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="divide-y divide-slate-200 md:hidden">
              {pagedStep2Cards.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-slate-500">
                  No in-stock cards match your current filters.
                </div>
              ) : (
                pagedStep2Cards.map((item, idx) => {
                  const isSelected = selectedItemIds.has(item.id);
                  const loc = item.location_id
                    ? locationMap.get(item.location_id)
                    : undefined;
                  const market = getItemMarketInCurrency(item, currencyCtx);
                  const listedOn = existingPlatformsByItemId.get(item.id) ?? [];
                  const thumbUrl = getCardThumbUrl(item);
                  const slotText = [
                    loc?.name ?? (item.location_slot ? null : 'Unassigned'),
                    item.slot_position != null
                      ? `#${String(item.slot_position).padStart(3, '0')}`
                      : item.location_slot || null,
                    item.internal_sku || null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const pillClass =
                    'inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-slate-700';
                  return (
                    <div
                      key={item.id}
                      onClick={(e) =>
                        toggleCardSelection(item.id, idx, e.shiftKey)
                      }
                      className={`flex cursor-pointer items-start gap-3 p-3.5 transition ${
                        isSelected ? 'bg-emerald-50/50' : 'bg-white'
                      }`}
                    >
                      <label
                        className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-start justify-center pt-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.title}`}
                          checked={isSelected}
                          onChange={(e) =>
                            toggleCardSelection(
                              item.id,
                              idx,
                              (e.nativeEvent as MouseEvent).shiftKey ?? false,
                            )
                          }
                          className="mt-0.5 h-5 w-5 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                        />
                      </label>
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={item.title}
                          onError={() =>
                            setFailedThumbIds((prev) => {
                              const next = new Set(prev);
                              next.add(item.id);
                              return next;
                            })
                          }
                          className="h-[68px] w-12 shrink-0 rounded-lg border border-slate-200 object-cover"
                        />
                      ) : (
                        <div className="flex h-[68px] w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400">
                          <ImageOff className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 truncate text-sm font-semibold leading-snug text-slate-900">
                            {item.title}
                          </div>
                          <div className="shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900">
                            {market !== null
                              ? formatMoneyOrDash(market, currencyCtx.baseCurrency)
                              : '—'}
                          </div>
                        </div>
                        <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-slate-500">
                          <span className="truncate tabular-nums">
                            {item.set_name}
                            {item.card_number ? ` · #${item.card_number}` : ''}
                          </span>
                          {item.condition && (
                            <span className={pillClass}>{item.condition}</span>
                          )}
                          {item.finish && (
                            <span className={pillClass}>{item.finish}</span>
                          )}
                          {listedOn.map((p) => (
                            <span
                              key={p}
                              className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-emerald-800"
                            >
                              {PLATFORM_NAMES[p]}
                            </span>
                          ))}
                          {listedOn.length === 0 && (
                            <span className={pillClass}>Unlisted</span>
                          )}
                          {hasBothItemImages(item) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                cycleItemImageSource(item);
                              }}
                              className="min-h-[44px] rounded-full border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 sm:min-h-[32px]"
                              aria-label={`Photo source for ${item.title}`}
                            >
                              {getEffectiveImageSource(item) === 'scan'
                                ? 'My Photo'
                                : getEffectiveImageSource(item) === 'catalog'
                                  ? 'Catalog'
                                  : 'Auto'}
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono tabular-nums text-slate-600">
                            {slotText || 'Unassigned'}
                          </span>
                          <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-1.5 py-0.5 font-semibold tabular-nums text-slate-700">
                            ×{item.quantity}
                          </span>
                          <span className="ml-auto inline-flex min-h-[44px] items-center text-[11px] font-semibold text-emerald-700">
                            {isSelected ? 'Selected' : 'Select'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-500">
                    <th className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all cards on this page"
                        checked={allStep2PageSelected}
                        onChange={toggleAllStep2Page}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                      />
                    </th>
                    <th className="px-3 py-3">Card</th>
                    <th className="px-3 py-3">Location / Slot</th>
                    <th className="px-3 py-3 text-right">Qty</th>
                    <th className="px-3 py-3 text-right">Est. Market</th>
                    <th className="px-3 py-3">Listed On</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedStep2Cards.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-10 text-center text-sm text-slate-500"
                      >
                        No in-stock cards match your current filters.
                      </td>
                    </tr>
                  ) : (
                    pagedStep2Cards.map((item, idx) => {
                      const isSelected = selectedItemIds.has(item.id);
                      const loc = item.location_id
                        ? locationMap.get(item.location_id)
                        : undefined;
                      const market = getItemMarketInCurrency(item, currencyCtx);
                      const listedOn =
                        existingPlatformsByItemId.get(item.id) ?? [];
                      const thumbUrl = getCardThumbUrl(item);
                      return (
                        <tr
                          key={item.id}
                          onClick={(e) =>
                            toggleCardSelection(item.id, idx, e.shiftKey)
                          }
                          className={`cursor-pointer transition ${
                            isSelected
                              ? 'bg-emerald-50/50'
                              : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td
                            className="px-3 py-2.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Select ${item.title}`}
                              checked={isSelected}
                              onChange={(e) =>
                                toggleCardSelection(
                                  item.id,
                                  idx,
                                  (e.nativeEvent as MouseEvent).shiftKey ??
                                    false,
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-3">
                              {thumbUrl ? (
                                <img
                                  src={thumbUrl}
                                  alt={item.title}
                                  onError={() =>
                                    setFailedThumbIds((prev) => {
                                      const next = new Set(prev);
                                      next.add(item.id);
                                      return next;
                                    })
                                  }
                                  className="h-11 w-8 rounded border border-slate-200 object-cover"
                                />
                              ) : (
                                <div className="flex h-11 w-8 items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400">
                                  <ImageOff className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="truncate font-medium text-slate-900">
                                  {item.title}
                                </div>
                                <div className="truncate text-xs text-slate-500">
                                  {item.set_name}
                                  {item.card_number
                                    ? ` · #${item.card_number}`
                                    : ''}{' '}
                                  · {item.condition} · {item.finish}
                                </div>
                                {hasBothItemImages(item) && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      cycleItemImageSource(item);
                                    }}
                                    className="mt-0.5 min-h-[44px] rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-white sm:min-h-[32px]"
                                    aria-label={`Photo source for ${item.title}`}
                                  >
                                    {getEffectiveImageSource(item) === 'scan'
                                      ? 'My Photo'
                                      : getEffectiveImageSource(item) === 'catalog'
                                        ? 'Catalog'
                                        : 'Auto'}
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-xs text-slate-600">
                            {loc || item.location_slot || item.internal_sku ? (
                              <div className="inline-flex flex-wrap items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-700">
                                {[
                                  loc?.name ?? 'Unassigned',
                                  item.slot_position != null
                                    ? `#${String(item.slot_position).padStart(3, '0')}`
                                    : item.location_slot || null,
                                  item.internal_sku || null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-900">
                            {item.quantity}
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-900">
                            {market !== null
                              ? formatMoneyOrDash(
                                  market,
                                  currencyCtx.baseCurrency,
                                )
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            {listedOn.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {listedOn.map((p) => (
                                  <span
                                    key={p}
                                    className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                                  >
                                    {PLATFORM_NAMES[p]}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">
                                Unlisted
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-600">
              <span className="tabular-nums">
                Showing {pagedStep2Cards.length} of {filteredCards.length} matching (
                {inventoryItems.length} loaded of {totalInventoryDisplay} active)
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span>Rows</span>
                  <select
                    aria-label="Rows per page"
                    value={step2PageSize}
                    onChange={(e) => {
                      setStep2PageSize(Number(e.target.value));
                      setStep2Page(1);
                    }}
                    className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 text-xs tabular-nums text-slate-700"
                  >
                    {[10, 20, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                {step2TotalPages > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safeStep2Page <= 1}
                      onClick={() => setStep2Page((p) => Math.max(1, p - 1))}
                      className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <span className="px-2 tabular-nums">
                      {safeStep2Page} / {step2TotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeStep2Page >= step2TotalPages}
                      onClick={() =>
                        setStep2Page((p) => Math.min(step2TotalPages, p + 1))
                      }
                      className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                )}
                {hasMoreInventory && onLoadMoreInventory && (
                  <button
                    type="button"
                    disabled={isLoadingMoreInventory}
                    onClick={() => void onLoadMoreInventory()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {isLoadingMoreInventory && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    Load More Inventory
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: SET LISTING PRICES */}
      {step === 3 && (
        <div className="flex flex-col gap-4">
          {platformsWithRules.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
              <div className="flex items-center gap-2 text-sm text-emerald-900">
                <Sparkles className="h-4 w-4 text-emerald-600" />
                <span>
                  {platformsWithRules.length} selected platforms have active
                  pricing rules.
                </span>
              </div>
              <button
                type="button"
                onClick={handleApplyRulesToAll}
                className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px]"
              >
                Apply Rules to All Platforms
              </button>
            </div>
          )}

          {/* Platform Tabs */}
          {selectedPlatforms.length > 1 && (
            <div
              role="tablist"
              aria-label="Selected platforms"
              className="flex flex-wrap gap-2"
            >
              {selectedPlatforms.map((platform) => {
                const rows = rowsByPlatform[platform] ?? [];
                const ready = rows.filter((r) => !r.needsPrice).length;
                const isActive = platform === currentTabPlatform;
                const dotColor =
                  rows.length > 0 && ready === rows.length
                    ? 'bg-emerald-500'
                    : ready > 0
                      ? 'bg-amber-400'
                      : 'bg-slate-300';
                return (
                  <button
                    key={platform}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActivePlatformTab(platform)}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px] ${
                      isActive
                        ? 'border-emerald-500 bg-white text-slate-900 shadow-sm ring-1 ring-emerald-500/20'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white'
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${dotColor}`} />
                    <img
                      src={`https://www.google.com/s2/favicons?domain=${PLATFORM_DOMAINS[platform]}&sz=32`}
                      alt=""
                      className="h-4 w-4 rounded"
                    />
                    <span>{PLATFORM_NAMES[platform]}</span>
                    <span className="text-xs tabular-nums text-slate-500">
                      ({ready}/{rows.length} ready)
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Active Platform Pricing Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <img
                  src={`https://www.google.com/s2/favicons?domain=${PLATFORM_DOMAINS[currentTabPlatform]}&sz=32`}
                  alt=""
                  className="h-5 w-5 rounded"
                />
                <h2 className="text-base font-semibold text-slate-900">
                  {PLATFORM_NAMES[currentTabPlatform]} Pricing
                </h2>
              </div>

              {/* Compact Template Selector */}
              <div className="flex items-center gap-2">
                <label
                  htmlFor="wizard-platform-template"
                  className="text-xs font-medium text-slate-500"
                >
                  Template:
                </label>
                <select
                  id="wizard-platform-template"
                  value={templateIdByPlatform[currentTabPlatform] ?? ''}
                  onChange={(e) =>
                    setTemplateIdByPlatform((prev) => ({
                      ...prev,
                      [currentTabPlatform]: e.target.value,
                    }))
                  }
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  {activeTabTemplates.length === 0 ? (
                    <option value="">Default Template</option>
                  ) : (
                    activeTabTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                        {t.is_default ? ' (Default)' : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {/* Rule vs. Manual Prompt */}
            {activeTabRules.length > 0 ? (
              <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setPlatformMode(currentTabPlatform, 'rule')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPlatformMode(currentTabPlatform, 'rule');
                    }
                  }}
                  className={`flex cursor-pointer flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                    activeTabMode === 'rule'
                      ? 'border-emerald-500 bg-emerald-50/30 ring-1 ring-emerald-500/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-4 w-4 items-center justify-center rounded-full border ${
                          activeTabMode === 'rule'
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {activeTabMode === 'rule' && (
                          <Check className="h-2.5 w-2.5" />
                        )}
                      </span>
                      <Sparkles className="h-4 w-4 text-emerald-600" />
                      Apply Pricing Rule
                    </span>
                    {activeTabMode === 'rule' && (
                      <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white">
                        Active
                      </span>
                    )}
                  </div>
                  {activeTabRules.length > 1 ? (
                    <div
                      className="w-full"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <select
                        aria-label={`Select pricing rule for ${PLATFORM_NAMES[currentTabPlatform]}`}
                        value={activeTabSelectedRule?.id ?? ''}
                        onChange={(e) => {
                          setSelectedRuleIdByPlatform((prev) => ({
                            ...prev,
                            [currentTabPlatform]: e.target.value,
                          }));
                          setPlatformMode(currentTabPlatform, 'rule');
                        }}
                        className="min-h-[34px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        {activeTabRules.map((rule) => (
                          <option key={rule.id} value={rule.id}>
                            {summarizePricingRule(rule)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-600">
                      {summarizePricingRule(activeTabRules[0])}
                    </span>
                  )}
                  <div
                    className="mt-0.5 flex flex-wrap items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {activeTabSelectedRule && (
                      <button
                        type="button"
                        onClick={() =>
                          setRuleModalState({
                            mode: 'view',
                            rule: activeTabSelectedRule,
                          })
                        }
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <Eye className="h-3.5 w-3.5 text-slate-500" />
                        View Rule
                      </button>
                    )}
                    {onSaveRepricingRule && (
                      <button
                        type="button"
                        onClick={openCreateRuleModal}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Create New Rule
                      </button>
                    )}
                    {activeTabMode === 'rule' &&
                      (lockedIdsByPlatform[currentTabPlatform]?.size ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPlatformMode(currentTabPlatform, 'rule')
                          }
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                        >
                          Re-apply Rule to All ({selectedItems.length})
                        </button>
                      )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setPlatformMode(currentTabPlatform, 'manual')}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                    activeTabMode === 'manual'
                      ? 'border-emerald-500 bg-emerald-50/30 ring-1 ring-emerald-500/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-4 w-4 items-center justify-center rounded-full border ${
                          activeTabMode === 'manual'
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {activeTabMode === 'manual' && (
                          <Check className="h-2.5 w-2.5" />
                        )}
                      </span>
                      <Tag className="h-4 w-4 text-slate-600" />
                      Enter Prices Manually
                    </span>
                    {activeTabMode === 'manual' && (
                      <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white">
                        Active
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-slate-600">
                    Clear rule pricing and enter or bulk-apply prices per card.
                  </span>
                </button>
              </div>
            ) : (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                <span>
                  No pricing rule set for {PLATFORM_NAMES[currentTabPlatform]} —
                  using manual price entry.
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {onSaveRepricingRule && (
                    <button
                      type="button"
                      onClick={openCreateRuleModal}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-emerald-200 bg-white px-3 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create New Rule
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenPriceRules}
                    className="font-medium text-emerald-700 hover:underline"
                  >
                    Open Price Rules →
                  </button>
                </div>
              </div>
            )}

            {/* Bulk Price Controls + Needs Price Filter */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-lg border border-slate-200 bg-white px-2.5">
                  <span className="text-xs font-medium text-slate-500">
                    {currSymbol}
                  </span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={bulkPriceInput}
                    onChange={(e) => setBulkPriceInput(e.target.value)}
                    placeholder="Set price"
                    aria-label="Bulk listing price"
                    className="min-h-[38px] w-24 bg-transparent px-1.5 text-sm tabular-nums text-slate-900 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={step3SelectedIds.size === 0 || !bulkPriceInput.trim()}
                  onClick={() =>
                    handleApplyBulkPriceToSelected(currentTabPlatform)
                  }
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  Apply to selected ({step3SelectedIds.size})
                </button>
                <button
                  type="button"
                  disabled={!bulkPriceInput.trim()}
                  onClick={() =>
                    handleApplyBulkPriceToPlatform(currentTabPlatform)
                  }
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  Apply to all
                </button>
              </div>

              {totalNeedsPriceCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterNeedsPriceOnly((v) => !v)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                    filterNeedsPriceOnly
                      ? 'border-amber-500 bg-amber-50 text-amber-800'
                      : 'border-amber-200 bg-amber-50/60 text-amber-800 hover:bg-amber-50'
                  }`}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Needs price ({activeTabRows.filter((r) => r.needsPrice).length})
                </button>
              )}
            </div>

            {(() => {
              const previewRow =
                pagedStep3Rows.find((r) => step3SelectedIds.has(r.item.id)) ??
                pagedStep3Rows[0];
              if (!previewRow) return null;
              const maxTitleLength =
                activeTabTemplates.find(
                  (t) => t.id === templateIdByPlatform[currentTabPlatform],
                )?.max_title_length ?? 80;
              const override =
                titleOverridesByPlatform[currentTabPlatform]?.[previewRow.item.id];
              const optimized = optimizeListingTitle(
                inventoryItemToTemplateInput({
                  ...previewRow.item,
                  list_price: previewRow.price ?? previewRow.item.list_price,
                }),
                {maxLength: maxTitleLength},
              );
              const previewTitle = override ?? optimized.title;
              const titleTone =
                previewTitle.length > maxTitleLength
                  ? 'text-rose-600'
                  : previewTitle.length > 75
                    ? 'text-amber-600'
                    : 'text-slate-500';
              const overriddenCount = Object.keys(
                titleOverridesByPlatform[currentTabPlatform] ?? {},
              ).length;
              return (
                <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-800">
                          {PLATFORM_NAMES[currentTabPlatform]} title preview
                        </span>
                        <span className={`font-mono-tabular font-semibold ${titleTone}`}>
                          {previewTitle.length} / {maxTitleLength}
                        </span>
                        {overriddenCount > 0 && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                            {overriddenCount} optimized
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate font-medium text-slate-900" title={previewTitle}>
                        {previewTitle}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const targetIds =
                          step3SelectedIds.size > 0
                            ? Array.from(step3SelectedIds)
                            : [previewRow.item.id];
                        const next: Record<string, string> = {
                          ...(titleOverridesByPlatform[currentTabPlatform] ?? {}),
                        };
                        for (const id of targetIds) {
                          const row = activeTabRows.find((r) => r.item.id === id);
                          if (!row) continue;
                          next[id] = optimizeListingTitle(
                            inventoryItemToTemplateInput({
                              ...row.item,
                              list_price: row.price ?? row.item.list_price,
                            }),
                            {maxLength: maxTitleLength},
                          ).title;
                        }
                        setTitleOverridesByPlatform((prev) => ({
                          ...prev,
                          [currentTabPlatform]: next,
                        }));
                      }}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Optimize for {maxTitleLength} chars
                    </button>
                    <div className="flex w-full flex-wrap items-center gap-1">
                      <span className="text-[11px] font-semibold text-slate-500">
                        Set Photo Source:
                      </span>
                      {(['scan', 'catalog', 'auto'] as const).map((source) => (
                        <button
                          key={source}
                          type="button"
                          onClick={() => {
                            const targetIds =
                              step3SelectedIds.size > 0
                                ? Array.from(step3SelectedIds)
                                : [previewRow.item.id];
                            setImageSourceOverridesByItem((prev) => {
                              const next = {...prev};
                              for (const id of targetIds) next[id] = source;
                              return next;
                            });
                          }}
                          className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 sm:min-h-[34px]"
                        >
                          {source === 'scan'
                            ? 'Use My Photo'
                            : source === 'catalog'
                              ? 'Use Catalog Image'
                              : 'Auto ($20+ Rule)'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Mobile Pricing Cards */}
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white md:hidden">
              {pagedStep3Rows.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-slate-500">
                  No cards to price in this view.
                </div>
              ) : (
                pagedStep3Rows.map((row, idx) => {
                  const isRowSelected = step3SelectedIds.has(row.item.id);
                  const thumbUrl = getCardThumbUrl(row.item);
                  const ruleLabel =
                    row.isPriceLocked
                      ? 'Manual override'
                      : activeTabMode === 'rule' && activeTabSelectedRule
                        ? activeTabSelectedRule.name
                        : 'Manual pricing';
                  const pillClass =
                    'inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-slate-700';
                  return (
                    <div
                      key={row.item.id}
                      className={`space-y-1.5 p-3.5 transition ${
                        isRowSelected ? 'bg-emerald-50/40' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <label
                          className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-start justify-center pt-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.item.title} for bulk pricing`}
                            checked={isRowSelected}
                            onChange={(e) =>
                              toggleStep3RowSelection(
                                row.item.id,
                                idx,
                                (e.nativeEvent as MouseEvent).shiftKey ?? false,
                              )
                            }
                            className="mt-0.5 h-5 w-5 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                          />
                        </label>
                        {thumbUrl ? (
                          <img
                            src={thumbUrl}
                            alt={row.item.title}
                            onError={() =>
                              setFailedThumbIds((prev) => {
                                const next = new Set(prev);
                                next.add(row.item.id);
                                return next;
                              })
                            }
                            className="h-[68px] w-12 shrink-0 rounded-lg border border-slate-200 object-cover"
                          />
                        ) : (
                          <div className="flex h-[68px] w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400">
                            <ImageOff className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold leading-snug text-slate-900">
                            {row.item.title}
                          </div>
                          <div className="mt-1 flex items-center justify-end">
                            <div
                              className={`flex min-h-[44px] w-24 items-center rounded-lg border bg-white focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20 ${
                                row.needsPrice
                                  ? 'border-amber-300'
                                  : 'border-slate-200'
                              }`}
                            >
                              <span className="pl-2 text-xs font-medium text-slate-400">
                                {currSymbol}
                              </span>
                              <input
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.01"
                                aria-label={`Listing price for ${row.item.title} on ${PLATFORM_NAMES[currentTabPlatform]}`}
                                value={row.price !== null ? String(row.price) : ''}
                                onChange={(e) =>
                                  handleInlinePriceChange(
                                    currentTabPlatform,
                                    row.item.id,
                                    e.target.value,
                                  )
                                }
                                placeholder="0.00"
                                className="w-full bg-transparent pr-2 pl-1 text-right text-base font-medium tabular-nums text-slate-900 focus:outline-none sm:text-sm"
                              />
                            </div>
                          </div>
                          {row.needsPrice && (
                            <div className="mt-0.5 text-right text-[11px] font-medium text-amber-700">
                              Needs price
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-slate-500">
                        <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-emerald-800">
                          {PLATFORM_NAMES[currentTabPlatform]}
                        </span>
                        {row.item.condition && (
                          <span className={pillClass}>{row.item.condition}</span>
                        )}
                        {row.item.finish && (
                          <span className={pillClass}>{row.item.finish}</span>
                        )}
                        <span className="truncate text-[11px] text-slate-500">
                          {ruleLabel}
                        </span>
                        {row.isPriceLocked && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            <Lock className="h-3 w-3" />
                            Manual override
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                        <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-1.5 py-0.5 font-semibold tabular-nums text-slate-700">
                          ×{row.item.quantity}
                        </span>
                        <span className="font-medium tabular-nums text-emerald-700 whitespace-nowrap">
                          Est. Payout{' '}
                          {row.estNet !== null
                            ? formatMoneyOrDash(row.estNet, currencyCtx.baseCurrency)
                            : '—'}
                        </span>
                        <span className="tabular-nums text-slate-500 whitespace-nowrap">
                          Est. Fees{' '}
                          {row.estFees !== null
                            ? formatMoneyOrDash(row.estFees, currencyCtx.baseCurrency)
                            : '—'}
                        </span>
                        <span className="tabular-nums text-slate-500 whitespace-nowrap">
                          Market{' '}
                          {row.marketInCurrency !== null
                            ? formatMoneyOrDash(
                                row.marketInCurrency,
                                currencyCtx.baseCurrency,
                              )
                            : '—'}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Responsive Pricing Table */}
            <div className="hidden -mx-4 overflow-x-auto sm:-mx-5 md:block">
              <table className="w-full min-w-[900px] border-collapse text-left">
                <thead>
                  <tr className="border-y border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                    <th className="w-10 px-4 py-2.5">
                      <input
                        type="checkbox"
                        aria-label="Select all cards on this pricing page"
                        checked={allStep3PageSelected}
                        onChange={toggleAllStep3Page}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                      />
                    </th>
                    <th className="min-w-[240px] px-4 py-2.5">Card</th>
                    <th className="w-28 whitespace-nowrap px-4 py-2.5 text-right">
                      Market Value
                    </th>
                    <th className="w-32 whitespace-nowrap px-4 py-2.5 text-right">
                      Acquisition Cost
                    </th>
                    <th className="w-32 whitespace-nowrap px-4 py-2.5 text-right">
                      Listing Price ({currencyCtx.baseCurrency})
                    </th>
                    <th className="w-24 whitespace-nowrap px-4 py-2.5 text-right">
                      Est. Fees
                    </th>
                    <th className="w-24 whitespace-nowrap px-4 py-2.5 text-right">
                      Est. Net
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedStep3Rows.map((row, idx) => {
                    const isRowSelected = step3SelectedIds.has(row.item.id);
                    const thumbUrl = getCardThumbUrl(row.item);
                    const netColor =
                      row.estNet === null
                        ? 'text-slate-400'
                        : row.estNet > 0
                          ? 'text-emerald-700 font-semibold'
                          : row.estNet === 0
                            ? 'text-slate-500'
                            : 'text-rose-600 font-semibold';
                    return (
                      <tr
                        key={row.item.id}
                        className={`transition hover:bg-slate-50/60 ${
                          isRowSelected ? 'bg-emerald-50/40' : ''
                        }`}
                      >
                        <td className="w-10 px-4 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.item.title} for bulk pricing`}
                            checked={isRowSelected}
                            onChange={(e) =>
                              toggleStep3RowSelection(
                                row.item.id,
                                idx,
                                (e.nativeEvent as MouseEvent).shiftKey ?? false,
                              )
                            }
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                          />
                        </td>
                        <td className="min-w-[240px] px-4 py-3">
                          <div className="flex min-w-0 items-center gap-3">
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt={row.item.title}
                                onError={() =>
                                  setFailedThumbIds((prev) => {
                                    const next = new Set(prev);
                                    next.add(row.item.id);
                                    return next;
                                  })
                                }
                                className="h-10 w-7 shrink-0 rounded border border-slate-200 object-cover"
                              />
                            ) : (
                              <div className="flex h-10 w-7 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400">
                                <ImageOff className="h-3.5 w-3.5" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-sm font-medium text-slate-900">
                                  {row.item.title}
                                </span>
                                {row.isPriceLocked && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                    <Lock className="h-3 w-3" />
                                    Manual override
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-xs text-slate-500">
                                {row.item.set_name} · {row.item.condition} ·{' '}
                                {row.item.finish} · Qty {row.item.quantity}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="w-28 whitespace-nowrap px-4 py-3 text-right text-sm tabular-nums text-slate-600">
                          {row.marketInCurrency !== null
                            ? formatMoneyOrDash(
                                row.marketInCurrency,
                                currencyCtx.baseCurrency,
                              )
                            : '—'}
                        </td>

                        <td className="w-32 whitespace-nowrap px-4 py-3 text-right text-sm tabular-nums text-slate-600">
                          {row.acquisitionCost !== null
                            ? formatMoneyOrDash(
                                row.acquisitionCost,
                                currencyCtx.baseCurrency,
                              )
                            : '—'}
                        </td>

                        <td className="w-32 whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex flex-col items-end">
                            <div
                              className={`flex min-h-[44px] w-28 items-center rounded-lg border bg-white focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20 sm:min-h-[38px] ${
                                row.needsPrice
                                  ? 'border-amber-300'
                                  : 'border-slate-200'
                              }`}
                            >
                              <span className="pl-2.5 text-xs font-medium text-slate-400">
                                {currSymbol}
                              </span>
                              <input
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.01"
                                aria-label={`Listing price for ${row.item.title} on ${PLATFORM_NAMES[currentTabPlatform]}`}
                                value={row.price !== null ? String(row.price) : ''}
                                onChange={(e) =>
                                  handleInlinePriceChange(
                                    currentTabPlatform,
                                    row.item.id,
                                    e.target.value,
                                  )
                                }
                                placeholder="0.00"
                                className="w-full bg-transparent pr-2.5 pl-1 text-right text-sm font-medium tabular-nums text-slate-900 focus:outline-none"
                              />
                            </div>
                            {row.needsPrice && (
                              <span className="mt-0.5 text-[11px] font-medium text-amber-700">
                                Needs price
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="w-24 whitespace-nowrap px-4 py-3 text-right text-sm tabular-nums text-slate-500">
                          {row.estFees !== null
                            ? formatMoneyOrDash(
                                row.estFees,
                                currencyCtx.baseCurrency,
                              )
                            : '—'}
                        </td>

                        <td
                          className={`w-24 whitespace-nowrap px-4 py-3 text-right text-sm tabular-nums ${netColor}`}
                        >
                          {row.estNet !== null
                            ? formatMoneyOrDash(
                                row.estNet,
                                currencyCtx.baseCurrency,
                              )
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 text-xs text-slate-600">
              <span className="tabular-nums">
                Showing {pagedStep3Rows.length} of {displayedTabRows.length}{' '}
                cards
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span>Rows</span>
                  <select
                    aria-label="Pricing rows per page"
                    value={step3PageSize}
                    onChange={(e) => {
                      setStep3PageSize(Number(e.target.value));
                      setStep3Page(1);
                    }}
                    className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 text-xs tabular-nums text-slate-700"
                  >
                    {[10, 20, 50, 100].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                {step3TotalPages > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safeStep3Page <= 1}
                      onClick={() => setStep3Page((p) => Math.max(1, p - 1))}
                      className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <span className="px-2 tabular-nums">
                      {safeStep3Page} / {step3TotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeStep3Page >= step3TotalPages}
                      onClick={() =>
                        setStep3Page((p) => Math.min(step3TotalPages, p + 1))
                      }
                      className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            </div>

            {publishError && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                {publishError}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sticky Bottom Action Bar */}
      <div
        ref={footerRef}
        className="fixed inset-x-0 bottom-[var(--mobile-nav-h)] z-30 border-t border-slate-200 bg-white/95 px-3 py-2.5 shadow-[0_-1px_3px_rgba(0,0,0,0.04)] backdrop-blur-sm sm:px-6 sm:py-3 md:bottom-0"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-slate-600 sm:w-auto sm:gap-2 sm:text-sm">
            <span className="font-medium tabular-nums text-slate-900">
              {selectedPlatforms.length} platform
              {selectedPlatforms.length === 1 ? '' : 's'} selected
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium tabular-nums text-slate-900">
              {selectedItemIds.size} card
              {selectedItemIds.size === 1 ? '' : 's'} selected
            </span>
            {step === 3 && totalNeedsPriceCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium tabular-nums text-amber-700">
                  {totalNeedsPriceCount} need price
                </span>
              </>
            )}
          </div>

          <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:justify-start">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            )}

            {step === 1 && (
              <button
                type="button"
                disabled={selectedPlatforms.length === 0}
                onClick={() => {
                  setActivePlatformTab(selectedPlatforms[0] ?? 'ebay');
                  setStep(2);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
              >
                Continue to Cards
                <ArrowRight className="h-4 w-4" />
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                disabled={selectedItemIds.size === 0}
                onClick={() => {
                  setActivePlatformTab(selectedPlatforms[0] ?? 'ebay');
                  setStep(3);
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
              >
                Continue to Pricing
                <ArrowRight className="h-4 w-4" />
              </button>
            )}

            {step === 3 && (
              <>
                {totalReadyCount === 0 ? (
                  <button
                    type="button"
                    disabled={isPublishing || totalNeedsPriceCount === 0}
                    onClick={() => void handlePublish(true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-200 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
                  >
                    {isPublishing && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Save {totalNeedsPriceCount} as Drafts
                  </button>
                ) : totalNeedsPriceCount > 0 ? (
                  <button
                    type="button"
                    disabled={isPublishing}
                    onClick={() => void handlePublish(true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
                  >
                    {isPublishing && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Publish Ready ({totalReadyCount}) &amp; Save Unpriced as
                    Drafts ({totalNeedsPriceCount})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isPublishing || totalReadyCount === 0}
                    onClick={() => void handlePublish(false)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px]"
                  >
                    {isPublishing && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Publish Listings ({totalReadyCount})
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {/* View / Create Pricing Rule Pop-Up Modal */}
      {ruleModalState &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            aria-label={
              ruleModalState.mode === 'view'
                ? 'Pricing Rule Details'
                : 'Create New Pricing Rule'
            }
            onClick={(e) => {
              if (e.target === e.currentTarget && !isSavingRule) {
                setRuleModalState(null);
              }
            }}
          >
            <div
              ref={ruleModalRef}
              tabIndex={-1}
              className="flex max-h-[100dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl outline-none sm:max-h-[90dvh]"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {ruleModalState.mode === 'view'
                      ? ruleModalState.rule.name
                      : `Create New Rule · ${PLATFORM_NAMES[currentTabPlatform]}`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {ruleModalState.mode === 'view'
                      ? summarizePricingRule(ruleModalState.rule)
                      : 'Define pricing logic and guardrails without leaving this page.'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close pricing rule modal"
                  onClick={() => !isSavingRule && setRuleModalState(null)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:h-9 sm:w-9"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
                {ruleModalState.mode === 'view' ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[
                      {
                        label: 'Status',
                        value: ruleModalState.rule.is_active
                          ? 'Active'
                          : 'Paused',
                      },
                      {
                        label: 'Platforms',
                        value:
                          ruleModalState.rule.platforms?.length
                            ? ruleModalState.rule.platforms
                                .map((platform) => formatPlatformLabel(platform))
                                .join(', ')
                            : ruleModalState.rule.platform
                              ? formatPlatformLabel(ruleModalState.rule.platform)
                              : 'All channels',
                      },
                      {
                        label: 'Strategy',
                        value: formatRepricingStrategyLabel(ruleModalState.rule.strategy),
                      },
                      {
                        label: 'Adjustment Value',
                        value: String(ruleModalState.rule.adjustment_value),
                      },
                      {
                        label: 'Floor Price',
                        value: `${currSymbol}${Number(ruleModalState.rule.floor_price ?? 0).toFixed(2)}`,
                      },
                      {
                        label: 'Ceiling Price',
                        value:
                          ruleModalState.rule.ceiling_price != null
                            ? `${currSymbol}${Number(ruleModalState.rule.ceiling_price).toFixed(2)}`
                            : 'No ceiling',
                      },
                      {
                        label: 'Min Margin %',
                        value: `${ruleModalState.rule.min_margin_percent ?? 0}%`,
                      },
                      {
                        label: 'Rounding Mode',
                        value: formatRoundingModeLabel(ruleModalState.rule.rounding_mode ?? 'none'),
                      },
                      {
                        label: 'Category / Game',
                        value:
                          !ruleModalState.rule.category || ruleModalState.rule.category === 'all'
                            ? 'All games'
                            : ruleModalState.rule.category,
                      },
                      {
                        label: 'Condition Filter',
                        value: formatConditionLabel(ruleModalState.rule.condition_filter || 'all'),
                      },
                      {
                        label: 'Set Filter',
                        value: ruleModalState.rule.set_filter || 'All sets',
                      },
                      {
                        label: 'Language Filter',
                        value:
                          !ruleModalState.rule.language_filter ||
                          ruleModalState.rule.language_filter === 'ALL'
                            ? 'All languages'
                            : ruleModalState.rule.language_filter,
                      },
                      {
                        label: 'Market Price Range',
                        value:
                          ruleModalState.rule.min_market_price != null ||
                          ruleModalState.rule.max_market_price != null
                            ? `${ruleModalState.rule.min_market_price ?? 0} – ${ruleModalState.rule.max_market_price ?? '∞'}`
                            : 'Any market price',
                      },
                      {
                        label: 'Auto-Push',
                        value: ruleModalState.rule.auto_apply ? 'Enabled' : 'Manual approval',
                      },
                    ].map((field) => (
                      <div
                        key={field.label}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
                      >
                        <div className="text-[11px] font-medium text-slate-500 uppercase">
                          {field.label}
                        </div>
                        <div className="mt-0.5 text-sm font-medium tabular-nums text-slate-900">
                          {field.value}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Rule Name
                      </label>
                      <input
                        type="text"
                        value={newRuleName}
                        onChange={(e) => setNewRuleName(e.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Strategy
                      </label>
                      <select
                        value={newRuleStrategy}
                        onChange={(e) =>
                          setNewRuleStrategy(e.target.value as RepricingStrategy)
                        }
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <option value="pct_above">% Above Market</option>
                        <option value="pct_below">% Below Market</option>
                        <option value="flat_above">Flat $ Above Market</option>
                        <option value="flat_below">Flat $ Below Market</option>
                        <option value="match_market">Match Market</option>
                        <option value="margin_floor">Margin Floor</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Adjustment Value
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={newRuleAdjustment}
                        onChange={(e) => setNewRuleAdjustment(e.target.value)}
                        disabled={newRuleStrategy === 'match_market'}
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-900 disabled:bg-slate-50 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Floor Price ({currSymbol})
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={newRuleFloor}
                        onChange={(e) => setNewRuleFloor(e.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Ceiling Price ({currSymbol}, optional)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={newRuleCeiling}
                        onChange={(e) => setNewRuleCeiling(e.target.value)}
                        placeholder="No ceiling"
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Rounding Mode
                      </label>
                      <select
                        value={newRuleRounding}
                        onChange={(e) =>
                          setNewRuleRounding(
                            e.target.value as RepricingRoundingMode,
                          )
                        }
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <option value="charm">Charm (.99)</option>
                        <option value="quarter">Nearest $0.25</option>
                        <option value="nearest_dollar">Nearest $1.00</option>
                        <option value="exact">Exact (no rounding)</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Min Margin %
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={newRuleMinMargin}
                        onChange={(e) => setNewRuleMinMargin(e.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm tabular-nums text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Game / Category
                      </label>
                      <select
                        value={newRuleCategory}
                        onChange={(e) => setNewRuleCategory(e.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <option value="all">All Games</option>
                        {filterOptions.games.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Condition Filter
                      </label>
                      <select
                        value={newRuleCondition}
                        onChange={(e) => setNewRuleCondition(e.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <option value="all">All Conditions</option>
                        <option value="NM">NM</option>
                        <option value="LP">LP</option>
                        <option value="MP">MP</option>
                        <option value="HP">HP</option>
                        <option value="DMG">DMG</option>
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Set Filter (optional)
                      </label>
                      <input
                        type="text"
                        value={newRuleSetFilter}
                        onChange={(e) => setNewRuleSetFilter(e.target.value)}
                        placeholder="e.g. Surging Sparks"
                        className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      />
                    </div>

                    <label className="sm:col-span-2 inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={newRuleAutoApply}
                        onChange={(e) => setNewRuleAutoApply(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                      />
                      Auto-push future price rule updates without manual approval
                    </label>

                    {ruleSaveError && (
                      <div className="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                        {ruleSaveError}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
                {ruleModalState.mode === 'view' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setRuleModalState(null)}
                      className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Close
                    </button>
                    {onSaveRepricingRule && (
                      <button
                        type="button"
                        onClick={openCreateRuleModal}
                        className="min-h-[44px] rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Create New Rule
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={isSavingRule}
                      onClick={() => setRuleModalState(null)}
                      className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSavingRule}
                      onClick={() => void handleSaveNewRule()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {isSavingRule && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Save &amp; Apply Rule
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
