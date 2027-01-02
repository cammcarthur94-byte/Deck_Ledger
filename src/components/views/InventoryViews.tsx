import {
  AlertTriangle,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  GitMerge,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Lock,
  Minus,
  Plus,
  ScanLine,
  Share2,
  Tag,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {handleToastAwareTab} from '@/src/components/ui/toastFocus';
import {InventoryQuotaBanner} from '@/src/components/billing/InventoryQuotaBanner';
import {resolveWorkspaceBillingRecord} from '@/src/lib/billing/plans';
import {CARD_PHOTOS_BUCKET, getSupabaseClient} from '@/src/lib/supabaseClient';
import {
  CardImageLightboxModal,
  CardThumbnailCell,
  extractCardMetadata,
  FinishBadge,
  GamePill,
  MarketplaceChannelBadge,
  MarketPriceCell,
  RarityBadge,
  shortenGameName,
  resolveInventoryThumbnailUrl,
  type LightboxImageTarget,
} from '@/src/components/ui/CardTableCells';
import {CommitNumberInput} from '@/src/components/ui/CommitNumberInput';
import {CompactInventoryCard} from '@/src/components/ui/CompactInventoryCard';
import {CardThumbnail} from '@/src/components/ui/CardThumbnail';
import {Field, Input, Select} from '@/src/components/ui/FormControls';
import {Modal} from '@/src/components/ui/Modal';
import {
  BULK_FIELD_LABELS,
  BulkConfirmModal,
  BulkEditBar,
  formatBulkValuePreview,
  InlineBulkApplyFooter,
  type BulkEditApplyPayload,
} from '@/src/components/ui/BulkEditControls';
import {
  CARD_LANGUAGE_OPTIONS,
  getLanguageLabel,
  getLanguageShortBadge,
  normalizeLanguage,
} from '@/src/lib/scanning/language';
import {
  FINISH_LABELS,
  getAllowedFinishes,
  normalizeFinish,
  NORMALIZED_FINISH_OPTIONS,
} from '@/src/lib/scanning/foil-detection';
import {getCardSetIcon} from '@/src/lib/scanning/setIcons';
import {resolveReadableSetInfo} from '@/src/lib/scanning/printingDisplay';
import {
  findYugiohSetByCode,
  formatYugiohRarityEditionPill,
  isYugiohGame,
} from '@/src/lib/scanning/yugiohReferences';
import {findLorcanaSet} from '@/src/lib/scanning/lorcanaReferences';
import {
  findOnePieceSetByCode,
  formatOnePieceRarityPill,
  isOnePieceGame,
} from '@/src/lib/scanning/onepieceReferences';
import {
  findDbsSetByCode,
  formatDbsRarityPill,
  isDbsGame,
} from '@/src/lib/scanning/dbsReferences';
import {
  findDigimonSetByCode,
  formatDigimonRarityAltArtPill,
  isDigimonGame,
} from '@/src/lib/scanning/digimonReferences';
import {
  findFabSetByCode,
  formatFabTraitPill,
  isFabGame,
} from '@/src/lib/scanning/fabReferences';
import {
  findNarutoSetByCode,
  formatNarutoRarityFoilPill,
  isNarutoGame,
} from '@/src/lib/scanning/narutoReferences';
import {
  DataTable,
  type DataTableColumn,
  type DataTableFilterDef,
  type TableDensity,
} from '@/src/components/ui/DataTable';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
import {PageHeaderCard} from '@/src/components/ui/PageHeaderCard';
import {formatMerchantError} from '@/src/lib/errors/merchantError';
import {formatPlatformLabel} from '@/src/lib/merchantLabels';
import {
  evaluateRepricingRuleForItem,
  selectWinningRuleForListing,
} from '@/src/lib/repricing/engine';
import type {NavigationPresetFilter} from '@/src/components/views/AnalyticsView';
import {
  findPriceDriftListings,
  type PriceDriftListingItem,
} from '@/src/lib/pricing/calculateListingPrice';
import {getLotComponentsForItem} from '@/src/lib/workspaceDb';
import {
  buildDeduplicatedLocationsMap,
  getInventoryGroupKey,
  groupInventoryItems,
} from '@/src/lib/inventory/grouping';
import {
  formatInternalCopySku,
  formatInventorySlotLabel,
  isLowValueBulkItem,
  parseSlotPositionFromCode,
  resequenceItemsToBatch,
} from '@/src/lib/locations/chaosInventory';
import {LocationsView} from '@/src/components/views/LocationsView';
import {useRowFlash} from '@/src/hooks/useHotkeys';
import {
  DEFAULT_AGING_DAYS_THRESHOLD,
  DEFAULT_PRICE_VARIANCE_THRESHOLD,
  evaluatePriceGuard,
  getDaysInInventory,
  scanCatalogPriceOutliers,
} from '@/src/lib/catalog/intelligence';
import {
  formatMoney,
  getDisplayMarketPrice,
  getOrgCurrencyContext,
  resolveItemMarketPriceUsd,
} from '@/src/lib/currency';
import {
  exportManaPoolCsv,
  exportTcgplayerMassUpdateCsv,
  type MarketplaceCsvExportFormat,
  type ParsedCsvImportRow,
} from '@/src/lib/exports/marketplaceCsv';
import {downloadCsvFile} from '@/src/lib/marketplaces/csvExport';
import {exportTcgplayerStagedPricingCsv} from '@/src/lib/marketplaces/tcgplayerCsvSync';
import {
  findDuplicateGroups,
  findMissingCostItems,
  findMissingLocationItems,
} from '@/src/lib/inventory/cleanup';
import {
  getInventoryCardName,
  getInventoryCollectorNumber,
  stripTrailingSetCode,
} from '@/src/lib/inventory/normalize';
import {
  filterTrashedInventory,
  restoreInventoryItem,
} from '@/src/lib/inventory/trash';
import type {
  ChaosStream,
  InventoryItem,
  MarketplacePlatform,
  NavViewId,
  StorageLocation,
  TenantWorkspace,
} from '@/src/types/domain';

interface InventoryViewsProps {
  view: 'inventory' | 'locations' | 'inventory_cleanup';
  workspace: TenantWorkspace;
  categories: string[];
  initialStatusFilter?: string;
  initialCategoryFilter?: string;
  initialBatchItemIds?: string[];
  initialLocationIds?: string[];
  onBatchFilterConsumed?: () => void;
  initialOpenImportCsv?: boolean;
  onImportCsvPresetConsumed?: () => void;
  initialOpenNewLocation?: boolean;
  onNewLocationPresetConsumed?: () => void;
  onNavigate?: (view: NavViewId, preset?: NavigationPresetFilter) => void;
  onOpenCreateListing?: (item: InventoryItem) => void;
  onOpenAddModal: () => void;
  onOpenPublicBinder?: () => void;
  onOpenPhotoStudio?: (item: InventoryItem) => void;
  onOpenLocationTransfer?: () => void;
  onOpenBundleBuilder?: (initialItemIds?: string[]) => void;
  onBreakUpLot?: (lot: InventoryItem) => Promise<void>;
  onOpenBulkListing?: (items: InventoryItem[]) => void;
  onSyncPriceDrift?: (drifted: PriceDriftListingItem[]) => Promise<void>;
  onUpdateInventoryItem: (item: InventoryItem) => Promise<void>;
  onBulkUpdateInventoryItems?: (items: InventoryItem[]) => Promise<void>;
  onDeleteInventoryItem: (itemId: string) => Promise<void>;
  onBulkDeleteInventoryItems?: (itemIds: string[]) => Promise<void>;
  onAllocateNextSlot: (locationId: string) => Promise<string>;
  onCreateLocation: (payload: {
    name: string;
    prefix: string;
    zone: string;
    maxCapacity: number;
    nextPrefix: string | null;
  }) => Promise<void>;
  onUpdateLocation: (location: StorageLocation) => Promise<void>;
  onDeleteLocation: (
    locationId: string,
    destinationLocationId?: string | null,
  ) => Promise<void>;
  onSaveChaosStream?: (stream: ChaosStream) => Promise<void>;
  onDeleteChaosStream?: (streamId: string) => Promise<void>;
  onAutoAssignUnassigned?: () => Promise<{assignedCount: number; skippedCount: number}>;
  onMergeDuplicateGroup: (items: InventoryItem[]) => Promise<void>;
  onImportCsvRows: (rows: ParsedCsvImportRow[], locationId: string | null) => Promise<void>;
  onLoadMoreInventory?: () => Promise<void>;
  loadingMoreInventory?: boolean;
  mode?: 'demo' | 'supabase';
  actorLabel?: string;
  onRefreshWorkspace?: () => Promise<void>;
}

type CleanupTab = 'missing_cost' | 'missing_location' | 'duplicates' | 'trash';

const FORMAT_LABELS: Record<string, string> = {
  tcgplayer_mass_update: 'TCGplayer Mass Update',
  mana_pool_portal: 'Mana Pool (TCGplayer Portal · MTG)',
  mana_pool_app: 'Mana Pool (TCGplayer App)',
  sortswift: 'SortSwift CSV',
  tcg_automate: 'TCG Automate CSV',
  generic: 'Generic Inventory CSV',
};

const STATUS_LABELS: Record<string, string> = {
  in_stock: 'In Stock',
  listed: 'Listed',
  reserved: 'Reserved / Hold',
  sold_out: 'Sold Out',
  archived: 'Archived',
};

const SPLIT_PRICE_COST_KEY = 'deckledger_inventory_split_price_cost_v1';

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
      handleToastAwareTab(e, dialog, focusables);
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

export function InventoryViews({
  view,
  workspace,
  categories,
  initialStatusFilter,
  initialCategoryFilter,
  initialBatchItemIds,
  initialLocationIds,
  onBatchFilterConsumed,
  initialOpenImportCsv,
  onImportCsvPresetConsumed,
  initialOpenNewLocation,
  onNewLocationPresetConsumed,
  onNavigate,
  onOpenCreateListing,
  onOpenAddModal,
  onOpenPublicBinder,
  onOpenPhotoStudio,
  onOpenLocationTransfer,
  onOpenBundleBuilder,
  onBreakUpLot,
  onOpenBulkListing,
  onSyncPriceDrift,
  onUpdateInventoryItem,
  onBulkUpdateInventoryItems,
  onDeleteInventoryItem,
  onBulkDeleteInventoryItems,
  onAllocateNextSlot,
  onCreateLocation,
  onUpdateLocation,
  onDeleteLocation,
  onSaveChaosStream,
  onDeleteChaosStream,
  onAutoAssignUnassigned,
  onMergeDuplicateGroup,
  onImportCsvRows: _onImportCsvRows,
  onLoadMoreInventory,
  loadingMoreInventory = false,
  mode = 'demo',
  actorLabel,
  onRefreshWorkspace,
}: InventoryViewsProps) {
  const {pushToast} = useToast();
  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );
  const currency = currencyCtx.baseCurrency;

  // Inline save feedback map (itemId:field -> true for 2 seconds)
  const [savedIndicators, setSavedIndicators] = useState<Record<string, boolean>>({});
  const {flashedRowId, triggerRowFlash} = useRowFlash(650);
  const [tableDensity, setTableDensity] = useState<TableDensity>('comfortable');
  const [lightboxTarget, setLightboxTarget] = useState<LightboxImageTarget | null>(null);
  const [quickFilter, setQuickFilter] = useState<
    'all' | 'listed' | 'unlisted' | 'needs_price' | 'aging_90' | 'low_value_bulk' | 'price_alert'
  >('all');
  const [batchFilter, setBatchFilter] = useState<{
    itemIds?: string[];
    locationIds?: string[];
  } | null>(null);
  const [splitPriceCost, setSplitPriceCost] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        return window.localStorage.getItem(SPLIT_PRICE_COST_KEY) === 'true';
      } catch {
        return false;
      }
    }
    return false;
  });
  const [qtyPopoverId, setQtyPopoverId] = useState<string | null>(null);
  const priceInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [selectedInvIds, setSelectedInvIds] = useState<Record<string, boolean>>({});
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [focusedPriceItemId, setFocusedPriceItemId] = useState<string | null>(null);
  const [editingInvCell, setEditingInvCell] = useState<{
    id: string;
    field: 'name' | 'set' | 'card_number';
  } | null>(null);
  const [invDraftText, setInvDraftText] = useState('');
  const [invDraftCardNum, setInvDraftCardNum] = useState('');
  const [expandedGroupIds, setExpandedGroupIds] = useState<Record<string, boolean>>({});
  const [inlineConfirmState, setInlineConfirmState] = useState<{
    payload: BulkEditApplyPayload;
    targetRows: InventoryItem[];
  } | null>(null);
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    ids: string[];
    title: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [breakUpTarget, setBreakUpTarget] = useState<InventoryItem | null>(null);
  const [breakUpBusy, setBreakUpBusy] = useState(false);
  const [mobileEditItemId, setMobileEditItemId] = useState<string | null>(null);
  const deleteDialogRef = useDialogA11y(Boolean(deleteConfirmTarget), () => {
    if (!deleteBusy) setDeleteConfirmTarget(null);
  });
  const [mobileEditBusy, setMobileEditBusy] = useState(false);
  const [mobileEditError, setMobileEditError] = useState<string | null>(null);
  const [mobileDeleteConfirm, setMobileDeleteConfirm] = useState(false);
  const [mobileEditDraft, setMobileEditDraft] = useState({
    title: '',
    set_name: '',
    card_number: '',
    quantity: '1',
    list_price: '0.00',
    manual_price_override: false,
    condition: 'NM',
    finish: 'normal',
    location_id: '',
    location_slot: '',
    listing_image_source: 'auto' as 'auto' | 'scan' | 'catalog',
  });
  const latestFilteredInvRef = useRef<InventoryItem[]>([]);
  const mobileEditItem = useMemo(
    () => workspace.inventoryItems.find((item) => item.id === mobileEditItemId) ?? null,
    [workspace.inventoryItems, mobileEditItemId],
  );

  const openMobileEdit = (item: InventoryItem) => {
    setMobileEditItemId(item.id);
    setMobileEditError(null);
    setMobileDeleteConfirm(false);
    setMobileEditDraft({
      title: getInventoryCardName(item),
      set_name: item.set_name ?? '',
      card_number: getInventoryCollectorNumber(item) ?? '',
      quantity: String(Math.max(0, item.quantity)),
      list_price: Number(item.list_price ?? 0).toFixed(2),
      manual_price_override: Boolean(item.manual_price_override),
      condition: item.condition || 'NM',
      finish: normalizeFinish(item.finish || 'normal'),
      location_id: item.location_id ?? '',
      location_slot: item.location_slot ?? '',
      listing_image_source:
        item.listing_image_source === 'scan' || item.listing_image_source === 'catalog'
          ? item.listing_image_source
          : 'auto',
    });
  };

  const handleMobileEditSave = async () => {
    if (!mobileEditItem || mobileEditBusy) return;
    const nextQuantity = Math.max(0, Math.floor(Number(mobileEditDraft.quantity) || 0));
    const nextListPrice = Math.max(0, Number(mobileEditDraft.list_price) || 0);
    setMobileEditBusy(true);
    setMobileEditError(null);
    try {
      await onUpdateInventoryItem({
        ...mobileEditItem,
        title: mobileEditDraft.title.trim() || mobileEditItem.title,
        set_name: mobileEditDraft.set_name.trim() || mobileEditItem.set_name,
        card_number: mobileEditDraft.card_number.trim() || mobileEditItem.card_number,
        quantity: nextQuantity,
        list_price: nextListPrice,
        manual_price_override:
          mobileEditDraft.manual_price_override ||
          nextListPrice !== Number(mobileEditItem.list_price ?? 0),
        condition: mobileEditDraft.condition,
        finish: mobileEditDraft.finish,
        location_id: mobileEditDraft.location_id || null,
        location_slot: mobileEditDraft.location_slot.trim() || null,
        listing_image_source: mobileEditDraft.listing_image_source,
        status:
          nextQuantity === 0
            ? 'sold_out'
            : mobileEditItem.status === 'sold_out'
              ? 'in_stock'
              : mobileEditItem.status,
      });
      setMobileEditItemId(null);
      flashSaved(
        `${mobileEditItem.id}:mobile-edit`,
        'Inventory updated',
        `${mobileEditDraft.title.trim() || mobileEditItem.title} saved.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save inventory item.';
      setMobileEditError(message);
      pushToast({tone: 'error', title: 'Could not save inventory item', description: message});
    } finally {
      setMobileEditBusy(false);
    }
  };

  const handleMobileEditDelete = async () => {
    if (!mobileEditItem || mobileEditBusy) return;
    setMobileEditBusy(true);
    setMobileEditError(null);
    try {
      await onDeleteInventoryItem(mobileEditItem.id);
      setSelectedInvIds((prev) => {
        const next = {...prev};
        delete next[mobileEditItem.id];
        return next;
      });
      setMobileEditItemId(null);
      setMobileDeleteConfirm(false);
      pushToast({
        tone: 'info',
        title: `Deleted ${getInventoryCardName(mobileEditItem)} from inventory`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not delete inventory item.';
      setMobileEditError(message);
      pushToast({tone: 'error', title: 'Could not delete inventory item', description: message});
    } finally {
      setMobileEditBusy(false);
    }
  };

  const toggleSplitPriceCost = (next: boolean) => {
    setSplitPriceCost(next);
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(SPLIT_PRICE_COST_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
    }
  };

  const flashSaved = (key: string, title: string, description?: string) => {
    const itemId = key.split(':')[0];
    if (itemId) {
      triggerRowFlash(itemId);
    }
    setSavedIndicators((prev) => ({...prev, [key]: true}));
    pushToast({tone: 'success', title, description});
    window.setTimeout(() => {
      setSavedIndicators((prev) => {
        const next = {...prev};
        delete next[key];
        return next;
      });
    }, 2000);
  };

  const [signedThumbUrls, setSignedThumbUrls] = useState<Record<string, string>>({});

  const scanImageByInventoryId = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of workspace.scanItems) {
      if (
        s.inventory_item_id &&
        s.image_url?.trim() &&
        !/^data:/i.test(s.image_url.trim())
      ) {
        map.set(s.inventory_item_id, s.image_url.trim());
      }
    }
    return map;
  }, [workspace.scanItems]);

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
    if (!/^https?:\/\//i.test(trimmed)) return trimmed;
    return null;
  };

  useEffect(() => {
    const pathsToSign: Array<{id: string; path: string}> = [];
    for (const item of workspace.inventoryItems) {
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
        pathsToSign.slice(0, 100).map((p) => p.path),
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
  }, [workspace.inventoryItems, signedThumbUrls, scanImageByInventoryId]);

  const resolveItemThumbUrl = (item: InventoryItem): string | null => {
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
    return resolved;
  };

  const locationsByCardKey = useMemo(
    () => buildDeduplicatedLocationsMap(workspace.inventoryItems, workspace.storageLocations),
    [workspace.inventoryItems, workspace.storageLocations],
  );


  // Export CSV modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<MarketplaceCsvExportFormat>('tcgplayer_mass_update');
  const [includeProColumns, setIncludeProColumns] = useState(false);

  // TCGplayer Pricing (Import to Staged) CSV modal state
  const [tcgPricingModalOpen, setTcgPricingModalOpen] = useState(false);
  const exportDialogRef = useDialogA11y(exportModalOpen, () => setExportModalOpen(false));
  const tcgPricingDialogRef = useDialogA11y(tcgPricingModalOpen, () => setTcgPricingModalOpen(false));
  const [tcgPricingDeltas, setTcgPricingDeltas] = useState<Record<string, number>>({});

  // Toolbar dropdown & tip popover state
  const [csvMenuOpen, setCsvMenuOpen] = useState(false);
  const [tipPopoverOpen, setTipPopoverOpen] = useState(false);
  const csvMenuRef = useRef<HTMLDivElement>(null);
  const tipPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!csvMenuOpen && !tipPopoverOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (csvMenuOpen && csvMenuRef.current && !csvMenuRef.current.contains(e.target as Node)) {
        setCsvMenuOpen(false);
      }
      if (tipPopoverOpen && tipPopoverRef.current && !tipPopoverRef.current.contains(e.target as Node)) {
        setTipPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCsvMenuOpen(false);
        setTipPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [csvMenuOpen, tipPopoverOpen]);

  useEffect(() => {
    if (view === 'inventory' && initialOpenImportCsv) {
      onNavigate?.('csv_center', {tab: 'import'});
      onImportCsvPresetConsumed?.();
    }
  }, [view, initialOpenImportCsv, onImportCsvPresetConsumed, onNavigate]);

  useEffect(() => {
    if (view === 'inventory' && (initialStatusFilter === 'unpriced' || initialStatusFilter === 'needs_price')) {
      setQuickFilter('needs_price');
    }
  }, [view, initialStatusFilter]);

  useEffect(() => {
    if (
      view === 'inventory' &&
      ((initialBatchItemIds && initialBatchItemIds.length > 0) ||
        (initialLocationIds && initialLocationIds.length > 0))
    ) {
      setBatchFilter({
        itemIds: initialBatchItemIds,
        locationIds: initialLocationIds,
      });
      onBatchFilterConsumed?.();
    }
  }, [view, initialBatchItemIds, initialLocationIds, onBatchFilterConsumed]);

  const initialInventoryFilters = useMemo(() => {
    const next: Record<string, string> = {};
    if (initialStatusFilter && initialStatusFilter !== 'unpriced' && initialStatusFilter !== 'needs_price') {
      next.status = initialStatusFilter;
    }
    if (initialCategoryFilter) {
      next.game = initialCategoryFilter;
    }
    return Object.keys(next).length > 0 ? next : undefined;
  }, [initialStatusFilter, initialCategoryFilter]);

  // Cleanup state
  const [cleanupTab, setCleanupTab] = useState<CleanupTab | null>(null);
  const [onlyNonEmptyQueues, setOnlyNonEmptyQueues] = useState(false);
  const [costDrafts, setCostDrafts] = useState<Record<string, string>>({});
  const [selectedMissingCostIds, setSelectedMissingCostIds] = useState<Record<string, boolean>>({});
  const [bulkCostValue, setBulkCostValue] = useState('');
  const [bulkCostSaving, setBulkCostSaving] = useState(false);
  const [locationChoices, setLocationChoices] = useState<Record<string, string>>({});

  const exportPreview = useMemo(() => {
    const sourceItems = workspace.inventoryItems;
    if (exportFormat === 'tcgplayer_mass_update') {
      return exportTcgplayerMassUpdateCsv(sourceItems, {includeProColumns});
    }
    if (exportFormat === 'mana_pool_portal') {
      return exportManaPoolCsv(sourceItems, {mode: 'tcgplayer_portal', includeProColumns});
    }
    return exportManaPoolCsv(sourceItems, {mode: 'tcgplayer_app', includeProColumns});
  }, [workspace.inventoryItems, exportFormat, includeProColumns]);

  const tcgPricingPreview = useMemo(() => {
    return exportTcgplayerStagedPricingCsv(workspace.inventoryItems, {
      quantityDeltas: tcgPricingDeltas,
    });
  }, [workspace.inventoryItems, tcgPricingDeltas]);

  const handleDownloadTcgPricingCsv = () => {
    if (!tcgPricingPreview.canDownload) return;
    downloadCsvFile(tcgPricingPreview.filename, tcgPricingPreview.csvText);
    pushToast({
      tone: 'success',
      title: 'TCGplayer Pricing CSV exported',
      description: tcgPricingPreview.summary,
    });
    setTcgPricingModalOpen(false);
  };

  const handleDownloadCsv = () => {
    const blob = new Blob([exportPreview.csvText], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportPreview.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    pushToast({
      tone: 'success',
      title: 'Spreadsheet downloaded',
      description: `Exported ${exportPreview.rowCount} rows to ${exportPreview.filename}.`,
    });
  };

  // Unique dynamic filter options for Inventory DataTable
  const finishOptions = useMemo(() => {
    const vals = Array.from(new Set(workspace.inventoryItems.map((i) => i.finish).filter(Boolean))).sort();
    return vals.map((v) => ({value: v, label: v}));
  }, [workspace.inventoryItems]);

  const conditionOptions = useMemo(() => {
    const vals = Array.from(new Set(workspace.inventoryItems.map((i) => i.condition).filter(Boolean))).sort();
    return vals.map((v) => ({value: v, label: v}));
  }, [workspace.inventoryItems]);

  const setOptions = useMemo(() => {
    const vals = Array.from(
      new Set(workspace.inventoryItems.map((i) => i.set_name).filter(Boolean)),
    ).sort();
    return vals.map((v) => ({value: v, label: v}));
  }, [workspace.inventoryItems]);

  const rarityOptions = useMemo(() => {
    const vals = Array.from(
      new Set(
        workspace.inventoryItems
          .map((i) => extractCardMetadata(i).rarity)
          .filter((r): r is string => Boolean(r)),
      ),
    ).sort();
    return vals.map((v) => ({value: v, label: v}));
  }, [workspace.inventoryItems]);

  const activeListingsByItemId = useMemo(() => {
    const map = new Map<string, MarketplacePlatform[]>();
    for (const listing of workspace.marketplaceListings) {
      if (listing.status !== 'active') {
        continue;
      }
      const list = map.get(listing.inventory_item_id) ?? [];
      if (!list.includes(listing.platform)) {
        list.push(listing.platform);
      }
      map.set(listing.inventory_item_id, list);
    }
    return map;
  }, [workspace.marketplaceListings]);

  // Price guard outlier map across listed inventory only (40%+ threshold)
  const priceOutliers = useMemo(() => {
    const listedItems = workspace.inventoryItems.filter(
      (item) =>
        (activeListingsByItemId.get(item.id)?.length ?? 0) > 0 ||
        item.status === 'listed',
    );
    return scanCatalogPriceOutliers(listedItems, DEFAULT_PRICE_VARIANCE_THRESHOLD);
  }, [workspace.inventoryItems, activeListingsByItemId]);

  const inventoryKpis = useMemo(() => {
    let totalCopies = 0;
    let totalRetailValue = 0;
    let totalMarketValue = 0;
    let listedCards = 0;
    let unlistedCards = 0;
    let unpricedCount = 0;

    for (const item of workspace.inventoryItems) {
      if (item.status === 'archived') {
        continue;
      }
      totalCopies += item.quantity;
      if (
        item.quantity > 0 &&
        item.list_price <= 0 &&
        !item.is_bulk &&
        !item.exclude_from_listing &&
        !item.deleted_at
      ) {
        unpricedCount += 1;
      }
      totalRetailValue += item.quantity * item.list_price;
      const mkt = getDisplayMarketPrice(item, currencyCtx).amount;
      if (mkt !== null && mkt > 0) {
        totalMarketValue += item.quantity * mkt;
      }
      const activeChannels = activeListingsByItemId.get(item.id) ?? [];
      if (activeChannels.length > 0 || item.status === 'listed') {
        listedCards += 1;
      } else if (item.quantity > 0) {
        unlistedCards += 1;
      }
    }

    return {
      totalTitles: workspace.inventoryItems.length,
      totalCopies,
      totalRetailValue,
      totalMarketValue,
      listedCards,
      unlistedCards,
      unpricedCount,
    };
  }, [workspace.inventoryItems, currencyCtx, activeListingsByItemId]);

  const quickFilteredInventory = useMemo(() => {
    let base = workspace.inventoryItems;
    if (batchFilter) {
      const itemIdSet = new Set(batchFilter.itemIds ?? []);
      const locIdSet = new Set(batchFilter.locationIds ?? []);
      base = base.filter(
        (i) =>
          (itemIdSet.size > 0 && itemIdSet.has(i.id)) ||
          (locIdSet.size > 0 && Boolean(i.location_id && locIdSet.has(i.location_id))),
      );
    }
    if (quickFilter === 'all') {
      return base;
    }
    if (quickFilter === 'listed') {
      return base.filter(
        (i) => (activeListingsByItemId.get(i.id)?.length ?? 0) > 0 || i.status === 'listed',
      );
    }
    if (quickFilter === 'unlisted') {
      return base.filter(
        (i) =>
          (activeListingsByItemId.get(i.id)?.length ?? 0) === 0 &&
          i.status !== 'listed' &&
          i.quantity > 0,
      );
    }
    if (quickFilter === 'needs_price') {
      return base.filter(
        (i) =>
          !i.is_bulk &&
          !i.exclude_from_listing &&
          i.status !== 'archived' &&
          !i.deleted_at &&
          (i.list_price <= 0 || getDisplayMarketPrice(i, currencyCtx).amount === null),
      );
    }
    if (quickFilter === 'aging_90') {
      return base.filter(
        (i) => getDaysInInventory(i) >= DEFAULT_AGING_DAYS_THRESHOLD && i.quantity > 0,
      );
    }
    if (quickFilter === 'low_value_bulk') {
      return base.filter((i) => isLowValueBulkItem(i, 1));
    }
    return base.filter((i) => Boolean(priceOutliers[i.id]));
  }, [workspace.inventoryItems, batchFilter, quickFilter, activeListingsByItemId, currencyCtx, priceOutliers]);

  const {groupedInventory, lotsByPrimaryId} = useMemo(
    () => groupInventoryItems(quickFilteredInventory),
    [quickFilteredInventory],
  );

  if (view === 'inventory') {
    const resolveItemRuleName = (item: InventoryItem): string | null => {
      if (item.manual_price_override || workspace.repricingRules.length === 0) return null;
      const linkedListing = workspace.marketplaceListings.find(
        (l) => l.inventory_item_id === item.id && l.status === 'active',
      );
      const targetPlatform =
        linkedListing?.platform ??
        workspace.marketplaceConnections.find((c) => c.status === 'connected')?.platform ??
        'ebay';
      const usdMarket = resolveItemMarketPriceUsd(item, currencyCtx.fxRates);
      const rule = selectWinningRuleForListing(
        workspace.repricingRules,
        item,
        targetPlatform,
        usdMarket,
      );
      if (!rule) return null;
      const evaluated = evaluateRepricingRuleForItem({
        rule,
        item,
        listing: linkedListing ?? {
          id: 'preview',
          org_id: item.org_id,
          inventory_item_id: item.id,
          connection_id: null,
          platform: targetPlatform,
          currency,
          external_listing_id: null,
          status: 'active',
          listed_price: item.list_price,
          listed_quantity: item.quantity,
          estimated_fees: 0,
          estimated_earnings: 0,
          template_id: null,
          rendered_title: item.title,
          rendered_description: '',
          rendered_payload: {},
          last_synced_at: null,
          created_at: item.created_at,
          updated_at: item.updated_at,
        },
        feeConfigs: workspace.platformFeeConfigs,
        currencyContext: currencyCtx,
      });
      if (evaluated.skippedReason || evaluated.proposedPrice <= 0) return null;
      return rule.name;
    };

    const renderRepricingRuleHint = (item: InventoryItem) => {
      const ruleName = resolveItemRuleName(item);
      if (!ruleName) {
        return (
          <span
            title="Manual Price — automatic price rules will not overwrite this price"
            className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 whitespace-nowrap"
          >
            Manual Price
          </span>
        );
      }
      return (
        <span
          title={`Active pricing rule: ${ruleName}`}
          className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 whitespace-nowrap"
        >
          Rule: {ruleName}
        </span>
      );
    };

    const invFilters: DataTableFilterDef<InventoryItem>[] = [
      {
        id: 'game',
        label: 'Games',
        options: categories.map((cat) => ({value: cat, label: cat})),
        predicate: (item, val) => item.category === val,
      },
      {
        id: 'set',
        label: 'Sets',
        options: setOptions,
        predicate: (item, val) => item.set_name === val,
      },
      {
        id: 'rarity',
        label: 'Rarities',
        options: rarityOptions,
        predicate: (item, val) => extractCardMetadata(item).rarity === val,
      },
      {
        id: 'condition',
        label: 'Conditions',
        options: conditionOptions,
        predicate: (item, val) => item.condition === val,
      },
      {
        id: 'finish',
        label: 'Finishes',
        options: finishOptions,
        predicate: (item, val) => item.finish === val,
      },
      {
        id: 'language',
        label: 'Languages',
        options: CARD_LANGUAGE_OPTIONS,
        predicate: (item, val) => normalizeLanguage(item.language ?? 'EN') === val,
      },
      {
        id: 'channel',
        label: 'Channels',
        options: [
          {value: 'shopify', label: 'Shopify'},
          {value: 'ebay', label: 'eBay'},
          {value: 'wix', label: 'Wix'},
          {value: 'square', label: 'Square'},
          {value: 'direct', label: 'Direct / Unlisted'},
        ],
        predicate: (item, val) => {
          const active = activeListingsByItemId.get(item.id) ?? [];
          if (val === 'direct') {
            return active.length === 0;
          }
          return active.includes(val as MarketplacePlatform);
        },
      },
      {
        id: 'location',
        label: 'Storage Boxes',
        options: workspace.storageLocations.map((l) => ({value: l.id, label: l.name})),
        predicate: (item, val) => item.location_id === val,
      },
      {
        id: 'status',
        label: 'Statuses',
        options: [
          {value: 'in_stock', label: 'In Stock'},
          {value: 'listed', label: 'Listed'},
          {value: 'reserved', label: 'Reserved / Hold'},
          {value: 'bulk', label: 'Bulk Lots'},
          {value: 'sold_out', label: 'Sold Out'},
          {value: 'aging_90', label: 'Aging 90+ Days'},
          {value: 'price_alert', label: 'Price Guard Alerts'},
        ],
        predicate: (item, val) => {
          if (val === 'bulk') {
            return item.is_bulk;
          }
          if (val === 'aging_90') {
            return getDaysInInventory(item) >= DEFAULT_AGING_DAYS_THRESHOLD && item.quantity > 0;
          }
          if (val === 'price_alert') {
            return Boolean(priceOutliers[item.id]);
          }
          return item.status === val;
        },
      },
    ];

    const selectedIdsList = quickFilteredInventory
      .filter((i) => selectedInvIds[i.id])
      .map((i) => i.id);

    const persistInventoryBatch = async (updated: InventoryItem[]) => {
      if (updated.length === 0) return;
      if (onBulkUpdateInventoryItems) {
        await onBulkUpdateInventoryItems(updated);
      } else {
        await Promise.all(updated.map((item) => onUpdateInventoryItem(item)));
      }
    };

    const handleBulkApplyInventory = async (
      payload: BulkEditApplyPayload,
      filteredRows: InventoryItem[],
    ) => {
      const targetRows =
        payload.targetScope === 'selected'
          ? filteredRows.filter((i) => selectedInvIds[i.id])
          : filteredRows;
      if (targetRows.length === 0) return;

      const previousItems: InventoryItem[] = [];
      const updatedItems: InventoryItem[] = [];
      let skippedMissingMarket = 0;
      let movedLocation: StorageLocation | null = null;

      if (payload.field === 'location_id') {
        const locId = payload.value || null;
        const loc = workspace.storageLocations.find((l) => l.id === locId);
        if (loc) {
          const reseq = resequenceItemsToBatch({items: targetRows, targetLocation: loc});
          for (const it of targetRows) previousItems.push(it);
          for (const it of reseq.updatedItems) updatedItems.push(it);
          movedLocation = reseq.updatedLocation;
        } else {
          for (const it of targetRows) {
            previousItems.push(it);
            updatedItems.push({
              ...it,
              location_id: null,
              location_slot: null,
              slot_position: null,
              internal_sku: null,
            });
          }
        }
      } else {
        for (const item of targetRows) {
          let nextItem: InventoryItem | null = null;
          if (payload.field === 'cost_basis' || payload.field === 'list_price') {
            const parsedVal = Number(payload.value);
            if (!Number.isFinite(parsedVal) || parsedVal < 0) continue;
            let resolvedAmount = parsedVal;
            if (payload.pricingMode === 'pct_market') {
              const marketDisp = getDisplayMarketPrice(item, currencyCtx).amount;
              if (marketDisp === null || marketDisp <= 0) {
                skippedMissingMarket += 1;
                continue;
              }
              resolvedAmount = Math.round(marketDisp * (parsedVal / 100) * 100) / 100;
            }
            nextItem =
              payload.field === 'cost_basis'
                ? {...item, cost_basis: resolvedAmount}
                : {...item, list_price: resolvedAmount, manual_price_override: true};
          } else if (payload.field === 'condition') {
            nextItem = {...item, condition: payload.value || 'NM'};
          } else if (payload.field === 'finish') {
            const meta = extractCardMetadata(item);
            const allowed = getAllowedFinishes({
              game: item.category,
              rarity: meta.rarity,
              cardName: item.title,
            });
            const requested = normalizeFinish(payload.value || 'normal');
            const safeFinish = allowed.includes(requested)
              ? requested
              : allowed.includes('holo')
                ? 'holo'
                : allowed[0];
            nextItem = {...item, finish: safeFinish};
          } else if (payload.field === 'language') {
            nextItem = {...item, language: normalizeLanguage(payload.value || 'EN')};
          }
          if (nextItem) {
            previousItems.push(item);
            updatedItems.push(nextItem);
          }
        }
      }

      if (updatedItems.length === 0) {
        pushToast({
          tone: 'info',
          title: 'No cards updated',
          description:
            skippedMissingMarket > 0
              ? 'All target cards were missing a market price for % of market calculation.'
              : 'No matching cards found.',
        });
        return;
      }

      setBulkBusy(true);
      try {
        await persistInventoryBatch(updatedItems);
        if (movedLocation) {
          await onUpdateLocation(movedLocation);
        }
        const currencySymbol = currency === 'CAD' ? 'CA$' : currency === 'EUR' ? '€' : '$';
        const valuePreview = formatBulkValuePreview(
          payload.field,
          payload.value,
          payload.pricingMode,
          currencySymbol,
          workspace.storageLocations,
        );
        const scopeLabel =
          payload.targetScope === 'selected'
            ? `${updatedItems.length} selected ${updatedItems.length === 1 ? 'card' : 'cards'}`
            : `${updatedItems.length} ${updatedItems.length === 1 ? 'card' : 'cards'}`;
        pushToast({
          tone: 'success',
          title: `Updated ${BULK_FIELD_LABELS[payload.field]} to ${valuePreview} for ${scopeLabel}`,
          description:
            skippedMissingMarket > 0
              ? `Skipped ${skippedMissingMarket} ${skippedMissingMarket === 1 ? 'card' : 'cards'} without a market price.`
              : undefined,
          action: {
            label: 'Undo',
            onClick: () => {
              void persistInventoryBatch(previousItems).then(() => {
                pushToast({
                  tone: 'info',
                  title: `Reverted ${BULK_FIELD_LABELS[payload.field]} for ${previousItems.length} cards`,
                });
              });
            },
          },
        });
      } catch (err) {
        const formatted = formatMerchantError(err, 'Could not save bulk changes. Please try again.');
        pushToast({
          tone: 'error',
          title: 'Bulk update failed',
          description: formatted.summary,
          details: formatted.details,
        });
      } finally {
        setBulkBusy(false);
      }
    };

    const handleBulkSetPhotoSource = async (
      source: 'auto' | 'scan' | 'catalog',
      filteredRows: InventoryItem[],
    ) => {
      const targetRows = filteredRows.filter((i) => selectedInvIds[i.id]);
      if (targetRows.length === 0) return;
      const updated = targetRows.map((item) => ({
        ...item,
        listing_image_source: source,
      }));
      setBulkBusy(true);
      try {
        await persistInventoryBatch(updated);
        pushToast({
          tone: 'success',
          title:
            source === 'scan'
              ? 'Photo source set to My Photo'
              : source === 'catalog'
                ? 'Photo source set to Catalog'
                : 'Photo source set to Auto ($20+ rule)',
          description: `${updated.length} ${updated.length === 1 ? 'card' : 'cards'} updated.`,
        });
      } catch (err) {
        const formatted = formatMerchantError(err, 'Could not update photo source. Please try again.');
        pushToast({
          tone: 'error',
          title: 'Could not update photo source',
          description: formatted.summary,
          details: formatted.details,
        });
      } finally {
        setBulkBusy(false);
      }
    };

    const requestInlineBulkApply = (
      field: BulkEditApplyPayload['field'],
      rawValue: string,
      targetScope: 'selected' | 'all_filtered',
    ) => {
      const filteredRows = latestFilteredInvRef.current;
      const targetRows =
        targetScope === 'selected'
          ? filteredRows.filter((i) => selectedInvIds[i.id])
          : filteredRows;
      const payload: BulkEditApplyPayload = {
        field,
        value: rawValue,
        pricingMode: 'flat',
        targetScope,
      };
      if (targetScope === 'all_filtered' && targetRows.length > 10) {
        setInlineConfirmState({payload, targetRows});
        return;
      }
      void handleBulkApplyInventory(payload, filteredRows);
    };

    const resolveItemSetDisplay = (item: InventoryItem) => {
      const meta = extractCardMetadata(item);
      const isYugioh = isYugiohGame(item.category);
      const isOnePiece = isOnePieceGame(item.category);
      const isFab = isFabGame(item.category);
      const ygoSet = isYugioh
        ? findYugiohSetByCode(meta.setCode || item.set_name)
        : null;
      const ygoCode = isYugioh
        ? ygoSet?.set_code ??
          (meta.setCode ? meta.setCode.split('-')[0]?.trim().toUpperCase() || null : null)
        : null;
      const opSet = isOnePiece
        ? findOnePieceSetByCode(item.card_number || meta.setCode || item.set_name)
        : null;
      const opPrefix = isOnePiece
        ? opSet?.set_prefix ??
          (meta.setCode ? meta.setCode.split('-')[0]?.trim().toUpperCase() || null : null)
        : null;
      const fabSet = isFab
        ? findFabSetByCode(meta.setCode || item.card_number || item.set_name)
        : null;
      const fabCode = isFab
        ? fabSet?.set_code ??
          (meta.setCode ? meta.setCode.slice(0, 3).toUpperCase() || null : null)
        : null;
      const isNaruto = isNarutoGame(item.category);
      const narutoSet = isNaruto
        ? findNarutoSetByCode(item.card_number || meta.setCode || item.set_name)
        : null;
      const narutoCode = isNaruto
        ? narutoSet?.set_code ??
          (meta.setCode ? meta.setCode.split('-')[0]?.trim().toUpperCase() || null : null) ??
          (item.card_number ? item.card_number.split('-')[0]?.trim().toUpperCase() || null : null)
        : null;
      const isDigimon = isDigimonGame(item.category);
      const digimonColWithDash =
        item.card_number && item.card_number.includes('-') ? item.card_number : null;
      const digimonSet = isDigimon
        ? findDigimonSetByCode(digimonColWithDash || meta.setCode || item.set_name)
        : null;
      const digimonCode = isDigimon
        ? digimonSet?.set_code ??
          (meta.setCode ? meta.setCode.split('-')[0]?.trim().toUpperCase() || null : null) ??
          (digimonColWithDash
            ? digimonColWithDash.split('-')[0]?.trim().toUpperCase() || null
            : null)
        : null;
      const isDbs = isDbsGame(item.category);
      const dbsSet = isDbs
        ? findDbsSetByCode(item.card_number || meta.setCode || item.set_name)
        : null;
      const dbsCode = isDbs
        ? dbsSet?.set_code ??
          ((item.card_number || meta.setCode || '')
            .split('-')[0]
            ?.trim()
            .toUpperCase() ||
            null)
        : null;
      const isBadgeGame =
        isYugioh || isOnePiece || isFab || isNaruto || isDigimon || isDbs;
      const resolvedFallbackSet = !isBadgeGame
        ? resolveReadableSetInfo({
            game: item.category,
            setCode: meta.setCode,
            setName: item.set_name,
            collectorNumber: item.card_number,
            year: meta.year,
          })
        : null;
      const displaySetName =
        (resolvedFallbackSet?.isResolved ? resolvedFallbackSet.setName : item.set_name) ||
        ygoSet?.set_name ||
        opSet?.set_name ||
        fabSet?.name ||
        narutoSet?.set_name ||
        digimonSet?.set_name ||
        dbsSet?.set_name ||
        meta.setCode ||
        'Unknown Set';
      const displayCode =
        ygoCode ??
        opPrefix ??
        fabCode ??
        narutoCode ??
        digimonCode ??
        dbsCode ??
        resolvedFallbackSet?.setCode ??
        meta.setCode;
      const setIcon = isBadgeGame
        ? null
        : resolvedFallbackSet?.iconUrl
          ? {iconUrl: resolvedFallbackSet.iconUrl}
          : getCardSetIcon(item.category, displaySetName || meta.setCode, meta.year);
      return {
        meta,
        displaySetName,
        displayCode,
        setIcon,
      };
    };

    const invColumns: DataTableColumn<InventoryItem>[] = [
      {
        id: 'image',
        header: 'Image',
        sortable: false,
        className: '!px-2 w-[56px]',
        headerClassName: '!px-2 w-[56px]',
        render: (item) => {
          const {displaySetName, meta} = resolveItemSetDisplay(item);
          const displayName = getInventoryCardName(item);
          const displayNum = getInventoryCollectorNumber(item);
          const source = item.listing_image_source ?? 'auto';
          const hasScan = Boolean(item.scan_image_url || scanImageByInventoryId.get(item.id));
          const hasCatalog = Boolean(item.catalog_image_url);
          const hasBoth = hasScan && hasCatalog;
          const sourceLabel = source === 'scan' ? 'My Photo' : source === 'catalog' ? 'Catalog' : 'Auto';
          const cycleSource = () => {
            const next = source === 'auto' ? 'scan' : source === 'scan' ? 'catalog' : 'auto';
            void onUpdateInventoryItem({...item, listing_image_source: next});
          };
          const thumbForLightbox =
            (item.catalog_image_url && /^https:\/\//i.test(item.catalog_image_url)
              ? item.catalog_image_url
              : resolveItemThumbUrl(item)) ?? null;
          return (
            <div className="group/image relative inline-flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (thumbForLightbox) {
                    setLightboxTarget({
                      src: thumbForLightbox,
                      title: displayName,
                      subtitle: `${displaySetName || meta.setCode || 'Unknown Set'} · #${displayNum || '—'}`,
                    });
                  }
                }}
                title={`Zoom ${displayName}`}
                aria-label={`View larger image of ${displayName}`}
                className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <CardThumbnail
                  catalogImageUrl={item.catalog_image_url}
                  listingImageUrl={item.image_url}
                  watermarkedImageUrl={item.watermarked_image_url}
                  scanImageUrl={
                    item.scan_image_url ||
                    scanImageByInventoryId.get(item.id) ||
                    signedThumbUrls[item.id] ||
                    null
                  }
                  listingImageSource={item.listing_image_source}
                  listPrice={item.list_price}
                  marketPrice={item.market_price}
                  photoSourceThreshold={workspace.organization.settings?.photoSourceThreshold ?? 20}
                  watermarkEnabled={workspace.organization.settings?.watermarkEnabled ?? false}
                  tcgplayerId={item.tcgplayer_id}
                  prefer="catalog"
                  alt={displayName}
                  size={tableDensity === 'compact' ? 'sm' : 'md'}
                  placeholderLabel={shortenGameName(item.category)}
                />
              </button>
              {hasBoth ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    cycleSource();
                  }}
                  title={`Photo source: ${sourceLabel}. Click to change.`}
                  aria-label={`Photo source for ${displayName}: ${sourceLabel}. Click to change.`}
                  className={`rounded-full border px-1.5 py-0.5 text-[9px] font-semibold leading-none whitespace-nowrap opacity-0 pointer-events-none group-hover/image:pointer-events-auto group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 motion-safe:transition-opacity ${source === 'scan' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : source === 'catalog' ? 'border-sky-200 bg-sky-50 text-sky-800' : 'border-slate-200 bg-slate-50 text-slate-700'}`}
                >
                  {sourceLabel}
                </button>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'name',
        header: 'Card',
        className: '!px-2.5',
        headerClassName: '!px-2.5',
        accessor: (item) => {
          const {displaySetName, displayCode} = resolveItemSetDisplay(item);
          return `${getInventoryCardName(item)} ${item.sku} ${getInventoryCollectorNumber(item)} ${displaySetName} ${displayCode ?? ''}`;
        },
        sortValue: (item) => getInventoryCardName(item),
        hideable: false,
        render: (item) => {
          const warn = priceOutliers[item.id];
          const isEditingName =
            editingInvCell?.id === item.id && editingInvCell.field === 'name';
          const {displaySetName, displayCode, setIcon, meta} = resolveItemSetDisplay(item);
          const displayNum = getInventoryCollectorNumber(item);
          const showCodeSuffix =
            Boolean(displayCode) &&
            !displaySetName.toUpperCase().includes(`(${displayCode!.toUpperCase()})`) &&
            displaySetName.toUpperCase() !== displayCode!.toUpperCase();
          const lots = lotsByPrimaryId.get(item.id);
          const isExpanded = Boolean(expandedGroupIds[item.id]);

          return (
            <div className="min-w-[180px] max-w-[270px]" title={getInventoryCardName(item)}>
              {isEditingName ? (
                <div
                  className="space-y-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="text"
                    autoFocus
                    aria-label={`Edit name for ${item.title}`}
                    value={invDraftText}
                    onChange={(e) => setInvDraftText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const nextTitle = invDraftText.trim() || getInventoryCardName(item);
                        const nextNum = invDraftCardNum.trim();
                        setEditingInvCell(null);
                        if (
                          nextTitle !== getInventoryCardName(item) ||
                          nextNum !== getInventoryCollectorNumber(item)
                        ) {
                          void onUpdateInventoryItem({
                            ...item,
                            title: nextTitle,
                            card_name: nextTitle,
                            card_number: nextNum,
                            collector_number: nextNum,
                          }).then(() =>
                            flashSaved(`${item.id}:name`, 'Card updated', nextTitle),
                          );
                        }
                      } else if (e.key === 'Escape') {
                        setEditingInvCell(null);
                      }
                    }}
                    className="w-full rounded-lg border border-emerald-500 bg-white px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Card #"
                      aria-label={`Edit card number for ${item.title}`}
                      value={invDraftCardNum}
                      onChange={(e) => setInvDraftCardNum(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const nextTitle = invDraftText.trim() || item.title;
                          const nextNum = invDraftCardNum.trim();
                          setEditingInvCell(null);
                          void onUpdateInventoryItem({
                            ...item,
                            title: nextTitle,
                            card_number: nextNum,
                          }).then(() =>
                            flashSaved(`${item.id}:name`, 'Card updated', nextTitle),
                          );
                        } else if (e.key === 'Escape') {
                          setEditingInvCell(null);
                        }
                      }}
                      className="w-24 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] tabular-nums text-slate-700 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextTitle = invDraftText.trim() || item.title;
                        const nextNum = invDraftCardNum.trim();
                        setEditingInvCell(null);
                        void onUpdateInventoryItem({
                          ...item,
                          title: nextTitle,
                          card_number: nextNum,
                        }).then(() =>
                          flashSaved(`${item.id}:name`, 'Card updated', nextTitle),
                        );
                      }}
                      className="rounded-lg bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingInvCell(null)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setInvDraftText(getInventoryCardName(item));
                        setInvDraftCardNum(getInventoryCollectorNumber(item));
                        setEditingInvCell({id: item.id, field: 'name'});
                      }}
                      title={`${getInventoryCardName(item)} — click to edit card name & number`}
                      className="text-left group min-w-0 truncate"
                    >
                      <span className="font-semibold text-slate-900 leading-snug group-hover:text-emerald-700 group-hover:underline truncate">
                        {getInventoryCardName(item)}
                      </span>
                    </button>
                    {item.item_type === 'lot' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedGroupIds((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }));
                        }}
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Collapse' : 'Expand'} lot components for ${getInventoryCardName(item)}`}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-2.5 w-2.5" />
                        ) : (
                          <ChevronRight className="h-2.5 w-2.5" />
                        )}
                        <span>
                          Lot · {item.lot_card_count ?? 0} card{(item.lot_card_count ?? 0) === 1 ? '' : 's'}
                        </span>
                      </button>
                    )}
                    {lots && lots.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedGroupIds((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }));
                        }}
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${lots.length} lots for ${getInventoryCardName(item)}`}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 whitespace-nowrap"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-2.5 w-2.5" />
                        ) : (
                          <ChevronRight className="h-2.5 w-2.5" />
                        )}
                        <span>{lots.length} lots</span>
                      </button>
                    )}
                    {warn && (
                      <span
                        title={warn.message}
                        aria-label={warn.message}
                        className="group/warn relative inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-800 whitespace-nowrap cursor-help"
                      >
                        <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                        <span>{`${warn.direction === 'above' ? '+' : '-'}${warn.variancePct}% vs. Market`}</span>
                        <span
                          role="tooltip"
                          className="pointer-events-none invisible opacity-0 group-hover/warn:visible group-hover/warn:opacity-100 transition-opacity absolute left-0 bottom-full z-40 mb-1.5 w-60 whitespace-normal rounded-lg border border-amber-200 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-white shadow-lg"
                        >
                          {warn.message}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    {meta.rarity && <RarityBadge rarity={meta.rarity} />}
                  </div>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: 'set',
        header: 'Set',
        className: '!px-2.5',
        headerClassName: '!px-2.5',
        accessor: (item) => {
          const {displaySetName, displayCode} = resolveItemSetDisplay(item);
          return `${displaySetName} ${displayCode ?? ''}`;
        },
        sortValue: (item) => resolveItemSetDisplay(item).displaySetName,
        render: (item) => {
          const isEditingSet =
            editingInvCell?.id === item.id && editingInvCell.field === 'set';
          const {displaySetName, displayCode, setIcon} = resolveItemSetDisplay(item);
          const showCodeSuffix =
            Boolean(displayCode) &&
            !displaySetName.toUpperCase().includes(`(${displayCode!.toUpperCase()})`) &&
            displaySetName.toUpperCase() !== displayCode!.toUpperCase();

          return (
            <div
              onClick={(e) => {
                e.stopPropagation();
                if (!isEditingSet) {
                  setInvDraftText(displaySetName);
                  setEditingInvCell({id: item.id, field: 'set'});
                }
              }}
              title="Click to edit set"
              className="min-w-[150px] max-w-[220px] cursor-text rounded-lg px-1.5 py-1 hover:bg-slate-100/70"
            >
              {isEditingSet ? (
                <input
                  type="text"
                  autoFocus
                  aria-label={`Edit set for ${item.title}`}
                  value={invDraftText}
                  onChange={(e) => setInvDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const nextSet = invDraftText.trim() || item.set_name;
                      setEditingInvCell(null);
                      if (nextSet !== item.set_name) {
                        void onUpdateInventoryItem({...item, set_name: nextSet}).then(() =>
                          flashSaved(`${item.id}:set`, 'Set updated', nextSet),
                        );
                      }
                    } else if (e.key === 'Escape') {
                      setEditingInvCell(null);
                    }
                  }}
                  onBlur={() => {
                    const nextSet = invDraftText.trim() || item.set_name;
                    setEditingInvCell(null);
                    if (nextSet !== item.set_name) {
                      void onUpdateInventoryItem({...item, set_name: nextSet}).then(() =>
                        flashSaved(`${item.id}:set`, 'Set updated', nextSet),
                      );
                    }
                  }}
                  className="w-full rounded-lg border border-emerald-500 bg-white px-2 py-0.5 text-xs font-medium text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                />
              ) : (
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
                  {setIcon && (
                    <img
                      src={setIcon.iconUrl}
                      alt=""
                      className="h-[18px] w-[18px] shrink-0 object-contain"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  )}
                  <span className="truncate">
                    {displaySetName}
                    {showCodeSuffix && (
                      <span className="ml-1 text-[11px] font-normal text-slate-500">
                        ({displayCode})
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: 'card_number',
        header: 'Card #',
        className: '!px-2',
        headerClassName: '!px-2',
        accessor: (item) => getInventoryCollectorNumber(item),
        sortValue: (item) => getInventoryCollectorNumber(item),
        render: (item) => {
          const isEditingNum =
            editingInvCell?.id === item.id && editingInvCell.field === 'card_number';
          const displayNum = getInventoryCollectorNumber(item);

          return (
            <div
              onClick={(e) => {
                e.stopPropagation();
                if (!isEditingNum) {
                  setInvDraftCardNum(displayNum);
                  setEditingInvCell({id: item.id, field: 'card_number'});
                }
              }}
              title="Click to edit card number"
              className="min-w-[84px] cursor-text rounded-lg px-1.5 py-1 hover:bg-slate-100/70"
            >
              {isEditingNum ? (
                <input
                  type="text"
                  autoFocus
                  aria-label={`Edit card number for ${item.title}`}
                  value={invDraftCardNum}
                  onChange={(e) => setInvDraftCardNum(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const nextNum = invDraftCardNum.trim();
                      setEditingInvCell(null);
                      if (nextNum !== displayNum) {
                        void onUpdateInventoryItem({
                          ...item,
                          card_number: nextNum,
                          collector_number: nextNum,
                        }).then(() =>
                          flashSaved(`${item.id}:num`, 'Card # updated', nextNum || '—'),
                        );
                      }
                    } else if (e.key === 'Escape') {
                      setEditingInvCell(null);
                    }
                  }}
                  onBlur={() => {
                    const nextNum = invDraftCardNum.trim();
                    setEditingInvCell(null);
                    if (nextNum !== displayNum) {
                      void onUpdateInventoryItem({
                        ...item,
                        card_number: nextNum,
                        collector_number: nextNum,
                      }).then(() =>
                        flashSaved(`${item.id}:num`, 'Card # updated', nextNum || '—'),
                      );
                    }
                  }}
                  className="w-24 rounded-lg border border-emerald-500 bg-white px-2 py-0.5 text-xs tabular-nums font-medium text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                />
              ) : (
                <span className="text-xs font-medium tabular-nums text-slate-700 whitespace-nowrap">
                  {displayNum ? `#${displayNum}` : '—'}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'finish',
        header: 'Finish',
        className: '!px-2',
        headerClassName: '!px-2',
        accessor: (item) => item.finish,
        render: (item) => {
          const meta = extractCardMetadata(item);
          const allowed = getAllowedFinishes({
            game: item.category,
            rarity: meta.rarity,
            cardName: item.title,
          });
          const normalized = normalizeFinish(item.finish || 'normal');
          const effectiveFinish = allowed.includes(normalized)
            ? normalized
            : allowed.includes('holo')
              ? 'holo'
              : allowed[0];
          const options = allowed.length > 0 ? allowed : NORMALIZED_FINISH_OPTIONS;
          const compactFinishLabel = (f: string) =>
            f === 'normal'
              ? 'Non-Foil'
              : FINISH_LABELS[f as keyof typeof FINISH_LABELS] ?? f;
          return (
            <div className="relative inline-flex items-center group/sel">
              <select
                aria-label={`Finish for ${item.title}`}
                value={effectiveFinish}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const nextFinish = e.target.value;
                  void onUpdateInventoryItem({...item, finish: nextFinish}).then(() =>
                    flashSaved(
                      `${item.id}:finish`,
                      'Finish updated',
                      `${item.title} → ${compactFinishLabel(nextFinish)}`,
                    ),
                  );
                }}
                className="h-7 max-w-[104px] appearance-none rounded-lg border border-transparent bg-transparent pl-1.5 pr-5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 cursor-pointer transition-colors"
              >
                {options.map((f) => (
                  <option key={f} value={f}>
                    {compactFinishLabel(f)}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute right-1.5 h-3 w-3 text-slate-400 opacity-0 group-hover/sel:opacity-100 group-focus-within/sel:opacity-100 transition-opacity"
              />
            </div>
          );
        },
      },
      {
        id: 'quantity',
        header: 'Qty',
        sortValue: (item) => item.quantity,
        sortType: 'number',
        align: 'right',
        className: '!px-2 text-right',
        headerClassName: '!px-2 text-right',
        render: (item) => {
          const updateQty = (nextQty: number) => {
            const safeQty = Math.max(0, nextQty);
            void onUpdateInventoryItem({
              ...item,
              quantity: safeQty,
              status:
                safeQty === 0
                  ? 'sold_out'
                  : item.status === 'sold_out'
                    ? 'in_stock'
                    : item.status,
            }).then(() =>
              flashSaved(
                `${item.id}:qty`,
                'Quantity saved',
                `${item.title} updated to ${safeQty} in stock.`,
              ),
            );
          };
          const popoverOpen = qtyPopoverId === item.id;
          return (
            <div className="relative inline-flex items-center justify-end gap-1.5">
              <InlineSavedCheck visible={Boolean(savedIndicators[`${item.id}:qty`])} label="" />
              <CommitNumberInput
                integer
                min={0}
                value={item.quantity}
                onFocus={() => setQtyPopoverId(item.id)}
                onCommit={(nextQty) => updateQty(nextQty)}
                className="h-7 w-12 rounded-lg border border-transparent bg-transparent px-1.5 text-right text-xs tabular-nums font-semibold text-slate-900 hover:border-slate-300 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors"
                aria-label={`Quantity for ${item.title}`}
              />
              {popoverOpen && (
                <div className="md:hidden absolute right-0 top-full z-30 mt-1 flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                  <button
                    type="button"
                    onClick={() => updateQty(item.quantity - 1)}
                    aria-label={`Decrease quantity for ${item.title}`}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateQty(item.quantity + 1)}
                    aria-label={`Increase quantity for ${item.title}`}
                    className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setQtyPopoverId(null)}
                    aria-label="Close quantity stepper"
                    className="inline-flex min-h-[36px] min-w-[28px] items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: 'condition',
        header: 'Condition',
        className: '!px-2',
        headerClassName: '!px-2',
        accessor: (item) => item.condition,
        render: (item) => (
          <div className="relative inline-flex items-center group/sel">
            <select
              aria-label={`Condition for ${item.title}`}
              value={item.condition}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const nextCond = e.target.value;
                void onUpdateInventoryItem({...item, condition: nextCond}).then(() =>
                  flashSaved(
                    `${item.id}:cond`,
                    'Condition saved',
                    `${item.title} updated to ${nextCond}.`,
                  ),
                );
              }}
              className="h-7 appearance-none rounded-lg border border-transparent bg-transparent pl-1.5 pr-5 text-xs font-semibold text-slate-800 hover:border-slate-300 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 cursor-pointer transition-colors"
            >
              <option value="NM">NM</option>
              <option value="LP">LP</option>
              <option value="MP">MP</option>
              <option value="HP">HP</option>
              <option value="DMG">DMG</option>
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute right-1 h-3 w-3 text-slate-400 opacity-0 group-hover/sel:opacity-100 group-focus-within/sel:opacity-100 transition-opacity"
            />
          </div>
        ),
      },
      {
        id: 'slot',
        header: 'Location / Slot',
        className: '!px-2 max-w-[140px]',
        headerClassName: '!px-2',
        accessor: (item) => {
          const loc = workspace.storageLocations.find((l) => l.id === item.location_id);
          const pos = item.slot_position ?? parseSlotPositionFromCode(item.location_slot);
          return [
            loc?.name,
            loc?.prefix,
            item.location_slot,
            item.internal_sku,
            pos != null ? `#${String(pos).padStart(3, '0')}` : null,
          ]
            .filter(Boolean)
            .join(' ');
        },
        sortType: 'slot',
        render: (item) => {
          const loc = workspace.storageLocations.find((l) => l.id === item.location_id);
          const primaryLabel = formatInventorySlotLabel(item, loc);
          const lots = lotsByPrimaryId.get(item.id);
          const cardKey = getInventoryGroupKey(item);
          const extraLocs = (locationsByCardKey.get(cardKey) ?? []).filter(
            (entry) => entry.itemId !== item.id && entry.label !== primaryLabel,
          );
          const allSameLoc =
            Boolean(lots && lots.length > 1) && extraLocs.length === 0 && (loc || item.location_slot);
          const displayLabel = allSameLoc ? `${primaryLabel} (×${item.quantity})` : primaryLabel;
          return (
            <div className="space-y-1 whitespace-nowrap">
              <div className="flex items-center gap-1">
                <span
                  title={loc ? `${loc.name} (${loc.prefix})` : displayLabel}
                  className={`inline-flex max-w-[140px] truncate items-center rounded-md border px-1.5 py-0.5 text-xs font-medium tabular-nums ${
                    loc || item.location_slot
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : 'border-slate-200/70 bg-white text-slate-400'
                  }`}
                >
                  {displayLabel}
                </span>
                {item.internal_sku && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-slate-600">
                    {item.internal_sku}
                  </span>
                )}
              </div>
              {extraLocs.map((extra) => (
                <div key={extra.itemId}>
                  <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600">
                    {extra.label}
                  </span>
                </div>
              ))}
            </div>
          );
        },
      },
      {
        id: 'game',
        header: 'Game',
        defaultVisible: false,
        accessor: (item) => item.category,
        render: (item) => (
          <select
            aria-label={`Game for ${item.title}`}
            value={item.category}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const nextGame = e.target.value;
              void onUpdateInventoryItem({...item, category: nextGame}).then(() =>
                flashSaved(`${item.id}:game`, 'Game updated', `${item.title} → ${nextGame}`),
              );
            }}
            className="rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-200 hover:bg-slate-50 focus:border-emerald-600 focus:bg-white focus:outline-none cursor-pointer transition-colors"
          >
            {Array.from(new Set([...categories, item.category])).map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        ),
      },
      {
        id: 'language',
        header: 'Language',
        defaultVisible: false,
        accessor: (item) => normalizeLanguage(item.language ?? 'EN'),
        sortValue: (item) => normalizeLanguage(item.language ?? 'EN'),
        render: (item) => {
          const lang = normalizeLanguage(item.language ?? 'EN');
          const uncertain = lang === 'UNKNOWN';
          return (
            <select
              aria-label={`Language for ${item.title}`}
              value={lang}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const nextLang = normalizeLanguage(e.target.value);
                void onUpdateInventoryItem({...item, language: nextLang}).then(() =>
                  flashSaved(`${item.id}:lang`, 'Language updated', `${item.title} → ${nextLang}`),
                );
              }}
              className={`rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-xs font-medium hover:border-slate-200 hover:bg-slate-50 focus:border-emerald-600 focus:bg-white focus:outline-none cursor-pointer transition-colors ${
                uncertain ? 'text-amber-700 font-semibold' : 'text-slate-700'
              }`}
            >
              {CARD_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.value}
                </option>
              ))}
            </select>
          );
        },
      },
      {
        id: 'year',
        header: 'Year',
        defaultVisible: false,
        sortValue: (item) => extractCardMetadata(item).year ?? 0,
        sortType: 'number',
        align: 'right',
        render: (item) => (
          <span className="text-xs font-medium tabular-nums text-slate-700 whitespace-nowrap">
            {extractCardMetadata(item).year ?? '—'}
          </span>
        ),
      },
      {
        id: 'age',
        header: 'Days in Stock',
        defaultVisible: false,
        sortValue: (item) => getDaysInInventory(item),
        sortType: 'number',
        align: 'right',
        render: (item) => {
          const days = getDaysInInventory(item);
          const isAging = days >= DEFAULT_AGING_DAYS_THRESHOLD && item.quantity > 0;
          return (
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs tabular-nums whitespace-nowrap ${
                isAging
                  ? 'border border-amber-200 bg-amber-50 font-semibold text-amber-800'
                  : 'text-slate-600'
              }`}
            >
              {days}d{isAging ? ' · Aging' : ''}
            </span>
          );
        },
      },
      {
        id: 'listings',
        header: 'Listings',
        defaultVisible: false,
        sortable: false,
        render: (item) => {
          const activeChannels = activeListingsByItemId.get(item.id) ?? [];
          if (activeChannels.length === 0) {
            return (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onOpenCreateListing) {
                    onOpenCreateListing(item);
                  } else {
                    onNavigate?.('listings');
                  }
                }}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-800 motion-safe:transition-colors whitespace-nowrap"
              >
                <Plus className="h-3 w-3" />
                <span>List</span>
              </button>
            );
          }

          return (
            <div className="flex flex-wrap items-center gap-1">
              {activeChannels.map((platform) => (
                <MarketplaceChannelBadge
                  key={platform}
                  platform={platform}
                  title={`Listed on ${platform} · Click to view`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate?.('listings');
                  }}
                />
              ))}
            </div>
          );
        },
      },
      {
        id: 'market_price',
        header: 'Market Price',
        className: '!px-2',
        headerClassName: '!px-2',
        sortValue: (item) => getDisplayMarketPrice(item, currencyCtx).amount ?? -1,
        sortType: 'number',
        align: 'right',
        render: (item) => {
          const market = getDisplayMarketPrice(item, currencyCtx);
          const meta = extractCardMetadata(item);
          const isItemListed =
            (activeListingsByItemId.get(item.id)?.length ?? 0) > 0 ||
            item.status === 'listed';
          return (
            <MarketPriceCell
              amount={market.amount}
              currency={currency}
              usdFormatted={market.usdFormatted}
              showUsdSubLabel={market.showUsdSubLabel}
              retailPrice={isItemListed ? item.list_price : null}
              priceUpdatedAt={item.price_updated_at ?? item.updated_at}
              sourceTooltip={meta.marketAgeTooltip}
              onNeedsPriceClick={() => {
                const input = priceInputRefs.current[item.id];
                input?.focus();
                input?.select();
              }}
            />
          );
        },
      },
      {
        id: 'list_price',
        header: 'List Price',
        className: '!px-2',
        headerClassName: '!px-2',
        sortValue: (item: InventoryItem) => item.list_price,
        sortType: 'number' as const,
        align: 'right' as const,
        render: (item: InventoryItem) => {
          const isItemListed =
            (activeListingsByItemId.get(item.id)?.length ?? 0) > 0 ||
            item.status === 'listed';
          if (!isItemListed) {
            return (
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 whitespace-nowrap">
                Unlisted
              </span>
            );
          }
          return (
            <div className="inline-flex flex-col items-end gap-0.5">
              <div className="inline-flex items-center justify-end gap-1.5">
                <InlineSavedCheck visible={Boolean(savedIndicators[`${item.id}:price`])} label="" />
                {item.manual_price_override && (
                  <span
                    title="Price Locked — automatic price rules will not overwrite your manual price"
                    className="inline-flex items-center text-emerald-700"
                  >
                    <Lock className="h-3.5 w-3.5" />
                  </span>
                )}
                <CommitNumberInput
                  inputRef={(el) => {
                    priceInputRefs.current[item.id] = el;
                  }}
                  step="0.01"
                  min={0}
                  blankWhenZero
                  placeholder="—"
                  value={item.list_price}
                  onFocus={() => setFocusedPriceItemId(item.id)}
                  onBlur={() =>
                    window.setTimeout(() => {
                      setFocusedPriceItemId((curr) => (curr === item.id ? null : curr));
                    }, 150)
                  }
                  onCommit={(nextPrice) => {
                    const guard = evaluatePriceGuard(
                      {
                        id: item.id,
                        category: item.category,
                        title: item.title,
                        set_name: item.set_name,
                        card_number: item.card_number,
                        price: nextPrice,
                        market_price: item.market_price,
                      },
                      workspace.inventoryItems,
                      DEFAULT_PRICE_VARIANCE_THRESHOLD,
                    );
                    void onUpdateInventoryItem({
                      ...item,
                      list_price: nextPrice,
                      manual_price_override: true,
                    }).then(() => {
                      if (guard) {
                        pushToast({
                          tone: 'warning',
                          title: 'Price Guard Warning',
                          description: `${item.title}: ${guard.message}`,
                        });
                      } else {
                        flashSaved(
                          `${item.id}:price`,
                          'Price locked & saved',
                          `${item.title} set to ${formatMoney(nextPrice, currency)}.`,
                        );
                      }
                    });
                  }}
                  inputMode="decimal"
                  className="h-8 w-24 min-w-[88px] rounded-lg border border-slate-200 bg-white px-2 text-right text-base sm:text-sm tabular-nums font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  aria-label={`List price for ${item.title}`}
                />
              </div>
              <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                {renderRepricingRuleHint(item)}
                {!splitPriceCost && (
                  <span className="text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                    Cost: {formatMoney(item.cost_basis, currency) ?? '—'}
                  </span>
                )}
              </div>
              {focusedPriceItemId === item.id && (
                <InlineBulkApplyFooter
                  selectedCount={selectedIdsList.length}
                  filteredCount={latestFilteredInvRef.current.length}
                  onApplySelected={() =>
                    requestInlineBulkApply(
                      'list_price',
                      String(priceInputRefs.current[item.id]?.value || item.list_price),
                      'selected',
                    )
                  }
                  onApplyAllFiltered={() =>
                    requestInlineBulkApply(
                      'list_price',
                      String(priceInputRefs.current[item.id]?.value || item.list_price),
                      'all_filtered',
                    )
                  }
                />
              )}
            </div>
          );
        },
      },
    ];

    const activeItemsCount = workspace.inventoryItems.filter((i) => !i.deleted_at).length;
    const totalInventoryCount = workspace.inventoryTotalCount ?? activeItemsCount;
    const hasMoreInventory = totalInventoryCount > activeItemsCount;

    return (
      <div className="space-y-4">
        <PageHeaderCard className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900">Shop Inventory</h2>
            <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
              Search, customize columns, edit quantities or prices inline, and publish directly to your storefronts.
            </p>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:justify-end">
            {onOpenBundleBuilder && selectedIdsList.length < 2 && (
              <button
                type="button"
                onClick={() =>
                  onOpenBundleBuilder(
                    selectedIdsList.length > 0 ? selectedIdsList : undefined,
                  )
                }
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
              >
                <Layers className="h-3.5 w-3.5 text-emerald-600" />
                <span>Lot Builder</span>
              </button>
            )}
            {onOpenPublicBinder && (
              <button
                type="button"
                onClick={onOpenPublicBinder}
                className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 whitespace-nowrap motion-safe:transition-colors"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>Share Trade Binder</span>
              </button>
            )}
            <div ref={csvMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setCsvMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={csvMenuOpen}
                className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
              >
                <Download className="h-3.5 w-3.5 text-slate-500" />
                <span>Import / Export</span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>
              {csvMenuOpen && (
                <div
                  role="menu"
                  aria-label="Import and export CSV actions"
                  className="absolute right-0 top-full z-40 mt-1.5 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCsvMenuOpen(false);
                      onNavigate?.('csv_center', {tab: 'import'});
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Upload className="h-3.5 w-3.5 text-slate-500" />
                    <span>Import CSV (CSV Hub)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCsvMenuOpen(false);
                      setExportModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCsvMenuOpen(false);
                      setTcgPricingModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-700" />
                    <span>Export TCGplayer Pricing CSV</span>
                  </button>
                </div>
              )}
            </div>
            <div ref={tipPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => setTipPopoverOpen((prev) => !prev)}
                aria-label="Inventory editing tips"
                aria-expanded={tipPopoverOpen}
                title="Inventory editing tips"
                className="inline-flex h-[44px] w-[44px] md:h-[38px] md:w-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 motion-safe:transition-colors"
              >
                <HelpCircle className="h-4 w-4" />
              </button>
              {tipPopoverOpen && (
                <div
                  role="dialog"
                  aria-label="Inventory editing tips"
                  className="absolute right-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-600 shadow-lg"
                >
                  Tip: Check rows or click any cost, price, condition, finish, or location cell to bulk apply. Shift+Click checkboxes to select a range.
                </div>
              )}
            </div>
          </div>
        </PageHeaderCard>
        <InventoryQuotaBanner
          billing={resolveWorkspaceBillingRecord(workspace)}
          currentInventoryCount={totalInventoryCount}
          compact
          onUpgradePlan={onNavigate ? () => onNavigate('pricing') : undefined}
        />
        {hasMoreInventory && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 text-xs shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)]">
            <span className="font-medium text-slate-700 tabular-nums">
              Showing <strong className="font-bold text-slate-900">{activeItemsCount.toLocaleString()}</strong> of{' '}
              <strong className="font-bold text-slate-900">{totalInventoryCount.toLocaleString()}</strong> items
            </span>
            {onLoadMoreInventory && (
              <button
                type="button"
                disabled={loadingMoreInventory}
                onClick={() => void onLoadMoreInventory()}
                className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
              >
                {loadingMoreInventory ? 'Loading more…' : 'Load More'}
              </button>
            )}
          </div>
        )}
        {/* Compact KPI Strip above Inventory Table */}
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3.5">
          <button
            type="button"
            onClick={() => setQuickFilter('all')}
            className="group text-left rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:border-emerald-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                <Boxes className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Total Cards</span>
            </div>
            <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900">
              {inventoryKpis.totalCopies.toLocaleString('en-US')}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {inventoryKpis.totalTitles.toLocaleString('en-US')} unique titles
            </div>
          </button>

          <button
            type="button"
            onClick={() => setQuickFilter('all')}
            className="group text-left rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:border-emerald-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <TrendingUp className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Est. Market Value</span>
            </div>
            <div className="mt-2.5 text-2xl font-bold tabular-nums text-emerald-700">
              {formatMoney(inventoryKpis.totalMarketValue, currency)}
            </div>
            <div className="mt-0.5 text-xs text-slate-500">Latest cached &amp; catalog prices</div>
          </button>

          <button
            type="button"
            onClick={() => setQuickFilter('needs_price')}
            className={`group text-left rounded-2xl border bg-white p-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200 ${
              quickFilter === 'needs_price' ? 'border-amber-300 ring-1 ring-amber-200' : 'border-slate-200/80'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                <Layers className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Retail Value</span>
            </div>
            <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900">
              {formatMoney(inventoryKpis.totalRetailValue, currency)}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
              {inventoryKpis.unpricedCount > 0
                ? `${inventoryKpis.unpricedCount} unpriced · Click to price`
                : 'Total in-stock retail value'}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setQuickFilter((prev) => (prev === 'unlisted' ? 'listed' : 'unlisted'))
            }
            className={`group text-left rounded-2xl border bg-white p-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200 ${
              quickFilter === 'unlisted' || quickFilter === 'listed'
                ? 'border-indigo-300 ring-1 ring-indigo-200'
                : 'border-slate-200/80'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <Tag className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Listed / Unlisted</span>
            </div>
            <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900">
              {inventoryKpis.listedCards} / {inventoryKpis.unlistedCards}
            </div>
            <div className="mt-0.5 text-xs text-slate-500">Click to spot unlisted cards</div>
          </button>
        </div>

        <DataTable
          rows={groupedInventory}
          columns={invColumns}
          renderMobileCard={(item) => {
            const {meta, displayCode} = resolveItemSetDisplay(item);
            const loc =
              workspace.storageLocations.find((l) => l.id === item.location_id) ?? null;
            const isListed =
              (activeListingsByItemId.get(item.id)?.length ?? 0) > 0 ||
              item.status === 'listed';
            return (
              <CompactInventoryCard
                item={item}
                location={loc}
                currencyCtx={currencyCtx}
                thumbnailSrc={resolveItemThumbUrl(item)}
                catalogImageUrl={item.catalog_image_url}
                scanImageUrl={
                  item.scan_image_url ||
                  scanImageByInventoryId.get(item.id) ||
                  signedThumbUrls[item.id] ||
                  null
                }
                watermarkedImageUrl={item.watermarked_image_url}
                listingImageUrl={item.image_url}
                listingImageSource={item.listing_image_source}
                listPrice={item.list_price}
                marketPrice={item.market_price}
                photoSourceThreshold={workspace.organization.settings?.photoSourceThreshold ?? 20}
                watermarkEnabled={workspace.organization.settings?.watermarkEnabled ?? false}
                setCode={displayCode ?? meta.setCode}
                cardNumber={getInventoryCollectorNumber(item)}
                rarity={meta.rarity}
                listed={isListed}
                imageSourceLabel={
                  (item.scan_image_url || scanImageByInventoryId.get(item.id)) &&
                  item.catalog_image_url
                    ? item.listing_image_source === 'scan'
                      ? 'My Photo'
                      : item.listing_image_source === 'catalog'
                        ? 'Catalog'
                        : 'Auto'
                    : null
                }
                onEdit={() => openMobileEdit(item)}
              />
            );
          }}
          expandedRowIds={expandedGroupIds}
          renderExpandedRow={(item) => {
            if (item.item_type === 'lot') {
              const components = getLotComponentsForItem(workspace, item.id);
              return (
                <div className="space-y-1.5 py-1 pl-8 pr-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                      Lot Contents ({item.lot_card_count ?? components.reduce((sum, c) => sum + c.quantity, 0)} cards)
                    </div>
                    {onBreakUpLot && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setBreakUpTarget(item);
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Break Up Lot
                      </button>
                    )}
                  </div>
                  {components.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                      Quick bulk lot · {item.lot_card_count ?? 0} uncatalogued cards. Breaking up this lot removes it from inventory without restoring single-card stock.
                    </div>
                  ) : (
                    <div className="grid gap-1.5">
                      {components.map((component) => (
                        <div
                          key={component.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-semibold tabular-nums text-emerald-800">
                              {component.quantity}x
                            </span>
                            <span className="truncate font-medium text-slate-800">
                              {component.card_name_snapshot || component.component_sku || 'Card'}
                            </span>
                            <span className="truncate text-slate-500">
                              {[component.set_name_snapshot, component.condition_snapshot].filter(Boolean).join(' · ')}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-600">
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium">
                              {component.location_name || 'Unassigned'}
                              {component.location_slot ? ` · ${component.location_slot}` : ''}
                            </span>
                            {component.unit_market_price_snapshot != null && (
                              <span className="tabular-nums">{formatMoney(component.unit_market_price_snapshot, currency)} ea</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            }
            const lots = lotsByPrimaryId.get(item.id);
            if (!lots || lots.length <= 1) return null;
            return (
              <div className="space-y-1.5 py-1 pl-8 pr-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Intake Lots ({lots.length})
                </div>
                <div className="grid gap-1.5">
                  {lots.map((lot) => {
                    const loc = workspace.storageLocations.find((l) => l.id === lot.location_id);
                    const slotLabel = formatInventorySlotLabel(lot, loc);
                    return (
                      <div
                        key={lot.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium tabular-nums text-slate-700">
                            {slotLabel}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">{lot.sku}</span>
                          {lot.notes && (
                            <span className="truncate text-slate-500">{lot.notes}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 tabular-nums text-slate-700">
                          <label className="inline-flex items-center gap-1">
                            <span className="text-slate-500">Qty:</span>
                            <CommitNumberInput
                              integer
                              min={0}
                              value={lot.quantity}
                              onCommit={(nextQty) => {
                                const safeQty = Math.max(0, nextQty);
                                void onUpdateInventoryItem({
                                  ...lot,
                                  quantity: safeQty,
                                  status:
                                    safeQty === 0
                                      ? 'sold_out'
                                      : lot.status === 'sold_out'
                                        ? 'in_stock'
                                        : lot.status,
                                }).then(() =>
                                  flashSaved(
                                    `${lot.id}:qty`,
                                    'Lot quantity saved',
                                    `${lot.title} (${slotLabel}) → ${safeQty}`,
                                  ),
                                );
                              }}
                              aria-label={`Lot quantity for ${lot.title} (${slotLabel})`}
                              inputMode="numeric"
                              className="h-8 w-24 min-w-[88px] rounded border border-slate-200 bg-white px-2 text-right text-base sm:text-sm font-semibold text-slate-900 hover:border-slate-300 focus:border-emerald-600 focus:outline-none"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1">
                            <span className="text-slate-500">Cost:</span>
                            <CommitNumberInput
                              step="0.01"
                              min={0}
                              value={lot.cost_basis}
                              onCommit={(nextCost) => {
                                void onUpdateInventoryItem({
                                  ...lot,
                                  cost_basis: nextCost,
                                }).then(() =>
                                  flashSaved(
                                    `${lot.id}:cost`,
                                    'Lot cost saved',
                                    `${lot.title} (${slotLabel}) → ${formatMoney(nextCost, currency)}`,
                                  ),
                                );
                              }}
                              aria-label={`Lot cost for ${lot.title} (${slotLabel})`}
                              inputMode="decimal"
                              className="h-8 w-24 min-w-[88px] rounded border border-slate-200 bg-white px-2 text-right text-base sm:text-sm font-medium text-slate-700 hover:border-slate-300 focus:border-emerald-600 focus:outline-none"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1">
                            <span className="text-slate-500">List:</span>
                            <CommitNumberInput
                              step="0.01"
                              min={0}
                              value={lot.list_price}
                              onCommit={(nextPrice) => {
                                void onUpdateInventoryItem({
                                  ...lot,
                                  list_price: nextPrice,
                                  manual_price_override: true,
                                }).then(() =>
                                  flashSaved(
                                    `${lot.id}:price`,
                                    'Lot price saved',
                                    `${lot.title} (${slotLabel}) → ${formatMoney(nextPrice, currency)}`,
                                  ),
                                );
                              }}
                              aria-label={`Lot list price for ${lot.title} (${slotLabel})`}
                              inputMode="decimal"
                              className="h-8 w-24 min-w-[88px] rounded border border-slate-200 bg-white px-2 text-right text-base sm:text-sm font-semibold text-slate-900 hover:border-slate-300 focus:border-emerald-600 focus:outline-none"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }}
          storageKey="deckledger_inventory_table_v2"
          onDensityChange={setTableDensity}
          flashedRowId={flashedRowId}
          columnMenuExtra={
            <label className="flex min-h-[36px] items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
              <span>Split Retail &amp; Cost</span>
              <input
                type="checkbox"
                checked={splitPriceCost}
                onChange={(e) => toggleSplitPriceCost(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
            </label>
          }
          onResetColumns={() => toggleSplitPriceCost(false)}
          filterLayout="sidebar"
          defaultSideFiltersCollapsed
          selection={{
            selectedIds: selectedInvIds,
            onChangeSelectedIds: setSelectedInvIds,
          }}
          externalActiveFilterCount={(quickFilter !== 'all' ? 1 : 0) + (batchFilter ? 1 : 0)}
          sidebarQuickFilters={
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Status
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    {id: 'all', label: 'All'},
                    {id: 'listed', label: 'Listed'},
                    {id: 'unlisted', label: 'Unlisted'},
                    {id: 'needs_price', label: 'Needs Price'},
                    {id: 'aging_90', label: 'Aging 90d+'},
                    {id: 'low_value_bulk', label: 'Low-value bulk (<$1)'},
                    {id: 'price_alert', label: 'Price Alerts'},
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setQuickFilter(chip.id)}
                    className={`inline-flex min-h-[30px] items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap motion-safe:transition-colors ${
                      quickFilter === chip.id
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          }
          renderBulkBar={({filteredRows, totalFilteredCount}) => {
            latestFilteredInvRef.current = filteredRows;
            return (
              <BulkEditBar
                selectedCount={selectedIdsList.length}
                filteredCount={totalFilteredCount}
                locations={workspace.storageLocations}
                currencySymbol={currency === 'CAD' ? 'CA$' : currency === 'EUR' ? '€' : '$'}
                open={bulkEditOpen}
                hideWhenEmpty
                onToggleOpen={() => setBulkEditOpen((prev) => !prev)}
                onClearSelection={() => {
                  setSelectedInvIds({});
                  setBulkEditOpen(false);
                }}
                onDeleteSelected={() => {
                  const ids = filteredRows
                    .filter((i) => selectedInvIds[i.id])
                    .map((i) => i.id);
                  if (ids.length === 0) return;
                  setDeleteConfirmTarget({
                    ids,
                    title:
                      ids.length === 1
                        ? filteredRows.find((i) => i.id === ids[0])?.title ?? '1 card'
                        : `${ids.length} selected cards`,
                  });
                }}
                busy={bulkBusy}
                onApply={(payload) => handleBulkApplyInventory(payload, filteredRows)}
                onSetPhotoSource={(source) =>
                  void handleBulkSetPhotoSource(source, filteredRows)
                }
                onCreateLot={
                  selectedIdsList.length >= 2 && onOpenBundleBuilder
                    ? () => onOpenBundleBuilder(selectedIdsList)
                    : undefined
                }
                onBulkList={
                  onOpenBulkListing
                    ? () => {
                        const selected = workspace.inventoryItems.filter(
                          (i) => selectedInvIds[i.id],
                        );
                        if (selected.length > 0) onOpenBulkListing(selected);
                      }
                    : undefined
                }
              />
            );
          }}
          getRowId={(item) => item.id}
          searchPlaceholder="Search cards, SKU, set, or slot..."
          filters={invFilters}
          initialFilterValues={initialInventoryFilters}
          hasExternalFilter={quickFilter !== 'all' || Boolean(batchFilter)}
          onClearExternalFilters={() => {
            setQuickFilter('all');
            setBatchFilter(null);
          }}
          initialSort={{columnId: 'slot', direction: 'asc'}}
          defaultDensity="comfortable"
          defaultPageSize={25}
          emptyTitle="No cards in inventory yet"
          emptyHint="Scan a stack of singles or add your first card manually to start tracking shelf slots and market prices."
          emptySearchTitle="No cards match these filters"
          emptySearchDescription="Try clearing a filter or quick chip above to see all cards in your shop."
          emptyAction={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('scanning')}
                  className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <ScanLine className="h-3.5 w-3.5" />
                  <span>Start Scanning</span>
                </button>
              )}
              {onOpenBundleBuilder && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenBundleBuilder(
                      selectedIdsList.length > 0 ? selectedIdsList : undefined,
                    )
                  }
                  className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Layers className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {selectedIdsList.length > 0
                      ? `Build Lot (${selectedIdsList.length})`
                      : 'Build Lot'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenAddModal}
                className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Card</span>
              </button>
            </div>
          }
          emptyFooter={
            onNavigate ? (
              <button
                type="button"
                onClick={() => onNavigate('csv_center', {tab: 'import'})}
                className="text-xs font-semibold text-emerald-700 hover:underline"
              >
                Switching from SortSwift, TCG Automate, or CardUploader? Import your CSV →
              </button>
            ) : undefined
          }
        />

        <BulkConfirmModal
          open={Boolean(inlineConfirmState)}
          fieldLabel={
            inlineConfirmState ? BULK_FIELD_LABELS[inlineConfirmState.payload.field] : ''
          }
          valuePreview={
            inlineConfirmState
              ? formatBulkValuePreview(
                  inlineConfirmState.payload.field,
                  inlineConfirmState.payload.value,
                  inlineConfirmState.payload.pricingMode,
                  currency === 'CAD' ? 'CA$' : currency === 'EUR' ? '€' : '$',
                  workspace.storageLocations,
                )
              : ''
          }
          rowCount={inlineConfirmState?.targetRows.length ?? 0}
          busy={bulkBusy}
          onCancel={() => setInlineConfirmState(null)}
          onConfirm={() => {
            if (!inlineConfirmState) return;
            const {payload} = inlineConfirmState;
            setInlineConfirmState(null);
            void handleBulkApplyInventory(payload, latestFilteredInvRef.current);
          }}
        />

        <CardImageLightboxModal
          target={lightboxTarget}
          onClose={() => setLightboxTarget(null)}
        />

        {mobileEditItem && (
          <Modal
            mobileSheet
            onClose={() => {
              if (!mobileEditBusy) {
                setMobileEditItemId(null);
                setMobileDeleteConfirm(false);
              }
            }}
            title="Edit inventory card"
            subtitle={getInventoryCardName(mobileEditItem)}
            maxWidth="max-w-xl"
            footer={
              mobileDeleteConfirm ? (
                <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-xs font-medium text-red-700">
                    This removes the card from inventory. This cannot be undone.
                  </span>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
                    <button
                      type="button"
                      disabled={mobileEditBusy}
                      onClick={() => setMobileDeleteConfirm(false)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Keep Card
                    </button>
                    <button
                      type="button"
                      disabled={mobileEditBusy}
                      onClick={() => void handleMobileEditDelete()}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                      {mobileEditBusy ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    disabled={mobileEditBusy}
                    onClick={() => setMobileDeleteConfirm(true)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 sm:mr-auto"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Card
                  </button>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
                    <button
                      type="button"
                      disabled={mobileEditBusy}
                      onClick={() => {
                        setMobileEditItemId(null);
                        setMobileDeleteConfirm(false);
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={mobileEditBusy}
                      onClick={() => void handleMobileEditSave()}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {mobileEditBusy ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              )
            }
          >
            <div className="space-y-4">
              {mobileEditError && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {mobileEditError}
                </div>
              )}
              <Field label="Card title" htmlFor="mobile-inv-title" required>
                <Input
                  id="mobile-inv-title"
                  value={mobileEditDraft.title}
                  onChange={(e) =>
                    setMobileEditDraft((prev) => ({...prev, title: e.target.value}))
                  }
                  autoComplete="off"
                />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Set name" htmlFor="mobile-inv-set">
                  <Input
                    id="mobile-inv-set"
                    value={mobileEditDraft.set_name}
                    onChange={(e) =>
                      setMobileEditDraft((prev) => ({...prev, set_name: e.target.value}))
                    }
                    autoComplete="off"
                  />
                </Field>
                <Field label="Card number" htmlFor="mobile-inv-number">
                  <Input
                    id="mobile-inv-number"
                    value={mobileEditDraft.card_number}
                    onChange={(e) =>
                      setMobileEditDraft((prev) => ({...prev, card_number: e.target.value}))
                    }
                    autoComplete="off"
                  />
                </Field>
                <div>
                  <span className="block text-xs font-medium text-slate-700" id="mobile-inv-qty-label">
                    Quantity
                  </span>
                  <div className="mt-1 flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      onClick={() =>
                        setMobileEditDraft((prev) => ({
                          ...prev,
                          quantity: String(Math.max(0, Math.floor(Number(prev.quantity) || 0) - 1)),
                        }))
                      }
                      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <Input
                      id="mobile-inv-qty"
                      aria-labelledby="mobile-inv-qty-label"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      numeric
                      value={mobileEditDraft.quantity}
                      onChange={(e) =>
                        setMobileEditDraft((prev) => ({...prev, quantity: e.target.value}))
                      }
                      className="text-center"
                    />
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      onClick={() =>
                        setMobileEditDraft((prev) => ({
                          ...prev,
                          quantity: String(Math.max(0, Math.floor(Number(prev.quantity) || 0) + 1)),
                        }))
                      }
                      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="mobile-inv-price"
                    className="block text-xs font-medium text-slate-700"
                  >
                    List price ({currency})
                  </label>
                  <div className="relative mt-1">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-semibold text-slate-500">
                      {currency === 'CAD' ? 'CA$' : currency === 'EUR' ? '€' : '$'}
                    </span>
                    <Input
                      id="mobile-inv-price"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      numeric
                      value={mobileEditDraft.list_price}
                      onChange={(e) =>
                        setMobileEditDraft((prev) => ({...prev, list_price: e.target.value}))
                      }
                      className="pl-10"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Price source:{' '}
                    <span className="font-semibold text-slate-700">
                      {mobileEditItem && !mobileEditDraft.manual_price_override
                        ? (resolveItemRuleName(mobileEditItem) ?? 'Manual Price')
                        : 'Manual Price'}
                    </span>
                    . Set to 0 to show Unlisted.
                  </p>
                  <label className="mt-2 flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      checked={mobileEditDraft.manual_price_override}
                      onChange={(e) =>
                        setMobileEditDraft((prev) => ({
                          ...prev,
                          manual_price_override: e.target.checked,
                        }))
                      }
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-slate-800">Price Locked</span>
                      <span className="block text-[11px] text-slate-500">
                        Automatic price rules will not overwrite this price.
                      </span>
                    </span>
                  </label>
                </div>
                <Field label="Condition" htmlFor="mobile-inv-condition">
                  <Select
                    id="mobile-inv-condition"
                    value={mobileEditDraft.condition}
                    onChange={(e) =>
                      setMobileEditDraft((prev) => ({...prev, condition: e.target.value}))
                    }
                  >
                    {Array.from(
                      new Set([
                        'NM',
                        'LP',
                        'MP',
                        'HP',
                        'DMG',
                        mobileEditItem.condition,
                        ...conditionOptions.map((o) => o.value),
                      ].filter(Boolean)),
                    ).map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Finish" htmlFor="mobile-inv-finish">
                  <Select
                    id="mobile-inv-finish"
                    value={mobileEditDraft.finish}
                    onChange={(e) =>
                      setMobileEditDraft((prev) => ({...prev, finish: e.target.value}))
                    }
                  >
                    {Array.from(
                      new Set([
                        ...normalizeFinish(mobileEditItem.finish || 'normal') === 'normal'
                          ? ['normal']
                          : [],
                        ...NORMALIZED_FINISH_OPTIONS,
                        normalizeFinish(mobileEditItem.finish || 'normal'),
                      ]),
                    ).map((value) => (
                      <option key={value} value={value}>
                        {value === 'normal'
                          ? 'Non-Foil'
                          : FINISH_LABELS[value as keyof typeof FINISH_LABELS] ?? value}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Location" htmlFor="mobile-inv-location">
                  <Select
                    id="mobile-inv-location"
                    value={mobileEditDraft.location_id}
                    onChange={(e) =>
                      setMobileEditDraft((prev) => ({...prev, location_id: e.target.value}))
                    }
                  >
                    <option value="">Unassigned</option>
                    {workspace.storageLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Slot" htmlFor="mobile-inv-slot">
                  <Input
                    id="mobile-inv-slot"
                    value={mobileEditDraft.location_slot}
                    onChange={(e) =>
                      setMobileEditDraft((prev) => ({...prev, location_slot: e.target.value}))
                    }
                    placeholder="e.g. A-001"
                    autoComplete="off"
                  />
                </Field>
                <div className="sm:col-span-2">
                  <span className="block text-xs font-medium text-slate-700">Listing photo source</span>
                  <div className="mt-1 grid grid-cols-3 gap-1.5">
                    {(
                      [
                        {id: 'scan', label: 'My Photo'},
                        {id: 'catalog', label: 'Catalog'},
                        {id: 'auto', label: 'Auto'},
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setMobileEditDraft((prev) => ({
                            ...prev,
                            listing_image_source: opt.id,
                          }))
                        }
                        className={`min-h-[44px] rounded-xl border px-2 text-xs font-semibold ${
                          mobileEditDraft.listing_image_source === opt.id
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </Modal>
        )}

        {/* Delete Inventory Confirmation Modal */}
        {deleteConfirmTarget && (
          <div
            ref={deleteDialogRef}
            tabIndex={-1}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] outline-none"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-inventory-title"
            onClick={() => !deleteBusy && setDeleteConfirmTarget(null)}
          >
            <div
              className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-200">
                    <Trash2 className="h-5 w-5" />
                  </span>
                  <div>
                    <h3
                      id="delete-inventory-title"
                      className="text-base font-bold text-slate-900"
                    >
                      Remove from inventory?
                    </h3>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      This cannot be undone. Do you still wish to delete{' '}
                      <strong>{deleteConfirmTarget.title}</strong> from inventory?
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setDeleteConfirmTarget(null)}
                  aria-label="Close confirmation"
                  className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setDeleteConfirmTarget(null)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={async () => {
                    const ids = deleteConfirmTarget.ids;
                    const label = deleteConfirmTarget.title;
                    setDeleteBusy(true);
                    try {
                      if (ids.length === 1) {
                        await onDeleteInventoryItem(ids[0]);
                      } else if (onBulkDeleteInventoryItems) {
                        await onBulkDeleteInventoryItems(ids);
                      } else {
                        await Promise.all(ids.map((id) => onDeleteInventoryItem(id)));
                      }
                      setSelectedInvIds((prev) => {
                        const next = {...prev};
                        for (const id of ids) delete next[id];
                        return next;
                      });
                      setDeleteConfirmTarget(null);
                      pushToast({
                        tone: 'info',
                        title: `Deleted ${label} from inventory`,
                      });
                    } catch (err) {
                      pushToast({
                        tone: 'error',
                        title: 'Could not delete from inventory',
                        description:
                          err instanceof Error ? err.message : 'Unexpected error',
                      });
                    } finally {
                      setDeleteBusy(false);
                    }
                  }}
                  className="min-h-[44px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deleteBusy
                    ? 'Deleting...'
                    : `Delete from Inventory (${deleteConfirmTarget.ids.length})`}
                </button>
              </div>
            </div>
          </div>
        )}

        {breakUpTarget && (
          <Modal
            onClose={() => {
              if (!breakUpBusy) setBreakUpTarget(null);
            }}
            title="Break up lot?"
            subtitle={breakUpTarget.title}
            maxWidth="max-w-md"
            footer={
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <button
                  type="button"
                  disabled={breakUpBusy}
                  onClick={() => setBreakUpTarget(null)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={breakUpBusy}
                  onClick={async () => {
                    if (!breakUpTarget || !onBreakUpLot) return;
                    setBreakUpBusy(true);
                    try {
                      await onBreakUpLot(breakUpTarget);
                      setBreakUpTarget(null);
                    } catch {
                      // App surfaces the error toast; keep the dialog open.
                    } finally {
                      setBreakUpBusy(false);
                    }
                  }}
                  className="min-h-[44px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {breakUpBusy ? 'Breaking up...' : 'Break Up Lot'}
                </button>
              </div>
            }
          >
            <p className="text-xs leading-relaxed text-slate-600">
              This returns every card in this lot back to its original single-card quantity and removes the lot item. If the lot is listed, end or archive the listing first.
            </p>
          </Modal>
        )}

        {/* Marketplace CSV Export Modal */}
        {exportModalOpen && (
          <div
            ref={exportDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Marketplace Spreadsheet Export"
            onClick={(e) => {
              if (e.target === e.currentTarget) setExportModalOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto outline-none"
          >
            <div className="animate-modal-in w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-lg">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Marketplace Spreadsheet Export</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ready-to-upload CSV formatted for TCGplayer Mass Update or Mana Pool with clean two-decimal prices.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExportModalOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                  aria-label="Close export modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Spreadsheet Format
                  </label>
                  <select
                    value={exportFormat}
                    onChange={(e) =>
                      setExportFormat(e.target.value as MarketplaceCsvExportFormat)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  >
                    <option value="tcgplayer_mass_update">TCGplayer Mass Update</option>
                    <option value="mana_pool_portal">Mana Pool (TCGplayer Portal · MTG Only)</option>
                    <option value="mana_pool_app">Mana Pool (TCGplayer App)</option>
                  </select>
                </div>

                {exportFormat !== 'mana_pool_app' && (
                  <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeProColumns}
                      onChange={(e) => setIncludeProColumns(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>
                      Include Pro Columns (
                      {exportFormat === 'tcgplayer_mass_update'
                        ? 'My Store Reserve Quantity, My Store Price'
                        : 'My Store Price'}
                      )
                    </span>
                  </label>
                )}

                {exportPreview.reminder && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900">
                    {exportPreview.reminder}
                  </div>
                )}

                {exportPreview.warnings.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 space-y-1 max-h-28 overflow-y-auto">
                    {exportPreview.warnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span>Preview ({exportPreview.rowCount} rows)</span>
                    <span className="font-mono-tabular">{exportPreview.filename}</span>
                  </div>
                  <pre className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs font-mono-tabular text-slate-800 overflow-x-auto max-h-40">
                    {exportPreview.csvText.split('\r\n').slice(0, 8).join('\n')}
                  </pre>
                </div>

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setExportModalOpen(false)}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={exportPreview.rowCount === 0}
                    onClick={handleDownloadCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download CSV ({exportPreview.rowCount})</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TCGplayer Pricing -> Import to Staged Export Modal */}
        {tcgPricingModalOpen && (
          <div
            ref={tcgPricingDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="TCGplayer Pricing Export"
            onClick={(e) => {
              if (e.target === e.currentTarget) setTcgPricingModalOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto outline-none"
          >
            <div className="animate-modal-in w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-lg">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Export TCGplayer Pricing CSV (Import to Staged)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Keyed by TCGplayer ID with Add to Quantity deltas and validated prices (&gt;= $0.01).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTcgPricingModalOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                  aria-label="Close TCGplayer pricing export modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                {tcgPricingPreview.duplicateIds.length > 0 && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                    Duplicate TCGplayer ID(s) detected: {tcgPricingPreview.duplicateIds.join(', ')}. Resolve duplicates before exporting.
                  </div>
                )}

                {tcgPricingPreview.invalidPriceItems.length > 0 && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                    {tcgPricingPreview.invalidPriceItems.length} item(s) have a price below $0.01:{' '}
                    {tcgPricingPreview.invalidPriceItems.map((x) => x.item.title).join(', ')}.
                  </div>
                )}

                {tcgPricingPreview.invalidDeltaItems.length > 0 && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                    {tcgPricingPreview.invalidDeltaItems.length} item(s) have a non-integer Add to Quantity delta.
                  </div>
                )}

                {tcgPricingPreview.skippedMissingIdItems.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {tcgPricingPreview.skippedMissingIdItems.length} item(s) excluded because they are missing a TCGplayer ID.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setTcgPricingModalOpen(false);
                        onNavigate?.('orders');
                      }}
                      className="font-semibold text-amber-900 underline hover:text-amber-950"
                    >
                      Fix in Orders SKU Matcher
                    </button>
                  </div>
                )}

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-700">
                  {tcgPricingPreview.summary}
                </div>

                {workspace.inventoryItems.some((i) => Boolean(i.tcgplayer_id)) && (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {workspace.inventoryItems
                      .filter((i) => Boolean(i.tcgplayer_id))
                      .slice(0, 20)
                      .map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{item.title}</div>
                            <div className="text-slate-500">
                              ID: {item.tcgplayer_id} · Price: ${(item.list_price > 0 ? item.list_price : (item.market_price ?? 0)).toFixed(2)}
                            </div>
                          </div>
                          <label className="flex items-center gap-1.5 text-slate-600 shrink-0">
                            <span>Add to Qty</span>
                            <input
                              type="number"
                              inputMode="numeric"
                              step={1}
                              value={tcgPricingDeltas[item.id] ?? 0}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setTcgPricingDeltas((prev) => ({
                                  ...prev,
                                  [item.id]: Number.isNaN(val) ? 0 : val,
                                }));
                              }}
                              className="w-24 min-w-[88px] rounded border border-slate-300 bg-white px-2 py-1 text-right tabular-nums text-base sm:text-sm"
                            />
                          </label>
                        </div>
                      ))}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setTcgPricingModalOpen(false)}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={!tcgPricingPreview.canDownload}
                    onClick={handleDownloadTcgPricingCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Pricing CSV ({tcgPricingPreview.exportedCount})</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    );
  }

  if (view === 'locations') {
    return (
      <LocationsView
        workspace={workspace}
        initialOpenCreateDrawer={initialOpenNewLocation}
        onCreateDrawerPresetConsumed={onNewLocationPresetConsumed}
        onOpenLocationTransfer={onOpenLocationTransfer}
        onAllocateNextSlot={onAllocateNextSlot}
        onCreateLocation={onCreateLocation}
        onUpdateLocation={onUpdateLocation}
        onDeleteLocation={onDeleteLocation}
        onSaveChaosStream={onSaveChaosStream}
        onDeleteChaosStream={onDeleteChaosStream}
        onAutoAssignUnassigned={onAutoAssignUnassigned}
      />
    );
  }

  // Inventory Cleanup view
  const missingCostItems = findMissingCostItems(workspace.inventoryItems);
  const missingLocationItems = findMissingLocationItems(workspace.inventoryItems);
  const duplicateGroups = findDuplicateGroups(workspace.inventoryItems);

  const selectedCostItems = missingCostItems.filter((i) => selectedMissingCostIds[i.id]);
  const allMissingCostSelected =
    missingCostItems.length > 0 && selectedCostItems.length === missingCostItems.length;
  const dirtyCostEntries = missingCostItems
    .map((item) => ({
      item,
      parsed: Number.parseFloat(costDrafts[item.id] ?? ''),
    }))
    .filter((entry) => Number.isFinite(entry.parsed) && entry.parsed > 0);
  const parsedBulkCost = Number.parseFloat(bulkCostValue);
  const isBulkCostValid = Number.isFinite(parsedBulkCost) && parsedBulkCost > 0;

  const handleBulkApplyCost = async (targets: InventoryItem[]) => {
    if (!isBulkCostValid || targets.length === 0 || bulkCostSaving) return;
    setBulkCostSaving(true);
    try {
      for (const item of targets) {
        await onUpdateInventoryItem({...item, cost_basis: parsedBulkCost});
      }
      setSelectedMissingCostIds({});
      setCostDrafts((prev) => {
        const next = {...prev};
        for (const item of targets) {
          delete next[item.id];
        }
        return next;
      });
      pushToast({
        tone: 'success',
        title: 'Purchase costs updated',
        description: `Applied ${formatMoney(parsedBulkCost, currency)} to ${targets.length} ${targets.length === 1 ? 'card' : 'cards'}.`,
      });
    } catch (err) {
      const formatted = formatMerchantError(err, 'Could not update purchase costs. Please try again.');
      pushToast({
        tone: 'error',
        title: 'Could not update purchase costs',
        description: formatted.summary,
        details: formatted.details,
      });
    } finally {
      setBulkCostSaving(false);
    }
  };

  const handleUpdateAllDraftCosts = async () => {
    if (dirtyCostEntries.length === 0 || bulkCostSaving) return;
    setBulkCostSaving(true);
    try {
      for (const {item, parsed} of dirtyCostEntries) {
        await onUpdateInventoryItem({...item, cost_basis: parsed});
      }
      setCostDrafts((prev) => {
        const next = {...prev};
        for (const {item} of dirtyCostEntries) {
          delete next[item.id];
        }
        return next;
      });
      setSelectedMissingCostIds({});
      pushToast({
        tone: 'success',
        title: 'All entered costs saved',
        description: `Updated purchase cost for ${dirtyCostEntries.length} ${dirtyCostEntries.length === 1 ? 'card' : 'cards'}.`,
      });
    } catch (err) {
      const formatted = formatMerchantError(err, 'Could not save entered costs. Please try again.');
      pushToast({
        tone: 'error',
        title: 'Could not save entered costs',
        description: formatted.summary,
        details: formatted.details,
      });
    } finally {
      setBulkCostSaving(false);
    }
  };

  const missingCostCols: DataTableColumn<InventoryItem>[] = [
    {
      id: 'select',
      header: '',
      sortable: false,
      hideable: false,
      render: (item) => (
        <label className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl hover:bg-slate-100 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(selectedMissingCostIds[item.id])}
            onChange={(e) =>
              setSelectedMissingCostIds((prev) => ({
                ...prev,
                [item.id]: e.target.checked,
              }))
            }
            aria-label={`Select ${item.title}`}
            className="h-4 w-4 rounded border-slate-300 text-emerald-600"
          />
        </label>
      ),
    },
    {
      id: 'card',
      header: 'Card',
      accessor: (i) => `${i.title} ${i.sku} ${i.category}`,
      sortValue: (i) => i.title,
      hideable: false,
      render: (item) => (
        <div className="flex items-center gap-3">
          <CardThumbnailCell
            src={resolveInventoryThumbnailUrl(item)}
            title={item.title}
            subtitle={`${item.set_name || item.category} · #${item.card_number || '—'}`}
            density="compact"
            onOpenLightbox={setLightboxTarget}
          />
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 truncate">{item.title}</div>
            <div className="text-xs text-slate-500 tabular-nums">
              <span>{item.sku}</span> · {item.category} · Market{' '}
              {item.market_price != null ? formatMoney(item.market_price, currency) : '—'}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'cost_input',
      header: `Purchase Cost (${currency})`,
      sortable: false,
      align: 'right',
      render: (item) => {
        const draft = costDrafts[item.id] ?? '';
        return (
          <div className="inline-flex items-center gap-2">
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              value={draft}
              onChange={(e) => setCostDrafts((prev) => ({...prev, [item.id]: e.target.value}))}
              placeholder="0.00"
              aria-label={`Purchase cost for ${item.title}`}
              className="w-28 rounded-xl border border-slate-300 px-3 py-1.5 text-sm tabular-nums text-right focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="button"
              disabled={bulkCostSaving}
              onClick={async () => {
                const parsed = Number.parseFloat(draft);
                if (!Number.isFinite(parsed) || parsed <= 0) {
                  return;
                }
                await onUpdateInventoryItem({...item, cost_basis: parsed});
                setCostDrafts((prev) => {
                  const next = {...prev};
                  delete next[item.id];
                  return next;
                });
                pushToast({
                  tone: 'success',
                  title: 'Purchase cost saved',
                  description: `${item.title} cost set to ${formatMoney(parsed, currency)}.`,
                });
              }}
              className="min-h-[38px] rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
            >
              Save Cost
            </button>
          </div>
        );
      },
    },
  ];

  const missingLocCols: DataTableColumn<InventoryItem>[] = [
    {
      id: 'card',
      header: 'Card',
      accessor: (i) => `${i.title} ${i.sku}`,
      sortValue: (i) => i.title,
      hideable: false,
      render: (item) => (
        <div className="flex items-center gap-3">
          <CardThumbnailCell
            src={resolveInventoryThumbnailUrl(item)}
            title={item.title}
            subtitle={`${item.set_name || item.category} · #${item.card_number || '—'}`}
            density="compact"
            onOpenLightbox={setLightboxTarget}
          />
          <div className="min-w-0">
            <div className="font-semibold text-slate-900 truncate">{item.title}</div>
            <div className="text-xs text-slate-500">
              <span className="font-mono-tabular">{item.sku}</span> · Qty {item.quantity}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: 'assign',
      header: 'Assign Box & Slot',
      sortable: false,
      align: 'right',
      render: (item) => {
        const chosenLocId = locationChoices[item.id] ?? workspace.storageLocations[0]?.id ?? '';
        const chosenLoc = workspace.storageLocations.find((l) => l.id === chosenLocId);
        return (
          <div className="inline-flex items-center gap-2">
            <select
              value={chosenLocId}
              onChange={(e) =>
                setLocationChoices((prev) => ({...prev, [item.id]: e.target.value}))
              }
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              {workspace.storageLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name} ({loc.prefix})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={async () => {
                if (!chosenLoc) {
                  return;
                }
                const slot = await onAllocateNextSlot(chosenLoc.id);
                await onUpdateInventoryItem({...item, location_id: chosenLoc.id, location_slot: slot});
                pushToast({
                  tone: 'success',
                  title: `Assigned slot ${slot}`,
                  description: `${item.title} placed in ${chosenLoc.name}.`,
                });
              }}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              Assign Slot
            </button>
          </div>
        );
      },
    },
  ];

  const trashedItems = filterTrashedInventory(workspace.inventoryItems);
  const cleanupQueueTabs: Array<{id: CleanupTab; label: string; count: number}> = [
    {id: 'missing_cost', label: 'Missing Cost', count: missingCostItems.length},
    {id: 'missing_location', label: 'Missing Slot', count: missingLocationItems.length},
    {id: 'duplicates', label: 'Duplicates', count: duplicateGroups.length},
    {id: 'trash', label: '30-Day Trash', count: trashedItems.length},
  ];
  const defaultActiveCleanupTab: CleanupTab =
    missingCostItems.length > 0
      ? 'missing_cost'
      : missingLocationItems.length > 0
        ? 'missing_location'
        : duplicateGroups.length > 0
          ? 'duplicates'
          : trashedItems.length > 0
            ? 'trash'
            : 'missing_cost';
  const activeCleanupTab: CleanupTab = cleanupTab ?? defaultActiveCleanupTab;
  const visibleCleanupTabs = onlyNonEmptyQueues
    ? cleanupQueueTabs.filter((t) => t.count > 0 || t.id === activeCleanupTab)
    : cleanupQueueTabs;

  const priceDriftItems = useMemo(
    () =>
      findPriceDriftListings({
        listings: workspace.marketplaceListings,
        inventoryItems: workspace.inventoryItems,
        rules: workspace.repricingRules,
        feeConfigs: workspace.platformFeeConfigs,
        currencyCtx,
      }),
    [
      workspace.marketplaceListings,
      workspace.inventoryItems,
      workspace.repricingRules,
      workspace.platformFeeConfigs,
      currencyCtx,
    ],
  );

  return (
    <div className="space-y-3">
      {priceDriftItems.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3">
          <div className="min-w-0">
            <div className="text-xs font-bold text-amber-900 tabular-nums">
              Price Out of Sync ({priceDriftItems.length})
            </div>
            <div className="text-xs text-amber-800 mt-0.5">
              Active unlocked listings differ from their expected pricing rule output.
            </div>
          </div>
          {onSyncPriceDrift && (
            <button
              type="button"
              onClick={() => void onSyncPriceDrift(priceDriftItems)}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              Sync to Rule
            </button>
          )}
        </div>
      )}

      {/* Compact secondary queue tab strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2 shadow-[0_1px_6px_-2px_rgba(15,23,42,0.04)]">
        <div
          role="tablist"
          aria-label="Inventory Cleanup queues"
          className="flex flex-wrap items-center gap-1"
        >
          {visibleCleanupTabs.map((tab) => {
            const active = activeCleanupTab === tab.id;
            const isEmpty = tab.count === 0;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCleanupTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all duration-150 whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : isEmpty
                      ? 'text-slate-400 opacity-65 hover:opacity-100 hover:bg-slate-100 hover:text-slate-700'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                    active
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : isEmpty
                        ? 'bg-slate-100 text-slate-400'
                        : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <label className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer select-none whitespace-nowrap">
          <input
            type="checkbox"
            checked={onlyNonEmptyQueues}
            onChange={(e) => setOnlyNonEmptyQueues(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
          />
          <span>Only show queues with items</span>
        </label>
      </div>

      {activeCleanupTab === 'missing_cost' && (
        <div className="animate-page-enter space-y-3">
          {missingCostItems.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allMissingCostSelected}
                    onChange={(e) => {
                      if (e.target.checked) {
                        const next: Record<string, boolean> = {};
                        for (const item of missingCostItems) next[item.id] = true;
                        setSelectedMissingCostIds(next);
                      } else {
                        setSelectedMissingCostIds({});
                      }
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  <span className="tabular-nums">
                    {selectedCostItems.length > 0
                      ? `${selectedCostItems.length} of ${missingCostItems.length} selected`
                      : `Select all (${missingCostItems.length})`}
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={bulkCostValue}
                    onChange={(e) => setBulkCostValue(e.target.value)}
                    placeholder={`Bulk cost (${currency})`}
                    aria-label="Bulk purchase cost"
                    className="w-36 min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm tabular-nums text-right focus:border-emerald-600 focus:outline-none"
                  />
                  {selectedCostItems.length > 0 && (
                    <button
                      type="button"
                      disabled={!isBulkCostValid || bulkCostSaving}
                      onClick={() => void handleBulkApplyCost(selectedCostItems)}
                      className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap"
                    >
                      Apply to Selected ({selectedCostItems.length})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!isBulkCostValid || bulkCostSaving}
                    onClick={() => void handleBulkApplyCost(missingCostItems)}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                  >
                    Apply to All ({missingCostItems.length})
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={dirtyCostEntries.length === 0 || bulkCostSaving}
                onClick={() => void handleUpdateAllDraftCosts()}
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap motion-safe:transition-colors"
              >
                <span>
                  Update All{dirtyCostEntries.length > 0 ? ` (${dirtyCostEntries.length})` : ''}
                </span>
              </button>
            </div>
          )}

          <DataTable
            title={`Missing Purchase Cost (${missingCostItems.length})`}
            subtitle="Select cards to apply a bulk cost, or enter values line by line and click Update All."
            rows={missingCostItems}
            columns={missingCostCols}
            getRowId={(i) => i.id}
            searchPlaceholder="Search cards missing cost..."
            emptyTitle="Every active card has a purchase cost"
            emptyHint="Your profit margin calculations have complete cost data."
          />
        </div>
      )}

      {activeCleanupTab === 'missing_location' && (
        <div className="animate-page-enter">
          <DataTable
            title={`Missing Storage Slot (${missingLocationItems.length})`}
            subtitle="Assign shelf or binder slots so pick lists guide staff straight to every card."
            rows={missingLocationItems}
            columns={missingLocCols}
            getRowId={(i) => i.id}
            searchPlaceholder="Search unassigned cards..."
            emptyTitle="All cards have a physical storage slot"
            emptyHint="Every active single is easy to locate on pull sheets."
          />
        </div>
      )}

      {activeCleanupTab === 'duplicates' && (
        <div className="animate-page-enter rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Duplicate Card Groups ({duplicateGroups.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Same-location duplicate entries only — copies stored in separate boxes or slots stay independent. Merging combines quantities, keeps the highest list price, and preserves notes.
            </p>
          </div>
          {duplicateGroups.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No duplicate card entries found.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {duplicateGroups.map((group) => (
                <div key={group.key} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                        <span className="text-sm font-semibold text-slate-900">
                          {group.items[0].title}
                        </span>
                        <span className="text-xs text-slate-500">
                          {group.items.length} matching entries
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        <span>{group.items[0].category}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{group.items[0].set_name}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{group.items[0].condition}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>
                          Combined Qty:{' '}
                          <strong className="font-mono-tabular text-slate-900">
                            {group.totalQuantity}
                          </strong>
                        </span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>
                          Highest Price:{' '}
                          <strong className="font-mono-tabular text-slate-900">
                            {formatMoney(group.highestListPrice, currency)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        await onMergeDuplicateGroup(group.items);
                        pushToast({
                          tone: 'success',
                          title: 'Duplicates merged',
                          description: `Combined ${group.items.length} copies of ${group.items[0].title} (Qty ${group.totalQuantity}).`,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                    >
                      <GitMerge className="h-3.5 w-3.5" />
                      <span>Merge Group</span>
                    </button>
                  </div>

                  <div className="rounded-lg border border-slate-100 bg-slate-50 divide-y divide-slate-100">
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs"
                      >
                        <div className="text-slate-700">
                          <span className="font-mono-tabular font-medium">{item.sku}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>Slot {item.location_slot || 'Unassigned'}</span>
                        </div>
                        <div className="font-mono-tabular text-slate-800">
                          Qty {item.quantity} · {formatMoney(item.list_price, currency)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeCleanupTab === 'trash' && (
        <div className="animate-page-enter rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">
              30-Day Trash ({filterTrashedInventory(workspace.inventoryItems).length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Deleted cards stay recoverable here for 30 days before permanent removal.
            </p>
          </div>
          {filterTrashedInventory(workspace.inventoryItems).length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Trash is empty.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filterTrashedInventory(workspace.inventoryItems).map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                    <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                      {item.sku} · {item.category} · Deleted{' '}
                      {item.deleted_at ? new Date(item.deleted_at).toLocaleDateString() : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await onUpdateInventoryItem(restoreInventoryItem(item));
                        pushToast({
                          tone: 'success',
                          title: 'Card restored',
                          description: `${item.title} returned to inventory.`,
                        });
                      } catch (err) {
                        pushToast({
                          tone: 'error',
                          title: 'Could not restore card',
                          description:
                            err instanceof Error ? err.message : 'Please try again.',
                        });
                      }
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <CardImageLightboxModal
        target={lightboxTarget}
        onClose={() => setLightboxTarget(null)}
      />
    </div>
  );
}
