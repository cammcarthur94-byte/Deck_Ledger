import {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ImagePlus,
  Layers,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import {Modal} from '@/src/components/ui/Modal';
import {CardThumbnail} from '@/src/components/ui/CardThumbnail';
import {
  buildLotDescriptionHtml,
  buildLotTitle,
  type LotDescriptionComponent,
} from '@/src/lib/lots/lotListingFormatter';
import {
  calculateLotPricing,
  generateBalancedLots,
  type GeneratedLot,
  type LotPoolItem,
} from '@/src/lib/lots/lotGenerator';
import {
  blobToDataUrl,
  generateLotCollageBlob,
} from '@/src/lib/lots/lotCollage';
import {
  convertAmount,
  formatMoney,
  getCurrencySymbol,
  getOrgCurrencyContext,
} from '@/src/lib/currency';
import {uploadCardPhotoToStorage} from '@/src/lib/supabaseClient';
import type {
  InventoryItem,
  LotPricingMode,
  TenantWorkspace,
} from '@/src/types/domain';

export interface LotBuilderComponentPayload {
  inventoryItemId: string;
  quantity: number;
}

export interface LotBuilderLotPayload {
  clientId: string;
  title: string;
  game: string;
  setName: string;
  conditionSummary: string;
  pricingMode: LotPricingMode;
  pricingValue: number;
  listPrice: number;
  imageUrl?: string;
  uncataloguedCardCount?: number;
  notes?: string;
  manifestHtml?: string;
  components: LotBuilderComponentPayload[];
}

export interface LotBuilderModalProps {
  open: boolean;
  workspace: TenantWorkspace;
  initialSelectedIds?: string[];
  onClose: () => void;
  onSave: (
    lots: LotBuilderLotPayload[],
    options: {listNow: boolean},
  ) => Promise<void>;
}

type BuilderTab = 'manual' | 'auto' | 'quick';
type BuilderStep = 1 | 2 | 3;

const BUILDER_STEPS: Array<{id: BuilderStep; label: string}> = [
  {id: 1, label: 'Build Lot'},
  {id: 2, label: 'Pricing & Photo'},
  {id: 3, label: 'Review & Save'},
];

const PERCENT_PRESETS = [70, 80, 85, 90] as const;

const FIELD_CLASS =
  'min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:min-h-[40px]';

const FOOTER_BUTTON_SECONDARY =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]';

const FOOTER_BUTTON_PRIMARY =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]';

const TOUCH_ICON_BUTTON =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[36px] sm:min-w-[36px]';

function makeClientId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = (Math.random() * 16) | 0;
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8;
    return value.toString(16);
  });
}

function itemCardName(item: InventoryItem): string {
  return (item.card_name || item.title || 'Card').trim();
}

function itemMarket(item: InventoryItem): number {
  return Number(item.market_price ?? item.list_price ?? 0) || 0;
}

function itemCost(item: InventoryItem): number {
  return Number(item.cost_basis ?? 0) || 0;
}

function itemImage(item: InventoryItem): string {
  return (
    item.catalog_image_url ||
    item.watermarked_image_url ||
    item.image_url ||
    item.scan_image_url ||
    ''
  );
}

function toLotPoolItem(item: InventoryItem): LotPoolItem {
  return {
    id: item.id,
    title: item.card_name || item.title,
    cardName: item.card_name || item.title,
    game: item.category,
    category: item.category,
    setName: item.set_name,
    condition: item.condition,
    finish: item.finish,
    locationId: item.location_id ?? null,
    marketPrice: itemMarket(item),
    costBasis: itemCost(item),
    quantity: item.quantity,
    status: item.status,
    itemType: item.item_type ?? 'single',
  };
}

function descriptionComponents(
  items: Array<{item: InventoryItem; quantity: number}>,
): LotDescriptionComponent[] {
  return items.map(({item, quantity}) => ({
    title: itemCardName(item),
    cardName: itemCardName(item),
    setName: item.set_name,
    condition: item.condition,
    finish: item.finish,
    quantity,
    marketPrice: itemMarket(item),
  }));
}

