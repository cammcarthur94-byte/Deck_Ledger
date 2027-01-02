import {ChevronRight} from 'lucide-react';
import {CardThumbnail} from '@/src/components/ui/CardThumbnail';
import {shortenGameName} from '@/src/components/ui/CardTableCells';
import {
  formatMoney,
  getDisplayMarketPrice,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {
  getInventoryCardName,
  getInventoryCollectorNumber,
} from '@/src/lib/inventory/normalize';
import {formatInventorySlotLabel} from '@/src/lib/locations/chaosInventory';
import {
  FINISH_LABELS,
  normalizeFinish,
} from '@/src/lib/scanning/foil-detection';
import type {InventoryItem, StorageLocation} from '@/src/types/domain';

export interface CompactInventoryCardProps {
  item: InventoryItem;
  location?: StorageLocation | null;
  currencyCtx: OrgCurrencyContext;
  thumbnailSrc: string | null;
  catalogImageUrl?: string | null;
  scanImageUrl?: string | null;
  watermarkedImageUrl?: string | null;
  listingImageUrl?: string | null;
  listingImageSource?: string | null;
  listPrice?: number | null;
  marketPrice?: number | null;
  photoSourceThreshold?: number | null;
  watermarkEnabled?: boolean | null;
  setCode: string | null;
  cardNumber?: string | null;
  rarity?: string | null;
  listed: boolean;
  imageSourceLabel?: string | null;
  onNeedsPriceClick?: () => void;
  onEdit?: () => void;
}

export function CompactCardThumb({
  src,
  catalogImageUrl,
  scanImageUrl,
  watermarkedImageUrl,
  listingImageUrl,
  listingImageSource,
  listPrice,
  marketPrice,
  photoSourceThreshold,
  watermarkEnabled,
  title,
  category,
}: {
  src?: string | null;
  catalogImageUrl?: string | null;
  scanImageUrl?: string | null;
  watermarkedImageUrl?: string | null;
  listingImageUrl?: string | null;
  listingImageSource?: string | null;
  listPrice?: number | null;
  marketPrice?: number | null;
  photoSourceThreshold?: number | null;
  watermarkEnabled?: boolean | null;
  title: string;
  category: string;
}) {
  return (
    <div className="shrink-0">
      <CardThumbnail
        catalogImageUrl={catalogImageUrl}
        scanImageUrl={scanImageUrl}
        watermarkedImageUrl={watermarkedImageUrl}
        listingImageUrl={listingImageUrl ?? src}
        listingImageSource={listingImageSource}
        listPrice={listPrice}
        marketPrice={marketPrice}
        photoSourceThreshold={photoSourceThreshold}
        watermarkEnabled={watermarkEnabled}
        prefer="catalog"
        alt={title}
        size="md"
        placeholderLabel={category ? shortenGameName(category) : null}
      />
    </div>
  );
}

export function CompactInventoryCard({
  item,
  location,
  currencyCtx,
  thumbnailSrc,
  catalogImageUrl,
  scanImageUrl,
  watermarkedImageUrl,
  listingImageUrl,
  listingImageSource,
  listPrice,
  marketPrice,
  photoSourceThreshold,
  watermarkEnabled,
  setCode,
  cardNumber,
  rarity,
  listed,
  imageSourceLabel,
  onNeedsPriceClick,
  onEdit,
}: CompactInventoryCardProps) {
  const currency = currencyCtx.baseCurrency;
  const title = getInventoryCardName(item);
  const displayNum = cardNumber ?? getInventoryCollectorNumber(item);
  const market = getDisplayMarketPrice(item, currencyCtx);
  const hasMarket = market.amount !== null && market.amount > 0 && Boolean(market.formatted);
  const slotLabel = formatInventorySlotLabel(item, location);

  const normalizedFinish = normalizeFinish(item.finish);
  const finishLabel =
    normalizedFinish === 'normal'
      ? 'Non-Foil'
      : normalizedFinish === 'unknown'
        ? 'Needs Review'
        : FINISH_LABELS[normalizedFinish] ?? item.finish ?? 'Non-Foil';
  const finishClass =
    normalizedFinish === 'normal'
      ? 'border-slate-200 bg-slate-100 text-slate-700'
      : normalizedFinish === 'unknown'
        ? 'border-amber-300 bg-amber-50 text-amber-800'
        : 'border-emerald-200 bg-emerald-50 text-emerald-800';

  const metaParts = [setCode, displayNum ? `#${displayNum.replace(/^#/, '')}` : null].filter(Boolean);

  return (
    <div
      role={onEdit ? 'button' : undefined}
      tabIndex={onEdit ? 0 : undefined}
      data-testid="mobile-inventory-card"
      onClick={
        onEdit
          ? (e) => {
              if ((e.target as HTMLElement).closest('button, input, select, label')) return;
              onEdit();
            }
          : undefined
      }
      onKeyDown={
        onEdit
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onEdit();
              }
            }
          : undefined
      }
      className={`flex items-start gap-3 p-3.5${
        onEdit
          ? ' cursor-pointer hover:bg-slate-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/40'
          : ''
      }`}
    >
      <div className="relative shrink-0">
        <CompactCardThumb
          src={thumbnailSrc}
          catalogImageUrl={catalogImageUrl}
          scanImageUrl={scanImageUrl}
          watermarkedImageUrl={watermarkedImageUrl}
          listingImageUrl={listingImageUrl}
          listingImageSource={listingImageSource}
          listPrice={listPrice}
          marketPrice={marketPrice}
          photoSourceThreshold={photoSourceThreshold}
          watermarkEnabled={watermarkEnabled}
          title={title}
          category={item.category}
        />
        {imageSourceLabel && (
          <span className="absolute bottom-0.5 left-0.5 right-0.5 truncate rounded bg-slate-900/80 px-1 py-0.5 text-center text-[8px] font-semibold leading-none text-white">
            {imageSourceLabel}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 truncate text-sm font-semibold leading-snug text-slate-900">
            {title}
          </div>
          <div className="shrink-0 text-right">
            {hasMarket ? (
              <>
                <div className="text-sm font-semibold tabular-nums whitespace-nowrap text-slate-900">
                  {market.formatted}
                </div>
                {market.showUsdSubLabel && market.usdFormatted && (
                  <div className="text-[10px] tabular-nums whitespace-nowrap text-slate-500">
                    USD {market.usdFormatted}
                  </div>
                )}
              </>
            ) : onNeedsPriceClick ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNeedsPriceClick();
                }}
                className="inline-flex min-h-[24px] items-center whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 transition-colors hover:bg-amber-100"
              >
                Needs Price
              </button>
            ) : (
              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                Needs Price
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
          {metaParts.length > 0 && (
            <span className="truncate tabular-nums">{metaParts.join(' · ')}</span>
          )}
          {item.condition && (
            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-slate-700">
              {item.condition}
            </span>
          )}
          <span
            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none whitespace-nowrap ${finishClass}`}
          >
            {finishLabel}
          </span>
          {rarity && (
            <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold leading-none text-slate-600">
              {rarity}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono-tabular text-[11px] font-semibold tabular-nums text-slate-700">
              {slotLabel}
            </span>
            <span className="inline-flex items-center whitespace-nowrap rounded-full border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
              ×{Math.max(0, item.quantity)}
            </span>
            {listed && item.list_price > 0 ? (
              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-800">
                {formatMoney(item.list_price, currency)}
              </span>
            ) : (
              <span className="inline-flex items-center whitespace-nowrap rounded-full border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                Unlisted
              </span>
            )}
          </div>
          {onEdit ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
              aria-label={`Edit ${title}`}
              className="-my-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-0.5 rounded-lg px-1.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <span>Edit</span>
              <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          ) : (
            <ChevronRight
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-slate-300"
            />
          )}
        </div>
      </div>
    </div>
  );
}
