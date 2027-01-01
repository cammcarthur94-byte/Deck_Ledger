import {useEffect, useMemo, useRef, useState} from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Layers,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {Modal} from '@/src/components/ui/Modal';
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

function money(value: number): string {
  return `$${(Number.isFinite(value) ? value : 0).toFixed(2)}`;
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
  return item.image_url || item.scan_image_url || item.catalog_image_url || '';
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
  const [tab, setTab] = useState<BuilderTab>('manual');
  const [manualQty, setManualQty] = useState<Record<string, number>>({});
  const [pickerQuery, setPickerQuery] = useState('');
  const [pricingMode, setPricingMode] = useState<LotPricingMode>('percent_of_market');
  const [pricingValue, setPricingValue] = useState('85');
  const [titleDraft, setTitleDraft] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [manifestOpen, setManifestOpen] = useState(false);
  const [collageBusy, setCollageBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [imagePreview, setImagePreview] = useState('');
  const [imageError, setImageError] = useState('');
  const [saveBusy, setSaveBusy] = useState<'save' | 'list' | null>(null);
  const [formError, setFormError] = useState('');
  const [autoIndex, setAutoIndex] = useState(0);
  const spreadInputRef = useRef<HTMLInputElement>(null);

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
  const [quickTitle, setQuickTitle] = useState('');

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

  useEffect(() => {
    if (!open) return;
    const next: Record<string, number> = {};
    for (const id of initialSelectedIds ?? []) {
      const item = cardMap.get(id);
      if (!item || item.item_type === 'lot' || item.quantity <= 0) continue;
      next[id] = 1;
    }
    setManualQty(next);
    setTab('manual');
    setTitleDraft('');
    setTitleTouched(false);
    setImageUrl('');
    setImagePreview('');
    setImageError('');
    setFormError('');
    setAutoIndex(0);
    setPricingMode('percent_of_market');
    setPricingValue('85');
    setManifestOpen(false);
  }, [open, initialSelectedIds, cardMap]);

  const manualItems = useMemo(
    () =>
      Object.entries(manualQty)
        .map(([id, quantity]) => ({item: cardMap.get(id), quantity}))
        .filter((entry): entry is {item: InventoryItem; quantity: number} => Boolean(entry.item)),
    [manualQty, cardMap],
  );

  const autoPool = useMemo(() => singleCards.map(toLotPoolItem), [singleCards]);
  const autoGames = useMemo(
    () => Array.from(new Set(singleCards.map((i) => i.category).filter(Boolean))).sort(),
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
      Array.from(new Set(singleCards.map((i) => i.condition).filter(Boolean))).sort(),
    [singleCards],
  );
  const autoFinishes = useMemo(
    () =>
      Array.from(new Set(singleCards.map((i) => i.finish).filter(Boolean))).sort(),
    [singleCards],
  );

  const autoResult = useMemo(() => {
    if (!open || tab !== 'auto') {
      return {lots: [] as GeneratedLot[], totalCardsUsed: 0, leftoverCards: 0, avgMarketValue: 0};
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

  const activeAutoLot = autoResult.lots[Math.min(autoIndex, Math.max(0, autoResult.lots.length - 1))];
  const activeAutoItems = useMemo(() => {
    if (!activeAutoLot) return [] as Array<{item: InventoryItem; quantity: number}>;
    return activeAutoLot.components
      .map((component) => {
        const item = cardMap.get(component.inventoryItemId);
        return item ? {item, quantity: component.quantity} : null;
      })
      .filter((entry): entry is {item: InventoryItem; quantity: number} => Boolean(entry));
  }, [activeAutoLot, cardMap]);

  const quickCountNumber = Math.max(1, Math.floor(Number(quickCount) || 1));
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

  const effectivePricingMode: LotPricingMode = tab === 'quick' ? 'flat' : pricingMode;
  const effectivePricingValue = tab === 'quick' ? quickPriceNumber : pricingValueNumber;
  const computedListPrice =
    tab === 'quick' ? quickPriceNumber : pricing.computedPrice;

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
        ? manualItems.reduce((sum, entry) => sum + entry.quantity, 0)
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
        ? manualItems.reduce((sum, entry) => sum + entry.quantity, 0)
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
    activeAutoItems,
    activeAutoLot,
  ]);

  const pickerCards = useMemo(() => {
    const query = pickerQuery.trim().toLowerCase();
    return singleCards
      .filter((item) => !manualQty[item.id])
      .filter((item) => {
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
      .slice(0, 40);
  }, [singleCards, manualQty, pickerQuery]);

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
        setImageError('Could not load enough card images to build a collage (CORS or broken images). Upload a spread photo instead.');
        return;
      }
      const preview = await blobToDataUrl(blob);
      if (preview) setImagePreview(preview);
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
        setImageError('Collage preview generated. Cloud upload was unavailable; it will be saved as a preview image.');
      }
    } finally {
      setCollageBusy(false);
    }
  };

  const handleSpreadUpload = async (file: File | null) => {
    if (!file) return;
    setImageError('');
    setPhotoBusy(true);
    try {
      const preview = await blobToDataUrl(file);
      if (preview) setImagePreview(preview);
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
      if (components.length === 0) throw new Error('Select at least one card for the lot.');
      return [
        {
          clientId: makeClientId(),
          title: cleanTitle,
          game: manualItems[0]?.item.category || 'Mixed',
          setName: manualItems[0]?.item.set_name || 'Mixed Lot',
          conditionSummary:
            Array.from(new Set(manualItems.map((e) => e.item.condition).filter(Boolean))).join('/') ||
            'NM',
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
      throw new Error('Auto-generate found no complete lots. Lower cards per lot or widen the filters.');
    }
    return autoResult.lots.map((lot, index) => {
      const entries = lot.components
        .map((component) => {
          const item = cardMap.get(component.inventoryItemId);
          return item ? {item, quantity: component.quantity} : null;
        })
        .filter((entry): entry is {item: InventoryItem; quantity: number} => Boolean(entry));
      const components = lot.components.map((component) => ({
        inventoryItemId: component.inventoryItemId,
        quantity: component.quantity,
      }));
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
        clientId: makeClientId(),
        title: lotTitle,
        game: entries[0]?.item.category || 'Mixed',
        setName: entries[0]?.item.set_name || 'Mixed Lot',
        conditionSummary:
          Array.from(new Set(entries.map((e) => e.item.condition).filter(Boolean))).join('/') ||
          'NM',
        pricingMode,
        pricingValue: pricingValueNumber,
        listPrice: lotPricing.computedPrice,
        imageUrl: imageUrl || undefined,
        manifestHtml: lotManifest,
        components,
      };
    });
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

  const tabButtons: Array<{id: BuilderTab; label: string}> = [
    {id: 'manual', label: 'Manual Lot'},
    {id: 'auto', label: 'Auto-Generate Lots'},
    {id: 'quick', label: 'Quick Bulk Lot'},
  ];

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
      maxWidth="max-w-5xl"
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-[11px] text-slate-500 tabular-nums">
            List price {money(computedListPrice)} · {tab === 'quick' ? quickCountNumber : tab === 'manual' ? manualItems.reduce((s, e) => s + e.quantity, 0) : activeAutoLot?.totalCards ?? 0} cards
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <button
              type="button"
              disabled={Boolean(saveBusy)}
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(saveBusy)}
              onClick={() => void submit(false)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              {saveBusy === 'save' ? 'Saving...' : 'Save Lot(s)'}
            </button>
            <button
              type="button"
              disabled={Boolean(saveBusy)}
              onClick={() => void submit(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saveBusy === 'list' ? 'Saving & opening listing...' : 'Save & List Now'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1">
          {tabButtons.map((button) => (
            <button
              key={button.id}
              type="button"
              onClick={() => {
                setTab(button.id);
                setFormError('');
              }}
              className={`min-h-[40px] flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                tab === button.id
                  ? 'bg-white text-emerald-800 shadow-sm ring-1 ring-emerald-200'
                  : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
              }`}
            >
              {button.label}
            </button>
          ))}
        </div>

        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {formError}
          </div>
        )}

        {tab === 'manual' && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                Selected cards ({manualItems.length})
              </div>
              <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2">
                {manualItems.length === 0 ? (
                  <div className="px-2 py-4 text-center text-xs text-slate-500">
                    Pick singles below or select cards in Inventory first.
                  </div>
                ) : (
                  manualItems.map(({item, quantity}) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-2 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-800">{itemCardName(item)}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {[item.set_name, item.condition, money(itemMarket(item))].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setManualQuantity(item.id, quantity - 1)}
                          className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
                          aria-label={`Decrease ${itemCardName(item)}`}
                        >
                          -
                        </button>
                        <span className="w-6 text-center tabular-nums font-semibold">{quantity}</span>
                        <button
                          type="button"
                          disabled={quantity >= item.quantity}
                          onClick={() => setManualQuantity(item.id, quantity + 1)}
                          className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          aria-label={`Increase ${itemCardName(item)}`}
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => setManualQuantity(item.id, 0)}
                          className="min-h-[36px] min-w-[36px] rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          aria-label={`Remove ${itemCardName(item)}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="space-y-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Search single cards to add..."
                  className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2">
                {pickerCards.length === 0 ? (
                  <div className="px-2 py-4 text-center text-xs text-slate-500">No matching singles available.</div>
                ) : (
                  pickerCards.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setManualQuantity(item.id, 1)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-emerald-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-slate-800">{itemCardName(item)}</span>
                        <span className="block truncate text-[11px] text-slate-500">
                          {[item.set_name, item.condition, `Qty ${item.quantity}`, money(itemMarket(item))].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800">
                        Add
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'auto' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <select value={autoGame} onChange={(e) => {setAutoGame(e.target.value); setAutoSet('');}} className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800">
                <option value="">All games</option>
                {autoGames.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select value={autoSet} onChange={(e) => setAutoSet(e.target.value)} className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800">
                <option value="">All sets</option>
                {autoSets.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select value={autoCondition} onChange={(e) => setAutoCondition(e.target.value)} className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800">
                <option value="">All conditions</option>
                {autoConditions.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select value={autoFinish} onChange={(e) => setAutoFinish(e.target.value)} className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800">
                <option value="">All finishes</option>
                {autoFinishes.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select value={autoLocation} onChange={(e) => setAutoLocation(e.target.value)} className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800">
                <option value="">All bins</option>
                {workspace.storageLocations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
              </select>
              <input value={autoMinPrice} onChange={(e) => setAutoMinPrice(e.target.value)} inputMode="decimal" placeholder="Min $" className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800" />
              <input value={autoMaxPrice} onChange={(e) => setAutoMaxPrice(e.target.value)} inputMode="decimal" placeholder="Max $" className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800" />
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Cards / lot
                  <input value={cardsPerLot} onChange={(e) => setCardsPerLot(e.target.value)} inputMode="numeric" className="mt-0.5 min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800" />
                </label>
                <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Max lots
                  <input value={maxLots} onChange={(e) => setMaxLots(e.target.value)} inputMode="numeric" className="mt-0.5 min-h-[36px] w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800" />
                </label>
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex min-h-[36px] items-center gap-2 text-xs font-medium text-slate-700">
                <input type="checkbox" checked={noDuplicates} onChange={(e) => setNoDuplicates(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-emerald-600" />
                No duplicates per lot
              </label>
              <label className="inline-flex min-h-[36px] items-center gap-2 text-xs font-medium text-slate-700">
                <input type="checkbox" checked={balanceValue} onChange={(e) => setBalanceValue(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-emerald-600" />
                Balance value across lots
              </label>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
              {autoResult.lots.length > 0 ? (
                <span className="inline-flex flex-wrap items-center gap-1.5 font-semibold">
                  <Sparkles className="h-3.5 w-3.5" />
                  Will create {autoResult.lots.length} lot{autoResult.lots.length === 1 ? '' : 's'} of up to {Math.max(1, Number(cardsPerLot) || 1)} cards · Avg Market {money(autoResult.avgMarketValue)} · {autoResult.leftoverCards} leftover card{autoResult.leftoverCards === 1 ? '' : 's'}
                </span>
              ) : (
                <span>No complete lots yet. Add cards or lower cards per lot.</span>
              )}
            </div>
            {autoResult.lots.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {autoResult.lots.map((lot, index) => (
                    <button
                      key={lot.index}
                      type="button"
                      onClick={() => setAutoIndex(index)}
                      className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                        index === Math.min(autoIndex, autoResult.lots.length - 1)
                          ? 'border-emerald-500 bg-emerald-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Lot {index + 1} · {lot.totalCards} cards · {money(lot.totalMarketValue)}
                    </button>
                  ))}
                </div>
                {activeAutoLot && (
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 text-[11px]">
                    {activeAutoItems.map(({item, quantity}) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 rounded px-1.5 py-1">
                        <span className="truncate text-slate-700">{quantity}x {itemCardName(item)} <span className="text-slate-400">· {item.condition}</span></span>
                        <span className="shrink-0 tabular-nums text-slate-500">{money(itemMarket(item) * quantity)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'quick' && (
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-700">
              Card count
              <input value={quickCount} onChange={(e) => setQuickCount(e.target.value)} inputMode="numeric" className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Game
              <select value={quickGame} onChange={(e) => setQuickGame(e.target.value)} className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none">
                {['Pokemon', 'Magic: The Gathering', 'Yu-Gi-Oh!', 'One Piece', 'Lorcana', 'Sports', 'Mixed'].map((game) => (
                  <option key={game} value={game}>{game}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Condition mix
              <input value={quickCondition} onChange={(e) => setQuickCondition(e.target.value)} placeholder="NM/LP Mix" className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Flat price
              <input value={quickPrice} onChange={(e) => setQuickPrice(e.target.value)} inputMode="decimal" className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none" />
            </label>
            <label className="block text-xs font-semibold text-slate-700 md:col-span-2">
              Title
              <input value={titleTouched ? titleDraft : generatedTitle} onChange={(e) => {setTitleTouched(true); setTitleDraft(e.target.value.slice(0, 80));}} maxLength={80} className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none" />
            </label>
            <label className="block text-xs font-semibold text-slate-700 md:col-span-2">
              Notes (uncatalogued bulk details)
              <textarea value={quickNotes} onChange={(e) => setQuickNotes(e.target.value)} rows={2} placeholder="e.g. Mostly holos and reverses, no energy cards, mixed sets." className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none" />
            </label>
          </div>
        )}

        {tab !== 'quick' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="lot-builder-title" className="text-xs font-semibold text-slate-700">
                Listing title
              </label>
              <span className={`text-[11px] tabular-nums ${title.length > 80 ? 'text-red-600' : 'text-slate-500'}`}>
                {title.length}/80
              </span>
            </div>
            <input
              id="lot-builder-title"
              value={title}
              maxLength={80}
              onChange={(e) => {
                setTitleTouched(true);
                setTitleDraft(e.target.value);
              }}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        )}

        {/* Shared Pricing, Photo & Preview Panel */}
        <div className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 md:grid-cols-2">
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-800">Pricing</div>
            {tab !== 'quick' ? (
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    {id: 'percent_of_market', label: '% of Market'},
                    {id: 'per_card', label: 'Per-Card Rate'},
                    {id: 'flat', label: 'Flat Price'},
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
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
                    className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                      pricingMode === option.id
                        ? 'border-emerald-500 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-slate-500">Quick bulk lots use the Flat Price above.</div>
            )}
            {tab !== 'quick' && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium text-slate-600">
                  {pricingMode === 'percent_of_market' ? 'Percent' : pricingMode === 'per_card' ? 'Per card $' : 'Flat $'}
                </span>
                <input
                  value={pricingValue}
                  onChange={(e) => setPricingValue(e.target.value)}
                  inputMode="decimal"
                  className="min-h-[38px] w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-right text-xs font-semibold tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                <div className="text-slate-500">Total Market</div>
                <div className="font-semibold tabular-nums text-slate-800">{money(pricing.totalMarketValue)}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                <div className="text-slate-500">Cost Basis</div>
                <div className="font-semibold tabular-nums text-slate-800">{money(pricing.totalCostBasis)}</div>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5">
                <div className="text-emerald-700">List Price</div>
                <div className="font-bold tabular-nums text-emerald-900">{money(computedListPrice)}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                <div className="text-slate-500">Est. Profit</div>
                <div className={`font-semibold tabular-nums ${(tab === 'quick' ? quickPriceNumber : pricing.computedPrice) - pricing.totalCostBasis >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                  {money((tab === 'quick' ? quickPriceNumber : pricing.computedPrice) - pricing.totalCostBasis)}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-800">Photo</div>
            <div className="flex flex-wrap gap-2">
              {tab !== 'quick' && (
                <button
                  type="button"
                  disabled={collageBusy}
                  onClick={() => void handleGenerateCollage()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {collageBusy ? 'Building collage...' : 'Generate Collage Photo'}
                </button>
              )}
              <button
                type="button"
                disabled={photoBusy}
                onClick={() => spreadInputRef.current?.click()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {photoBusy ? 'Uploading...' : 'Upload Spread Photo'}
              </button>
              <input
                ref={spreadInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleSpreadUpload(e.target.files?.[0] ?? null)}
              />
            </div>
            {imageError && <div className="text-[11px] text-amber-700">{imageError}</div>}
            <div className="flex min-h-[108px] items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-white">
              {imagePreview ? (
                <div className="relative">
                  <img src={imagePreview} alt="Lot preview" className="max-h-40 object-contain" />
                  <button
                    type="button"
                    onClick={() => {setImagePreview(''); setImageUrl(''); setImageError('');}}
                    className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-slate-600 shadow hover:bg-white hover:text-red-600"
                    aria-label="Remove lot photo"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1 px-3 py-4 text-center text-[11px] text-slate-400">
                  <ImagePlus className="h-5 w-5" />
                  Collage or spread photo preview
                </div>
              )}
            </div>
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              onClick={() => setManifestOpen((prev) => !prev)}
              className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-emerald-800"
              aria-expanded={manifestOpen}
            >
              {manifestOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              Manifest preview
            </button>
            {manifestOpen && (
              <div className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700 [&_h3]:mb-1 [&_h3]:font-bold [&_h4]:mt-2 [&_h4]:font-semibold [&_li]:ml-4 [&_li]:list-disc [&_p]:mb-1.5 [&_p]:text-slate-500">
                <div dangerouslySetInnerHTML={{__html: manifestHtml}} />
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