export function LotBuilderModal({
  open,
  workspace,
  initialSelectedIds,
  onClose,
  onSave,
}: LotBuilderModalProps) {
  const [step, setStep] = useState<BuilderStep>(1);
  const [tab, setTab] = useState<BuilderTab>('manual');
  const [manualQty, setManualQty] = useState<Record<string, number>>({});
  const [pickerQuery, setPickerQuery] = useState('');
  const [unlistedOnly, setUnlistedOnly] = useState(false);
  const [pickerLocation, setPickerLocation] = useState('');
  const [pricingMode, setPricingMode] = useState<LotPricingMode>('percent_of_market');
  const [pricingValue, setPricingValue] = useState('85');
  const [titleDraft, setTitleDraft] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [collageBusy, setCollageBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [imagePreview, setImagePreview] = useState('');
  const [photoSource, setPhotoSource] = useState<'none' | 'collage' | 'upload'>(
    'none',
  );
  const [imageError, setImageError] = useState('');
  const [saveBusy, setSaveBusy] = useState<'save' | 'list' | null>(null);
  const [formError, setFormError] = useState('');
  const [autoIndex, setAutoIndex] = useState(0);
  const spreadInputRef = useRef<HTMLInputElement>(null);
  const autoPreviewKeyRef = useRef('');

  // Auto-generate filters
  const [autoGame, setAutoGame] = useState('');
  const [autoSet, setAutoSet] = useState('');
  const [autoCondition, setAutoCondition] = useState('');
  const [autoFinish, setAutoFinish] = useState('');
  const [autoLocation, setAutoLocation] = useState('');
  const [autoMinPrice, setAutoMinPrice] = useState('');
  const [autoMaxPrice, setAutoMaxPrice] = useState('');
  const [cardsPerLot, setCardsPerLot] = useState('10');
  const [maxLots, setMaxLots] = useState('4');
  const [noDuplicates, setNoDuplicates] = useState(true);
  const [balanceValue, setBalanceValue] = useState(true);

  // Quick bulk lot fields
  const [quickCount, setQuickCount] = useState('100');
  const [quickGame, setQuickGame] = useState('Pokemon');
  const [quickCondition, setQuickCondition] = useState('NM/LP Mix');
  const [quickPrice, setQuickPrice] = useState('24.99');
  const [quickNotes, setQuickNotes] = useState('');

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );
  const currency = currencyCtx.baseCurrency;
  const currencySymbol = getCurrencySymbol(currency);
  const fmtMoney = (value: number): string =>
    formatMoney(Number.isFinite(value) ? value : 0, currency) ?? '—';
  const usdSub = (value: number): string | null => {
    if (currency === 'USD') return null;
    const usd = convertAmount(
      Number.isFinite(value) ? value : 0,
      currency,
      'USD',
      currencyCtx.fxRates,
      0,
    );
    if (usd == null) return null;
    return formatMoney(usd, 'USD');
  };
  const renderMoney = (value: number) => {
    const sub = usdSub(value);
    return (
      <span className="inline-flex min-w-0 flex-col">
        <span className="tabular-nums">{fmtMoney(value)}</span>
        {sub && (
          <span className="mt-0.5 block text-[10px] font-normal text-slate-500">
            USD {sub}
          </span>
        )}
      </span>
    );
  };

  const singleCards = useMemo(
    () =>
      workspace.inventoryItems.filter(
        (item) =>
          item.item_type !== 'lot' &&
          !item.deleted_at &&
          (item.quantity ?? 0) > 0 &&
          item.status !== 'sold_out' &&
          item.status !== 'archived',
      ),
    [workspace.inventoryItems],
  );
  const cardMap = useMemo(
    () => new Map(workspace.inventoryItems.map((item) => [item.id, item])),
    [workspace.inventoryItems],
  );
  const listedItemIds = useMemo(() => {
    const ids = new Set<string>();
    for (const listing of workspace.marketplaceListings ?? []) {
      const raw = listing as unknown as {
        status?: string;
        inventory_item_id?: string | null;
      };
      if (
        (raw.status === 'active' ||
          raw.status === 'pending' ||
          raw.status === 'published') &&
        raw.inventory_item_id
      ) {
        ids.add(raw.inventory_item_id);
      }
    }
    return ids;
  }, [workspace.marketplaceListings]);

  useEffect(() => {
    if (!open) return;
    const next: Record<string, number> = {};
    for (const id of initialSelectedIds ?? []) {
      const item = cardMap.get(id);
      if (!item || item.item_type === 'lot' || item.quantity <= 0) continue;
      next[id] = 1;
    }
    setStep(1);
    setManualQty(next);
    setTab('manual');
    setPickerQuery('');
    setUnlistedOnly(false);
    setPickerLocation('');
    setTitleDraft('');
    setTitleTouched(false);
    setImageUrl('');
    setImagePreview('');
    setPhotoSource('none');
    setImageError('');
    setFormError('');
    setAutoIndex(0);
    setPricingMode('percent_of_market');
    setPricingValue('85');
    autoPreviewKeyRef.current = '';
  }, [open, initialSelectedIds, cardMap]);

  const manualItems = useMemo(
    () =>
      Object.entries(manualQty)
        .map(([id, quantity]) => ({item: cardMap.get(id), quantity}))
        .filter(
          (entry): entry is {item: InventoryItem; quantity: number} =>
            Boolean(entry.item),
        ),
    [manualQty, cardMap],
  );
  const manualCardsTotal = useMemo(
    () => manualItems.reduce((sum, entry) => sum + entry.quantity, 0),
    [manualItems],
  );

  const autoPool = useMemo(() => singleCards.map(toLotPoolItem), [singleCards]);
  const autoGames = useMemo(
    () =>
      Array.from(
        new Set(singleCards.map((i) => i.category).filter(Boolean)),
      ).sort(),
    [singleCards],
  );
  const autoSets = useMemo(
    () =>
      Array.from(
        new Set(
          singleCards
            .filter((i) => !autoGame || i.category === autoGame)
            .map((i) => i.set_name)
            .filter(Boolean),
        ),
      ).sort(),
    [singleCards, autoGame],
  );
  const autoConditions = useMemo(
    () =>
      Array.from(
        new Set(singleCards.map((i) => i.condition).filter(Boolean)),
      ).sort(),
    [singleCards],
  );
  const autoFinishes = useMemo(
    () =>
      Array.from(
        new Set(singleCards.map((i) => i.finish).filter(Boolean)),
      ).sort(),
    [singleCards],
  );

  const autoResult = useMemo(() => {
    if (!open || tab !== 'auto') {
      return {
        lots: [] as GeneratedLot[],
        totalCardsUsed: 0,
        leftoverCards: 0,
        avgMarketValue: 0,
      };
    }
    const minPrice = autoMinPrice.trim() === '' ? null : Number(autoMinPrice);
    const maxPrice = autoMaxPrice.trim() === '' ? null : Number(autoMaxPrice);
    return generateBalancedLots(autoPool, {
      game: autoGame || null,
      setName: autoSet || null,
      conditions: autoCondition ? [autoCondition] : [],
      finishes: autoFinish ? [autoFinish] : [],
      locationId: autoLocation || null,
      minPrice: Number.isFinite(minPrice) ? minPrice : null,
      maxPrice: Number.isFinite(maxPrice) ? maxPrice : null,
      cardsPerLot: Math.max(1, Number(cardsPerLot) || 1),
      maxLots: Math.max(1, Number(maxLots) || 1),
      noDuplicatesPerLot: noDuplicates,
      balanceValue,
    });
  }, [
    open,
    tab,
    autoPool,
    autoGame,
    autoSet,
    autoCondition,
    autoFinish,
    autoLocation,
    autoMinPrice,
    autoMaxPrice,
    cardsPerLot,
    maxLots,
    noDuplicates,
    balanceValue,
  ]);

  const activeAutoIndex = Math.min(
    autoIndex,
    Math.max(0, autoResult.lots.length - 1),
  );
  const activeAutoLot = autoResult.lots[activeAutoIndex];
  const activeAutoItems = useMemo(() => {
    if (!activeAutoLot) return [] as Array<{item: InventoryItem; quantity: number}>;
    return activeAutoLot.components
      .map((component) => {
        const item = cardMap.get(component.inventoryItemId);
        return item ? {item, quantity: component.quantity} : null;
      })
      .filter(
        (entry): entry is {item: InventoryItem; quantity: number} =>
          Boolean(entry),
      );
  }, [activeAutoLot, cardMap]);

  const quickCountNumber = Math.max(1, Math.floor(Number(quickCount) || 1));
  const quickCountValid =
    quickCount.trim() !== '' &&
    Number.isFinite(Number(quickCount)) &&
    Math.floor(Number(quickCount)) >= 1;
  const quickPriceNumber = Math.max(0, Number(quickPrice) || 0);

  const pricingComponents = useMemo(() => {
    if (tab === 'manual') {
      return manualItems.map(({item, quantity}) => ({
        quantity,
        marketPrice: itemMarket(item),
        costBasis: itemCost(item),
      }));
    }
    if (tab === 'auto') {
      return activeAutoItems.map(({item, quantity}) => ({
        quantity,
        marketPrice: itemMarket(item),
        costBasis: itemCost(item),
      }));
    }
    return [
      {
        quantity: quickCountNumber,
        marketPrice: 0,
        costBasis: 0,
      },
    ];
  }, [tab, manualItems, activeAutoItems, quickCountNumber]);

  const pricingValueNumber = Math.max(0, Number(pricingValue) || 0);
  const pricing = useMemo(
    () => calculateLotPricing(pricingComponents, pricingMode, pricingValueNumber),
    [pricingComponents, pricingMode, pricingValueNumber],
  );

  const computedListPrice =
    tab === 'quick' ? quickPriceNumber : pricing.computedPrice;
  const estimatedProfit = computedListPrice - pricing.totalCostBasis;

  const generatedTitle = useMemo(() => {
    if (tab === 'quick') {
      const setGame = quickGame.trim() || 'TCG';
      const raw = `${quickCountNumber}x ${setGame} Bulk Card Lot ${quickCondition.trim()}`.trim();
      return buildLotTitle(
        {
          title: raw,
          game: setGame,
          conditionSummary: quickCondition,
          lot_card_count: quickCountNumber,
        },
        [],
        80,
      );
    }
    const components = descriptionComponents(
      tab === 'manual' ? manualItems : activeAutoItems,
    );
    const firstItem = (tab === 'manual' ? manualItems : activeAutoItems)[0]?.item;
    const count =
      tab === 'manual'
        ? manualCardsTotal
        : activeAutoLot?.totalCards ?? 0;
    return buildLotTitle(
      {
        game: firstItem?.category ?? autoGame ?? null,
        setName: firstItem?.set_name ?? autoSet ?? null,
        conditionSummary: null,
        lot_card_count: Math.max(1, count),
      },
      components,
      80,
    );
  }, [
    tab,
    quickCountNumber,
    quickGame,
    quickCondition,
    manualItems,
    manualCardsTotal,
    activeAutoItems,
    activeAutoLot,
    autoGame,
    autoSet,
  ]);

  const title = (titleTouched ? titleDraft : generatedTitle).slice(0, 80);

  const manifestHtml = useMemo(() => {
    if (tab === 'quick') {
      return buildLotDescriptionHtml(
        {
          title: title || generatedTitle,
          game: quickGame,
          conditionSummary: quickCondition,
          lot_card_count: quickCountNumber,
          notes: quickNotes,
        },
        [],
      );
    }
    const components = descriptionComponents(
      tab === 'manual' ? manualItems : activeAutoItems,
    );
    const firstItem = (tab === 'manual' ? manualItems : activeAutoItems)[0]?.item;
    const count =
      tab === 'manual'
        ? manualCardsTotal
        : activeAutoLot?.totalCards ?? 0;
    return buildLotDescriptionHtml(
      {
        title: title || generatedTitle,
        game: firstItem?.category ?? null,
        setName: firstItem?.set_name ?? null,
        lot_card_count: Math.max(1, count),
      },
      components,
    );
  }, [
    tab,
    title,
    generatedTitle,
    quickGame,
    quickCondition,
    quickCountNumber,
    quickNotes,
    manualItems,
    manualCardsTotal,
    activeAutoItems,
    activeAutoLot,
  ]);

  const autoLotPreviews = useMemo(
    () =>
      autoResult.lots.map((lot, index) => {
        const entries = lot.components
          .map((component) => {
            const item = cardMap.get(component.inventoryItemId);
            return item ? {item, quantity: component.quantity} : null;
          })
          .filter(
            (entry): entry is {item: InventoryItem; quantity: number} =>
              Boolean(entry),
          );
        const componentsForDescription = descriptionComponents(entries);
        const lotPricing = calculateLotPricing(
          entries.map(({item, quantity}) => ({
            quantity,
            marketPrice: itemMarket(item),
            costBasis: itemCost(item),
          })),
          pricingMode,
          pricingValueNumber,
        );
        const computedTitle = buildLotTitle(
          {
            game: entries[0]?.item.category ?? autoGame ?? null,
            setName: entries[0]?.item.set_name ?? autoSet ?? null,
            lot_card_count: lot.totalCards,
          },
          componentsForDescription,
          80,
        );
        const lotTitle =
          index === 0 && titleTouched && titleDraft.trim()
            ? titleDraft.trim().slice(0, 80)
            : computedTitle;
        const lotManifest = buildLotDescriptionHtml(
          {
            title: lotTitle,
            game: entries[0]?.item.category ?? autoGame ?? null,
            setName: entries[0]?.item.set_name ?? autoSet ?? null,
            lot_card_count: lot.totalCards,
          },
          componentsForDescription,
        );
        return {
          lot,
          entries,
          lotPricing,
          computedTitle,
          lotTitle,
          lotManifest,
        };
      }),
    [
      autoResult.lots,
      cardMap,
      pricingMode,
      pricingValueNumber,
      autoGame,
      autoSet,
      titleTouched,
      titleDraft,
    ],
  );

  const pickerCards = useMemo(() => {
    const query = pickerQuery.trim().toLowerCase();
    return singleCards
      .filter((item) => !manualQty[item.id])
      .filter((item) => {
        if (unlistedOnly) {
          if (item.status === 'listed' || listedItemIds.has(item.id)) return false;
        }
        if (pickerLocation && item.location_id !== pickerLocation) return false;
        if (!query) return true;
        return [
          itemCardName(item),
          item.sku,
          item.set_name,
          item.category,
          item.condition,
          item.finish,
        ]
          .join(' ')
          .toLowerCase()
          .includes(query);
      })
      .slice(0, 60);
  }, [
    singleCards,
    manualQty,
    pickerQuery,
    unlistedOnly,
    listedItemIds,
    pickerLocation,
  ]);

  const setManualQuantity = (id: string, nextQty: number) => {
    const item = cardMap.get(id);
    if (!item) return;
    const clamped = Math.min(item.quantity, Math.max(0, Math.floor(nextQty)));
    setManualQty((prev) => {
      const next = {...prev};
      if (clamped <= 0) delete next[id];
      else next[id] = clamped;
      return next;
    });
  };

  const handleGenerateCollage = async () => {
    setImageError('');
    const sourceItems =
      tab === 'manual'
        ? manualItems
        : tab === 'auto'
          ? activeAutoItems
          : [];
    const images = sourceItems
      .map(({item}) => ({url: itemImage(item), marketPrice: itemMarket(item)}))
      .filter((entry) => Boolean(entry.url));
    const totalCards =
      tab === 'quick'
        ? quickCountNumber
        : sourceItems.reduce((sum, entry) => sum + entry.quantity, 0);
    if (images.length < 2) {
      setImageError('Add at least 2 cards with images to generate a collage.');
      return;
    }
    setCollageBusy(true);
    try {
      const blob = await generateLotCollageBlob(images, `${totalCards} Cards`);
      if (!blob) {
        setImageError(
          'Could not load enough card images to build a collage (CORS or broken images). Upload a spread photo instead.',
        );
        return;
      }
      const preview = await blobToDataUrl(blob);
      if (preview) {
        setImagePreview(preview);
        setPhotoSource('collage');
      }
      const tempId = makeClientId();
      try {
        const uploaded = await uploadCardPhotoToStorage({
          orgId: workspace.organization.id,
          itemId: tempId,
          file: blob,
          extension: 'webp',
          contentType: 'image/webp',
        });
        if (uploaded?.signedUrl) {
          setImageUrl(uploaded.signedUrl);
          return;
        }
      } catch {
        // Fall through to data URL for demo/offline use.
      }
      if (preview) {
        setImageUrl(preview);
        setImageError(
          'Collage preview generated. Cloud upload was unavailable; it will be saved as a preview image.',
        );
      }
    } finally {
      setCollageBusy(false);
    }
  };

  // Smart auto-preview: once per open/configuration, when entering Step 2 in
  // Manual mode with at least two image-backed cards and no photo yet.
  useEffect(() => {
    if (
      !open ||
      step !== 2 ||
      tab !== 'manual' ||
      collageBusy ||
      imagePreview ||
      imageUrl
    ) {
      return;
    }
    if (manualCardsTotal < 2) return;
    const images = manualItems.filter(({item}) => Boolean(itemImage(item)));
    if (images.length < 2) return;
    const signature = manualItems
      .map(({item, quantity}) => `${item.id}:${quantity}:${itemImage(item)}`)
      .join('|');
    if (autoPreviewKeyRef.current === signature) return;
    autoPreviewKeyRef.current = signature;
    void handleGenerateCollage();
  }, [
    open,
    step,
    tab,
    collageBusy,
    imagePreview,
    imageUrl,
    manualCardsTotal,
    manualItems,
  ]);

  const handleSpreadUpload = async (file: File | null) => {
    if (!file) return;
    setImageError('');
    setPhotoBusy(true);
    try {
      const preview = await blobToDataUrl(file);
      if (preview) {
        setImagePreview(preview);
        setPhotoSource('upload');
      }
      const tempId = makeClientId();
      try {
        const uploaded = await uploadCardPhotoToStorage({
          orgId: workspace.organization.id,
          itemId: tempId,
          file,
          contentType: file.type || 'image/jpeg',
        });
        if (uploaded?.signedUrl) {
          setImageUrl(uploaded.signedUrl);
          return;
        }
      } catch {
        // Fall through to data URL for demo/offline use.
      }
      if (preview) setImageUrl(preview);
    } finally {
      setPhotoBusy(false);
      if (spreadInputRef.current) spreadInputRef.current.value = '';
    }
  };

  const clearPhoto = () => {
    setImagePreview('');
    setImageUrl('');
    setImageError('');
    setPhotoSource('none');
  };

  const buildPayloads = (): LotBuilderLotPayload[] => {
    const cleanTitle = (title || generatedTitle).trim().slice(0, 80);
    if (!cleanTitle) throw new Error('A lot title is required.');
    if (pricingMode === 'flat' && tab !== 'quick' && computedListPrice <= 0) {
      throw new Error('Enter a flat lot price greater than 0.');
    }

    if (tab === 'quick') {
      return [
        {
          clientId: makeClientId(),
          title: cleanTitle,
          game: quickGame.trim() || 'Mixed',
          setName: 'Mixed Lot',
          conditionSummary: quickCondition.trim() || 'NM',
          pricingMode: 'flat',
          pricingValue: quickPriceNumber,
          listPrice: quickPriceNumber,
          imageUrl: imageUrl || undefined,
          uncataloguedCardCount: quickCountNumber,
          notes: quickNotes.trim(),
          manifestHtml,
          components: [],
        },
      ];
    }

    if (tab === 'manual') {
      const components = manualItems.map(({item, quantity}) => ({
        inventoryItemId: item.id,
        quantity,
      }));
      if (components.length === 0) {
        throw new Error('Select at least one card for the lot.');
      }
      return [
        {
          clientId: makeClientId(),
          title: cleanTitle,
          game: manualItems[0]?.item.category || 'Mixed',
          setName: manualItems[0]?.item.set_name || 'Mixed Lot',
          conditionSummary:
            Array.from(
              new Set(manualItems.map((e) => e.item.condition).filter(Boolean)),
            ).join('/') || 'NM',
          pricingMode,
          pricingValue: pricingValueNumber,
          listPrice: computedListPrice,
          imageUrl: imageUrl || undefined,
          manifestHtml,
          components,
        },
      ];
    }

    if (autoResult.lots.length === 0) {
      throw new Error(
        'Auto-generate found no complete lots. Lower cards per lot or widen the filters.',
      );
    }
    return autoLotPreviews.map(({lot, entries, lotPricing, lotTitle, lotManifest}) => ({
      clientId: makeClientId(),
      title: lotTitle,
      game: entries[0]?.item.category || 'Mixed',
      setName: entries[0]?.item.set_name || 'Mixed Lot',
      conditionSummary:
        Array.from(
          new Set(entries.map((e) => e.item.condition).filter(Boolean)),
        ).join('/') || 'NM',
      pricingMode,
      pricingValue: pricingValueNumber,
      listPrice: lotPricing.computedPrice,
      imageUrl: imageUrl || undefined,
      manifestHtml: lotManifest,
      components: lot.components.map((component) => ({
        inventoryItemId: component.inventoryItemId,
        quantity: component.quantity,
      })),
    }));
  };

  const submit = async (listNow: boolean) => {
    setFormError('');
    try {
      const payloads = buildPayloads();
      setSaveBusy(listNow ? 'list' : 'save');
      await onSave(payloads, {listNow});
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save lot.');
    } finally {
      setSaveBusy(null);
    }
  };

  const canProceedStep1 =
    tab === 'manual'
      ? manualCardsTotal >= 2
      : tab === 'auto'
        ? autoResult.lots.length >= 1
        : quickCountValid && quickGame.trim().length > 0;
  const canProceedStep2 = computedListPrice > 0;

  const currentEntries =
    tab === 'manual'
      ? manualItems
      : tab === 'auto'
        ? activeAutoItems
        : [];
  const currentFirstItem = currentEntries[0]?.item;
  const summaryCards =
    tab === 'quick'
      ? quickCountNumber
      : tab === 'manual'
        ? manualCardsTotal
        : activeAutoLot?.totalCards ?? 0;
  const summaryCondition =
    tab === 'quick'
      ? quickCondition.trim() || 'NM'
      : Array.from(
          new Set(currentEntries.map((e) => e.item.condition).filter(Boolean)),
        ).join('/') || 'NM';
  const summaryGame =
    tab === 'quick' ? quickGame.trim() || 'Mixed' : currentFirstItem?.category || 'Mixed';
  const summarySet =
    tab === 'quick' ? 'Mixed Lot' : currentFirstItem?.set_name || 'Mixed Lot';
  const previewImageSrc =
    imagePreview ||
    (currentFirstItem ? itemImage(currentFirstItem) : '') ||
    '';

  const tabButtons: Array<{id: BuilderTab; label: string}> = [
    {id: 'manual', label: 'Manual Lot'},
    {id: 'auto', label: 'Auto-Generate Lots'},
    {id: 'quick', label: 'Quick Bulk Lot'},
  ];

  const pricingOptions: Array<{id: LotPricingMode; label: string}> = [
    {id: 'percent_of_market', label: '% of Market'},
    {id: 'per_card', label: 'Per-Card Rate'},
    {id: 'flat', label: 'Flat Price'},
  ];
  const isCurrencyPricingInput =
    tab === 'quick' || pricingMode !== 'percent_of_market';
  const priceFormula =
    tab === 'quick' || pricingMode === 'flat'
      ? 'Flat lot price'
      : pricingMode === 'per_card'
        ? `${fmtMoney(pricingValueNumber)} × ${pricing.totalCards} card${pricing.totalCards === 1 ? '' : 's'}`
        : `${pricingValueNumber}% of ${fmtMoney(pricing.totalMarketValue)} market`;
  const listPriceUsd = usdSub(computedListPrice);
  const photoStatusLabel = imagePreview
    ? photoSource === 'upload'
      ? 'Uploaded Photo'
      : 'Auto Collage'
    : 'No Photo';

  if (!open) return null;

  return (
    <Modal
      onClose={() => {
        if (!saveBusy) onClose();
      }}
      title={
        <span className="inline-flex items-center gap-2">
          <Layers className="h-5 w-5 text-emerald-600" />
          Inventory Lot Builder
        </span>
      }
      subtitle="Bundle singles or build a quick bulk lot, then save or list it right away."
      maxWidth="max-w-6xl"
      footerAlign="between"
      footer={
        <div className="flex w-full flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 tabular-nums sm:text-xs">
            <span className="font-semibold text-slate-900">
              {summaryCards} card{summaryCards === 1 ? '' : 's'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Market {fmtMoney(pricing.totalMarketValue)}</span>
            <span aria-hidden="true">·</span>
            <span>List {fmtMoney(computedListPrice)}</span>
          </div>
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
            {step === 1 && (
              <>
                <button
                  type="button"
                  disabled={Boolean(saveBusy)}
                  onClick={onClose}
                  className={`${FOOTER_BUTTON_SECONDARY} w-full sm:w-auto`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!canProceedStep1}
                  onClick={() => setStep(2)}
                  className={`${FOOTER_BUTTON_PRIMARY} w-full sm:w-auto`}
                >
                  Next: Pricing &amp; Photo
                  <ArrowRight className="h-4 w-4" />
                </button>
              </>
            )}
            {step === 2 && (
              <>
                <button
                  type="button"
                  disabled={Boolean(saveBusy)}
                  onClick={() => setStep(1)}
                  className={`${FOOTER_BUTTON_SECONDARY} w-full sm:w-auto`}
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </button>
                <button
                  type="button"
                  disabled={!canProceedStep2}
                  onClick={() => setStep(3)}
                  className={`${FOOTER_BUTTON_PRIMARY} w-full sm:w-auto`}
                >
                  Next: Review
                  <ArrowRight className="h-4 w-4" />
                </button>
              </>
            )}
            {step === 3 && (
              <>
                <button
                  type="button"
                  disabled={Boolean(saveBusy)}
                  onClick={() => setStep(2)}
                  className={`${FOOTER_BUTTON_SECONDARY} w-full sm:w-auto`}
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </button>
                <button
                  type="button"
                  disabled={Boolean(saveBusy)}
                  onClick={() => void submit(false)}
                  className={`${FOOTER_BUTTON_SECONDARY} w-full sm:w-auto`}
                >
                  {saveBusy === 'save' ? 'Saving...' : 'Save Lot(s)'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(saveBusy)}
                  onClick={() => void submit(true)}
                  className={`${FOOTER_BUTTON_PRIMARY} w-full sm:w-auto`}
                >
                  {saveBusy === 'list' ? 'Saving & opening listing...' : 'Save & List Now'}
                </button>
              </>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <nav
          aria-label="Lot builder steps"
          className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3 sm:gap-2 sm:pb-4"
        >
          {BUILDER_STEPS.map((item, index) => {
            const isCurrent = step === item.id;
            const isCompleted = step > item.id;
            const canJump = isCompleted;
            return (
              <div key={item.id} className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  disabled={!canJump}
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => {
                    if (canJump) {
                      setStep(item.id);
                      setFormError('');
                    }
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[38px] sm:px-3.5 sm:text-sm ${
                    isCurrent
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : isCompleted
                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        : 'cursor-default bg-slate-50 text-slate-400'
                  }`}
                >
                  {isCompleted ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                        isCurrent
                          ? 'bg-white/20 text-white'
                          : 'bg-white text-slate-500'
                      }`}
                    >
                      {item.id}
                    </span>
                  )}
                  {item.label}
                </button>
                {index < BUILDER_STEPS.length - 1 && (
                  <span className="text-slate-300" aria-hidden="true">
                    →
                  </span>
                )}
              </div>
            );
          })}
        </nav>

        {formError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
          >
            {formError}
          </div>
        )}

        {step === 1 && (
          <>
            <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200 bg-slate-50 p-1">
              {tabButtons.map((button) => (
                <button
                  key={button.id}
                  type="button"
                  onClick={() => {
                    setTab(button.id);
                    setFormError('');
                  }}
                  className={`min-h-[44px] flex-1 rounded-xl px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[40px] sm:text-sm ${
                    tab === button.id
                      ? 'bg-white text-emerald-800 shadow-sm ring-1 ring-emerald-200'
                      : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                  }`}
                >
                  {button.label}
                </button>
              ))}
            </div>

            {tab === 'manual' && (
              <div className="grid gap-4 md:grid-cols-2">
                <section className="flex min-h-[420px] min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Selected cards ({manualCardsTotal})
                    </h2>
                    {manualItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setManualQty({})}
                        className="min-h-[44px] rounded-lg px-2.5 text-xs font-semibold text-slate-500 hover:bg-slate-50 hover:text-rose-600 sm:min-h-[32px]"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="max-h-[460px] flex-1 space-y-2 overflow-y-auto pr-0.5">
                    {manualItems.length === 0 ? (
                      <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 text-center text-xs text-slate-500">
                        Pick singles on the right or select cards in Inventory first.
                      </div>
                    ) : (
                      manualItems.map(({item, quantity}) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-2"
                        >
                          <CardThumbnail
                            prefer="catalog"
                            size="sm"
                            catalogImageUrl={item.catalog_image_url}
                            scanImageUrl={item.scan_image_url}
                            watermarkedImageUrl={item.watermarked_image_url}
                            listingImageUrl={item.image_url}
                            alt={itemCardName(item)}
                            placeholderLabel={item.category}
                          />
                          <div className="min-w-[110px] flex-1">
                            <div className="truncate text-xs font-semibold text-slate-800">
                              {itemCardName(item)}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              {[
                                item.set_name,
                                item.condition,
                                fmtMoney(itemMarket(item)),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <div className="ml-auto flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setManualQuantity(item.id, quantity - 1)}
                              className={TOUCH_ICON_BUTTON}
                              aria-label={`Decrease ${itemCardName(item)}`}
                            >
                              -
                            </button>
                            <span className="w-6 text-center text-xs font-semibold tabular-nums text-slate-800">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              disabled={quantity >= item.quantity}
                              onClick={() => setManualQuantity(item.id, quantity + 1)}
                              className={TOUCH_ICON_BUTTON}
                              aria-label={`Increase ${itemCardName(item)}`}
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={() => setManualQuantity(item.id, 0)}
                              className={`${TOUCH_ICON_BUTTON} border-transparent text-slate-400 hover:bg-rose-50 hover:text-rose-600`}
                              aria-label={`Remove ${itemCardName(item)}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </section>

                <section className="flex min-h-[420px] min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                  <div className="mb-2.5 space-y-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        value={pickerQuery}
                        onChange={(e) => setPickerQuery(e.target.value)}
                        placeholder="Search single cards to add..."
                        aria-label="Search single cards to add"
                        className={`${FIELD_CLASS} pl-9`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-pressed={unlistedOnly}
                        onClick={() => setUnlistedOnly((prev) => !prev)}
                        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px] ${
                          unlistedOnly
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {unlistedOnly && <Check className="h-3.5 w-3.5" />}
                        Unlisted only
                      </button>
                      <select
                        value={pickerLocation}
                        onChange={(e) => setPickerLocation(e.target.value)}
                        aria-label="Filter by bin or location"
                        className="min-h-[44px] min-w-[140px] flex-1 rounded-full border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:border-emerald-500 focus:outline-none sm:min-h-[36px]"
                      >
                        <option value="">All bins / locations</option>
                        {(workspace.storageLocations ?? []).map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="max-h-[460px] flex-1 space-y-2 overflow-y-auto pr-0.5">
                    {pickerCards.length === 0 ? (
                      <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 text-center text-xs text-slate-500">
                        No matching singles available.
                      </div>
                    ) : (
                      pickerCards.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center gap-2 rounded-xl border border-slate-100 bg-white p-2 transition-colors hover:border-emerald-200 hover:bg-emerald-50/30"
                        >
                          <CardThumbnail
                            prefer="catalog"
                            size="sm"
                            catalogImageUrl={item.catalog_image_url}
                            scanImageUrl={item.scan_image_url}
                            watermarkedImageUrl={item.watermarked_image_url}
                            listingImageUrl={item.image_url}
                            alt={itemCardName(item)}
                            placeholderLabel={item.category}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-slate-800">
                              {itemCardName(item)}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              {[
                                item.set_name,
                                item.condition,
                                `Qty ${item.quantity}`,
                                fmtMoney(itemMarket(item)),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setManualQuantity(item.id, 1)}
                            aria-label={`Add ${itemCardName(item)}`}
                            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px]"
                          >
                            Add
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            )}

            {tab === 'auto' && (
              <div className="space-y-4">
                <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                  <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
                    <select
                      value={autoGame}
                      onChange={(e) => {
                        setAutoGame(e.target.value);
                        setAutoSet('');
                      }}
                      aria-label="Game filter"
                      className={FIELD_CLASS}
                    >
                      <option value="">All games</option>
                      {autoGames.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <select
                      value={autoSet}
                      onChange={(e) => setAutoSet(e.target.value)}
                      aria-label="Set filter"
                      className={FIELD_CLASS}
                    >
                      <option value="">All sets</option>
                      {autoSets.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <select
                      value={autoCondition}
                      onChange={(e) => setAutoCondition(e.target.value)}
                      aria-label="Condition filter"
                      className={FIELD_CLASS}
                    >
                      <option value="">All conditions</option>
                      {autoConditions.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <select
                      value={autoFinish}
                      onChange={(e) => setAutoFinish(e.target.value)}
                      aria-label="Finish filter"
                      className={FIELD_CLASS}
                    >
                      <option value="">All finishes</option>
                      {autoFinishes.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <select
                      value={autoLocation}
                      onChange={(e) => setAutoLocation(e.target.value)}
                      aria-label="Bin or location filter"
                      className={FIELD_CLASS}
                    >
                      <option value="">All bins</option>
                      {(workspace.storageLocations ?? []).map((loc) => (
                        <option key={loc.id} value={loc.id}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={autoMinPrice}
                      onChange={(e) => setAutoMinPrice(e.target.value)}
                      inputMode="decimal"
                      placeholder={`Min ${fmtMoney(0).replace(/[0-9.,\s]/g, '')}`}
                      aria-label="Minimum market price"
                      className={FIELD_CLASS}
                    />
                    <input
                      value={autoMaxPrice}
                      onChange={(e) => setAutoMaxPrice(e.target.value)}
                      inputMode="decimal"
                      placeholder={`Max ${fmtMoney(0).replace(/[0-9.,\s]/g, '')}`}
                      aria-label="Maximum market price"
                      className={FIELD_CLASS}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Cards / lot
                        <input
                          value={cardsPerLot}
                          onChange={(e) => setCardsPerLot(e.target.value)}
                          inputMode="numeric"
                          className={`${FIELD_CLASS} mt-1 px-2`}
                        />
                      </label>
                      <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Max lots
                        <input
                          value={maxLots}
                          onChange={(e) => setMaxLots(e.target.value)}
                          inputMode="numeric"
                          className={`${FIELD_CLASS} mt-1 px-2`}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex min-h-[44px] items-center gap-2 text-xs font-medium text-slate-700 sm:min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={noDuplicates}
                        onChange={(e) => setNoDuplicates(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                      No duplicates per lot
                    </label>
                    <label className="inline-flex min-h-[44px] items-center gap-2 text-xs font-medium text-slate-700 sm:min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={balanceValue}
                        onChange={(e) => setBalanceValue(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                      Balance value across lots
                    </label>
                  </div>
                </section>

                <section className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 sm:p-4">
                  {autoResult.lots.length > 0 ? (
                    <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
                      <div className="rounded-xl border border-emerald-100 bg-white/80 px-3 py-2.5">
                        <div className="text-[11px] text-emerald-700">Lot count</div>
                        <div className="mt-0.5 inline-flex items-center gap-1.5 text-sm font-bold text-emerald-950">
                          <Sparkles className="h-3.5 w-3.5" />
                          {autoResult.lots.length} lot
                          {autoResult.lots.length === 1 ? '' : 's'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-emerald-100 bg-white/80 px-3 py-2.5">
                        <div className="text-[11px] text-emerald-700">Cards / lot</div>
                        <div className="mt-0.5 text-sm font-bold tabular-nums text-emerald-950">
                          up to {Math.max(1, Number(cardsPerLot) || 1)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-emerald-100 bg-white/80 px-3 py-2.5">
                        <div className="text-[11px] text-emerald-700">Avg market value</div>
                        <div className="mt-0.5 text-sm font-bold tabular-nums text-emerald-950">
                          {renderMoney(autoResult.avgMarketValue)}
                        </div>
                      </div>
                      <div className="text-[11px] text-emerald-800 sm:col-span-3">
                        {autoResult.totalCardsUsed} cards used ·{' '}
                        {autoResult.leftoverCards} leftover card
                        {autoResult.leftoverCards === 1 ? '' : 's'}
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs font-medium text-emerald-900">
                      No complete lots yet. Add cards or lower cards per lot.
                    </div>
                  )}
                </section>

                {autoResult.lots.length > 0 && (
                  <div className="space-y-3">
                    <div className="grid max-h-[280px] gap-2 overflow-y-auto sm:grid-cols-2">
                      {autoResult.lots.map((lot, index) => {
                        const preview = autoLotPreviews[index];
                        const active = index === activeAutoIndex;
                        return (
                          <button
                            key={lot.index}
                            type="button"
                            onClick={() => setAutoIndex(index)}
                            className={`rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                              active
                                ? 'border-emerald-500 bg-emerald-50/60 shadow-sm'
                                : 'border-slate-200 bg-white hover:border-emerald-200 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900">
                                Lot {index + 1}
                              </span>
                              <span className="text-[11px] font-semibold tabular-nums text-emerald-700">
                                {fmtMoney(preview?.lotPricing.computedPrice ?? 0)}
                              </span>
                            </div>
                            <div className="mt-1 truncate text-[11px] text-slate-600">
                              {preview?.lotTitle || 'Untitled lot'}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                              <span>{lot.totalCards} cards</span>
                              <span aria-hidden="true">·</span>
                              <span>Market {fmtMoney(lot.totalMarketValue)}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {activeAutoLot && (
                      <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                        <h2 className="mb-2 text-sm font-semibold text-slate-900">
                          Lot {activeAutoIndex + 1} cards
                        </h2>
                        <div className="max-h-48 space-y-1.5 overflow-y-auto">
                          {activeAutoItems.map(({item, quantity}) => (
                            <div
                              key={item.id}
                              className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-[11px]"
                            >
                              <CardThumbnail
                                prefer="catalog"
                                size="sm"
                                catalogImageUrl={item.catalog_image_url}
                                scanImageUrl={item.scan_image_url}
                                watermarkedImageUrl={item.watermarked_image_url}
                                listingImageUrl={item.image_url}
                                alt={itemCardName(item)}
                                placeholderLabel={item.category}
                              />
                              <span className="min-w-0 flex-1 truncate text-slate-700">
                                {quantity}x {itemCardName(item)}{' '}
                                <span className="text-slate-400">· {item.condition}</span>
                              </span>
                              <span className="shrink-0 tabular-nums text-slate-500">
                                {fmtMoney(itemMarket(item) * quantity)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                )}
              </div>
            )}

            {tab === 'quick' && (
              <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Card count
                    <input
                      value={quickCount}
                      onChange={(e) => setQuickCount(e.target.value)}
                      inputMode="numeric"
                      className={`${FIELD_CLASS} mt-1`}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Game
                    <select
                      value={quickGame}
                      onChange={(e) => setQuickGame(e.target.value)}
                      className={`${FIELD_CLASS} mt-1`}
                    >
                      {[
                        'Pokemon',
                        'Magic: The Gathering',
                        'Yu-Gi-Oh!',
                        'One Piece',
                        'Lorcana',
                        'Sports',
                        'Mixed',
                      ].map((game) => (
                        <option key={game} value={game}>
                          {game}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Condition mix
                    <input
                      value={quickCondition}
                      onChange={(e) => setQuickCondition(e.target.value)}
                      placeholder="NM/LP Mix"
                      className={`${FIELD_CLASS} mt-1`}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    Flat price
                    <input
                      value={quickPrice}
                      onChange={(e) => setQuickPrice(e.target.value)}
                      inputMode="decimal"
                      className={`${FIELD_CLASS} mt-1`}
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700 md:col-span-2">
                    Notes (uncatalogued bulk details)
                    <textarea
                      value={quickNotes}
                      onChange={(e) => setQuickNotes(e.target.value)}
                      rows={3}
                      placeholder="e.g. Mostly holos and reverses, no energy cards, mixed sets."
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </label>
                </div>
                {!quickCountValid && (
                  <p className="mt-2 text-[11px] text-amber-700">
                    Enter a card count of at least 1 to continue.
                  </p>
                )}
              </section>
            )}
          </>
        )}

        {step === 2 && (
          <div className="grid gap-4 md:grid-cols-2">
            <section className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Pricing</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {tab === 'quick'
                    ? 'Set the flat price for this quick bulk lot.'
                    : 'Choose how the lot price is calculated from market value.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pricingOptions.map((option) => {
                  const active =
                    tab === 'quick'
                      ? option.id === 'flat'
                      : pricingMode === option.id;
                  const disabled = tab === 'quick' && option.id !== 'flat';
                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        setPricingMode(option.id);
                        setPricingValue(
                          option.id === 'percent_of_market'
                            ? '85'
                            : option.id === 'per_card'
                              ? '1.5'
                              : pricing.computedPrice > 0
                                ? pricing.computedPrice.toFixed(2)
                                : '0',
                        );
                      }}
                      className={`min-h-[44px] rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px] ${
                        active
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <div className="space-y-2">
                <label
                  htmlFor="lot-builder-pricing-value"
                  className="block text-xs font-medium text-slate-600"
                >
                  {tab === 'quick' || pricingMode === 'flat'
                    ? 'Flat price'
                    : pricingMode === 'per_card'
                      ? 'Rate per card'
                      : 'Percent of market'}
                </label>
                <div className="relative w-full max-w-[220px]">
                  {isCurrencyPricingInput && (
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                      {currencySymbol}
                    </span>
                  )}
                  <input
                    id="lot-builder-pricing-value"
                    value={tab === 'quick' ? quickPrice : pricingValue}
                    onChange={(e) =>
                      tab === 'quick'
                        ? setQuickPrice(e.target.value)
                        : setPricingValue(e.target.value)
                    }
                    inputMode="decimal"
                    className={`min-h-[44px] w-full rounded-xl border border-slate-200 bg-white py-2 text-left text-sm font-semibold tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 sm:min-h-[40px] ${
                      isCurrencyPricingInput ? 'pl-9 pr-3' : 'pl-3 pr-8'
                    }`}
                  />
                  {!isCurrencyPricingInput && (
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                      %
                    </span>
                  )}
                </div>
                {tab !== 'quick' && pricingMode === 'percent_of_market' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {PERCENT_PRESETS.map((preset) => {
                      const activePreset =
                        Math.abs(pricingValueNumber - preset) < 1e-9;
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={activePreset}
                          onClick={() => {
                            setPricingMode('percent_of_market');
                            setPricingValue(String(preset));
                          }}
                          className={`min-h-[44px] rounded-full border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[36px] ${
                            activePreset
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {preset}%
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 sm:p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                  List Price
                </div>
                <div className="mt-1 text-2xl font-bold leading-tight tabular-nums text-emerald-950 sm:text-3xl">
                  {fmtMoney(computedListPrice)}
                </div>
                <div className="mt-1 text-[11px] font-medium text-emerald-800/80">
                  {priceFormula}
                </div>
                {listPriceUsd && (
                  <div className="mt-0.5 text-[11px] text-emerald-800/60">
                    USD {listPriceUsd}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 sm:p-3">
                  <div className="text-[10px] text-slate-500 sm:text-[11px]">
                    Total Market
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-800 sm:text-sm">
                    {renderMoney(pricing.totalMarketValue)}
                  </div>
                </div>
                <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 sm:p-3">
                  <div className="text-[10px] text-slate-500 sm:text-[11px]">
                    Cost Basis
                  </div>
                  <div className="mt-1 text-xs font-semibold text-slate-800 sm:text-sm">
                    {renderMoney(pricing.totalCostBasis)}
                  </div>
                </div>
                <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 sm:p-3">
                  <div className="text-[10px] text-slate-500 sm:text-[11px]">
                    Est. Profit
                  </div>
                  <div
                    className={`mt-1 text-xs font-semibold sm:text-sm ${
                      estimatedProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {renderMoney(estimatedProfit)}
                  </div>
                </div>
              </div>
            </section>

            <section className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Photo &amp; Collage
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Square preview for eBay and Shopify listings.
                  </p>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold ${
                    imagePreview
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                  }`}
                >
                  {photoStatusLabel}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {tab !== 'quick' && (
                  <button
                    type="button"
                    disabled={collageBusy}
                    onClick={() => void handleGenerateCollage()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:opacity-50 sm:min-h-[38px]"
                  >
                    <Wand2 className="h-4 w-4" />
                    {collageBusy
                      ? 'Building collage...'
                      : imagePreview
                        ? 'Regenerate Collage'
                        : 'Generate Collage Photo'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={() => spreadInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:opacity-50 sm:min-h-[38px]"
                >
                  <Upload className="h-4 w-4" />
                  {photoBusy ? 'Uploading...' : 'Upload Spread Photo'}
                </button>
                <input
                  ref={spreadInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) =>
                    void handleSpreadUpload(e.target.files?.[0] ?? null)
                  }
                />
                {imagePreview && (
                  <button
                    type="button"
                    onClick={clearPhoto}
                    aria-label="Clear lot photo"
                    title="Clear lot photo"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 sm:min-h-[38px]"
                  >
                    <Trash2 className="h-4 w-4" />
                    Clear
                  </button>
                )}
              </div>
              {imageError && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  {imageError}
                </div>
              )}
              <div className="relative mx-auto aspect-square w-full max-w-[300px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-2">
                {collageBusy ? (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                    Building collage...
                  </div>
                ) : imagePreview ? (
                  <img
                    src={imagePreview}
                    alt="Lot preview"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center text-xs text-slate-400">
                    <ImagePlus className="h-7 w-7" />
                    Collage or spread photo preview
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
              <div className="flex flex-col gap-4 sm:flex-row">
                <div className="mx-auto aspect-square w-full max-w-[180px] shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 sm:mx-0">
                  {previewImageSrc ? (
                    <img
                      src={previewImageSrc}
                      alt="Lot listing preview"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-[11px] text-slate-400">
                      <ImagePlus className="h-6 w-6" />
                      No photo yet
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="lot-builder-title"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Listing title
                      </label>
                      <span
                        className={`text-[11px] font-medium tabular-nums ${
                          title.length >= 70
                            ? 'text-amber-600'
                            : 'text-slate-500'
                        }`}
                      >
                        {title.length}/80
                      </span>
                    </div>
                    <input
                      id="lot-builder-title"
                      value={title}
                      maxLength={80}
                      onChange={(e) => {
                        setTitleTouched(true);
                        setTitleDraft(e.target.value.slice(0, 80));
                      }}
                      className={`${FIELD_CLASS} mt-1 font-medium`}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700">
                      {summaryCards} card{summaryCards === 1 ? '' : 's'}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700">
                      {summaryCondition}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700">
                      {summaryGame} · {summarySet}
                    </span>
                    <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                      List {fmtMoney(computedListPrice)}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Manifest preview
                </h2>
                <span className="text-[11px] text-slate-500">
                  Included in listing description
                </span>
              </div>
              <div className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700 [&_h3]:mb-1 [&_h3]:font-bold [&_h4]:mt-2 [&_h4]:font-semibold [&_li]:ml-4 [&_li]:list-disc [&_p]:mb-1.5 [&_p]:text-slate-500">
                <div dangerouslySetInnerHTML={{__html: manifestHtml}} />
              </div>
            </section>

            {tab === 'auto' && autoLotPreviews.length > 1 && (
              <section className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Batch summary ({autoLotPreviews.length} lots)
                  </h2>
                  <span className="text-[11px] text-slate-500">
                    {summaryCards} cards total in active lot
                  </span>
                </div>
                <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
                  {autoLotPreviews.map((preview, index) => (
                    <button
                      key={preview.lot.index}
                      type="button"
                      onClick={() => setAutoIndex(index)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                        index === activeAutoIndex
                          ? 'border-emerald-300 bg-emerald-50/60'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-slate-800">
                          Lot {index + 1} · {preview.lotTitle}
                        </span>
                        <span className="block text-[11px] text-slate-500">
                          {preview.lot.totalCards} card
                          {preview.lot.totalCards === 1 ? '' : 's'}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums text-emerald-700">
                        {fmtMoney(preview.lotPricing.computedPrice)}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
