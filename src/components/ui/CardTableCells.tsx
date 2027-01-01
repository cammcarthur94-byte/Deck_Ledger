import {Image as ImageIcon, Sparkles, Store, X} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {TableDensity} from '@/src/components/ui/DataTable';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import {
  formatMoney,
  getMarketPriceAgeDays,
  isMarketPriceStale,
  type SupportedCurrency,
} from '@/src/lib/currency';
import {
  getInventoryCardName,
  getInventoryCollectorNumber,
  stripTrailingSetCode,
} from '@/src/lib/inventory/normalize';
import {
  type CatalogCardRecord,
  LOCAL_REFERENCE_CATALOG,
  normalizeCollectorNumber,
} from '@/src/lib/scanning/catalogVerifier';
import {sanitizeRarityValue} from '@/src/lib/scanning/decode-card-identifiers';
import {FINISH_LABELS, normalizeFinish} from '@/src/lib/scanning/foil-detection';
import type {InventoryItem, OrderPlatform} from '@/src/types/domain';
import {getSupabaseClient} from '@/src/lib/supabaseClient';
import {createFreshStorageSignedUrl, parseStorageSignedUrl} from '@/src/lib/images/storageImageUrl';

const signedImageCache = new Map<string, {url: string; fetchedAt: number}>();
const SIGNED_IMAGE_CACHE_MS = 30 * 60 * 1000;

function useFreshStorageImageUrl(src: string | null): string | null {
  const [resolved, setResolved] = useState<string | null>(null);

  useEffect(() => {
    setResolved(null);
    if (!src) return;
    const parsed = parseStorageSignedUrl(src);
    if (!parsed) return;
    const cacheKey = `${parsed.bucket}/${parsed.objectPath}`;
    const cached = signedImageCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < SIGNED_IMAGE_CACHE_MS) {
      setResolved(cached.url);
      return;
    }
    let cancelled = false;
    void createFreshStorageSignedUrl(getSupabaseClient(), src, 3600).then((fresh) => {
      if (cancelled || !fresh) return;
      signedImageCache.set(cacheKey, {url: fresh, fetchedAt: Date.now()});
      setResolved(fresh);
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

  return resolved ?? src;
}

export interface LightboxImageTarget {
  src: string;
  title: string;
  subtitle?: string;
}

const SHORT_GAME_LABELS: Record<string, string> = {
  'Magic: The Gathering': 'MTG',
  'Pokémon TCG': 'Pokémon',
  Pokémon: 'Pokémon',
  'Disney Lorcana': 'Lorcana',
  'One Piece': 'One Piece',
  'Yu-Gi-Oh!': 'Yu-Gi-Oh!',
  'Dragon Ball Super': 'DBS',
  'Star Wars: Unlimited': 'Star Wars',
  'Flesh and Blood': 'FaB',
  'Sports Cards': 'Sports',
  'Union Arena': 'Union Arena',
  'Gundam Card Game': 'Gundam',
  Gundam: 'Gundam',
  'Grand Archive': 'Grand Archive',
  'Final Fantasy TCG': 'FFTCG',
};

const GAME_PILL_STYLES: Record<string, string> = {
  MTG: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  Pokémon: 'bg-amber-50 text-amber-800 border-amber-200/80',
  Lorcana: 'bg-violet-50 text-violet-700 border-violet-200/80',
  'One Piece': 'bg-rose-50 text-rose-700 border-rose-200/80',
  'Yu-Gi-Oh!': 'bg-orange-50 text-orange-800 border-orange-200/80',
  'Star Wars': 'bg-sky-50 text-sky-700 border-sky-200/80',
  Sports: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  'Union Arena': 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200/80',
  Gundam: 'bg-cyan-50 text-cyan-800 border-cyan-200/80',
  'Grand Archive': 'bg-teal-50 text-teal-800 border-teal-200/80',
  FFTCG: 'bg-blue-50 text-blue-700 border-blue-200/80',
};

const RARITY_STYLES: Array<{match: RegExp; className: string}> = [
  {
    match: /(sir|special illustration|enchanted|alt art|manga|secret|mythic)/i,
    className: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  {
    match: /(ultra|super|holo rare|rare|sr|ur)/i,
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    match: /(uncommon|uc)/i,
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  {
    match: /(common|c\b)/i,
    className: 'bg-slate-50 text-slate-600 border-slate-200',
  },
];

export function shortenGameName(category: string): string {
  return SHORT_GAME_LABELS[category] ?? category;
}

function findLocalCatalogMatch(
  item: InventoryItem,
  setCode: string | null,
): CatalogCardRecord | null {
  const normTitle = getInventoryCardName(item).toLowerCase();
  const normSet = stripTrailingSetCode(item.set_name).toLowerCase();
  const normNum = normalizeCollectorNumber(getInventoryCollectorNumber(item));
  const normCode = (setCode ?? '').trim().toUpperCase();

  for (const entry of LOCAL_REFERENCE_CATALOG) {
    const entryCode = entry.setCode.trim().toUpperCase();
    const entrySet = entry.setName.trim().toLowerCase();
    const entryNum = normalizeCollectorNumber(entry.collectorNumber);
    const entryTitle = entry.cardName.trim().toLowerCase();

    const setMatches =
      (normCode && entryCode === normCode) || (normSet && entrySet === normSet);
    const numMatches = normNum && entryNum && normNum === entryNum;
    const titleMatches =
      normTitle === entryTitle ||
      normTitle.startsWith(`${entryTitle} `) ||
      entryTitle.startsWith(`${normTitle} `);

    if (setMatches && numMatches) {
      return entry;
    }
    if (setMatches && titleMatches) {
      return entry;
    }
    if (titleMatches && numMatches) {
      return entry;
    }
  }
  return null;
}

function inferRarityFromTitle(title: string): string | null {
  const trimmed = title.trim();
  if (/\bSIR\b/i.test(trimmed)) return 'Special Illustration Rare';
  if (/\bManga Rare\b/i.test(trimmed)) return 'Manga Rare';
  if (/\bEnchanted\b/i.test(trimmed)) return 'Enchanted';
  return null;
}

export function resolveInventoryThumbnailUrl(
  item: InventoryItem,
  catalogImageUrl?: string | null,
): string | null {
  if (item.image_url?.trim()) {
    return item.image_url.trim();
  }
  if (catalogImageUrl?.trim()) {
    return catalogImageUrl.trim();
  }
  const meta = extractCardMetadata(item);
  const catalogMatch = findLocalCatalogMatch(item, meta.setCode);
  if (catalogMatch?.imageUrl?.trim()) {
    return catalogMatch.imageUrl.trim();
  }
  if (item.tcgplayer_id?.trim()) {
    return `https://tcgplayer-cdn.tcgplayer.com/product/${encodeURIComponent(item.tcgplayer_id.trim())}_in_200x200.jpg`;
  }
  return null;
}

export function extractCardMetadata(item: InventoryItem): {
  setCode: string | null;
  rarity: string | null;
  edition: string | null;
  year: number | null;
  marketAgeTooltip: string;
} {
  // Parse setCode from SKU like PKM-PRE-161 -> PRE or MEW-054-0069 -> MEW
  const skuParts = item.sku.split('-').filter(Boolean);
  const genericGamePrefixes = new Set(['PKM', 'MTG', 'YGO', 'LOR', 'OP', 'SWU', 'FAB', 'DBS']);
  let setCode: string | null = null;
  if (skuParts.length >= 2) {
    const p0 = skuParts[0].toUpperCase();
    const p1 = skuParts[1].toUpperCase();
    if (/^\d+$/.test(p1)) {
      setCode = !genericGamePrefixes.has(p0) && p0.length <= 6 ? p0 : null;
    } else if (p1.length <= 6) {
      setCode = p1;
    }
  }

  // Parse rarity, edition & year if present in item.rarity or notes (e.g. "Chute BIN_1 · Rare · 2024")
  let rarity: string | null = sanitizeRarityValue(item.rarity);
  let edition: string | null = null;
  let year: number | null = null;
  const noteParts = (item.notes ?? '')
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of noteParts) {
    if (!year && /^(19|20)\d{2}$/.test(part)) {
      year = Number(part);
      continue;
    }
    if (!edition && /^(1st\s*ed(ition)?|limited\s*ed(ition)?|unlimited)$/i.test(part)) {
      edition = part;
      continue;
    }
    if (
      !rarity &&
      /^(sir|special illustration rare|mythic|mythic rare|rare|uncommon|common|alt art|enchanted|secret rare|ultra rare|super rare|ghost rare|starlight rare|quarter century secret rare|qcr|gold rare|ultimate rare|collector's rare|leader|promo|holo rare)$/i.test(
        part,
      )
    ) {
      rarity = part;
    }
  }

  // Fallback rarity from local catalog metadata or title suffix
  if (!rarity) {
    const catalogMatch = findLocalCatalogMatch(item, setCode);
    if (catalogMatch?.rarity) {
      rarity = catalogMatch.rarity;
    } else {
      rarity = inferRarityFromTitle(item.title);
    }
  }

  // Fallback year from created_at if not explicitly stored
  if (!year) {
    const createdYear = new Date(item.created_at).getFullYear();
    if (Number.isFinite(createdYear) && createdYear >= 1993 && createdYear <= 2100) {
      year = createdYear;
    }
  }

  const updatedMs = new Date(item.updated_at).getTime();
  const hoursAgo = Number.isFinite(updatedMs)
    ? Math.max(0, Math.floor((Date.now() - updatedMs) / 3_600_000))
    : 0;
  const ageText =
    hoursAgo < 1
      ? 'Updated just now'
      : hoursAgo < 24
        ? `Updated ${hoursAgo}h ago`
        : 'Updated today';
  const marketAgeTooltip = item.tcgplayer_id
    ? `TCGCSV · ${ageText}`
    : `Cache · ${ageText}`;

  return {setCode, rarity, edition, year, marketAgeTooltip};
}

export function CardThumbnailCell({
  src,
  title,
  subtitle,
  category,
  density,
  onOpenLightbox,
  tabIndex,
}: {
  src: string | null;
  title: string;
  subtitle?: string;
  category?: string;
  density: TableDensity;
  onOpenLightbox?: (target: LightboxImageTarget) => void;
  tabIndex?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const displaySrc = useFreshStorageImageUrl(src);

  useEffect(() => {
    setImgFailed(false);
  }, [displaySrc]);

  const sizeClass = density === 'compact' ? 'h-[44px] w-[32px]' : 'h-[56px] w-[40px]';

  if (!displaySrc || imgFailed) {
    const shortGame = category ? shortenGameName(category) : null;
    return (
      <div
        className={`${sizeClass} shrink-0 rounded-lg border border-slate-200 bg-slate-100 flex flex-col items-center justify-center gap-0.5 px-0.5 text-slate-400 select-none`}
        title={shortGame ? `${shortGame} · No card image yet` : 'No card image yet'}
      >
        <ImageIcon className="h-3.5 w-3.5 text-slate-400 shrink-0" />
        {shortGame && (
          <span className="max-w-full truncate text-[8px] font-semibold tracking-tight text-slate-500 leading-none">
            {shortGame}
          </span>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenLightbox?.({src: displaySrc, title, subtitle});
      }}
      title={`Zoom ${title}`}
      aria-label={`View larger image of ${title}`}
      tabIndex={tabIndex}
      className={`${sizeClass} group relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 hover:border-emerald-400 hover:shadow-sm motion-safe:transition-all motion-safe:duration-150`}
    >
      <img
        src={displaySrc}
        alt={title}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className="h-full w-full object-cover motion-safe:group-hover:scale-105 motion-safe:transition-transform motion-safe:duration-200"
      />
    </button>
  );
}

export function GamePill({category}: {category: string}) {
  const short = shortenGameName(category);
  const style =
    GAME_PILL_STYLES[short] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${style}`}
    >
      {short}
    </span>
  );
}

export function RarityBadge({rarity}: {rarity: string | null | undefined}) {
  if (!rarity) {
    return <span className="text-xs text-slate-400">—</span>;
  }
  const matched = RARITY_STYLES.find((r) => r.match.test(rarity));
  const style = matched?.className ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${style}`}
    >
      {rarity}
    </span>
  );
}

export function FinishBadge({finish}: {finish: string | null | undefined}) {
  const normalized = normalizeFinish(finish);
  if (normalized === 'unknown') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 whitespace-nowrap">
        Needs Review
      </span>
    );
  }

  const label = FINISH_LABELS[normalized] ?? finish ?? 'Normal';
  const style =
    normalized === 'normal'
      ? 'bg-slate-100 text-slate-700 border-slate-200'
      : 'bg-emerald-50 text-emerald-800 border-emerald-200';

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${style}`}
    >
      {normalized !== 'normal' && <Sparkles className="h-3 w-3 shrink-0" />}
      <span>{label}</span>
    </span>
  );
}

export function MarketPriceCell({
  amount,
  currency,
  usdFormatted,
  showUsdSubLabel,
  retailPrice,
  priceUpdatedAt,
  sourceTooltip,
  onNeedsPriceClick,
}: {
  amount: number | null;
  currency: SupportedCurrency;
  usdFormatted?: string | null;
  showUsdSubLabel?: boolean;
  retailPrice?: number | null;
  priceUpdatedAt?: string | null;
  sourceTooltip?: string;
  onNeedsPriceClick?: () => void;
}) {
  const formatted = formatMoney(amount, currency);

  if (amount === null || amount <= 0 || !formatted) {
    return (
      <div className="inline-flex flex-col items-end gap-1">
        <span className="text-xs tabular-nums text-slate-400">—</span>
        {onNeedsPriceClick ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onNeedsPriceClick();
            }}
            className="inline-flex min-h-[24px] items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100 motion-safe:transition-colors whitespace-nowrap"
          >
            Needs Price
          </button>
        ) : (
          <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap">
            Needs Price
          </span>
        )}
      </div>
    );
  }

  let deltaPct: number | null = null;
  if (typeof retailPrice === 'number' && retailPrice > 0 && amount > 0) {
    const pct = Math.round(((retailPrice - amount) / amount) * 100);
    if (Math.abs(pct) >= 5) {
      deltaPct = pct;
    }
  }

  const stalePrice = isMarketPriceStale(priceUpdatedAt);
  const ageDays = stalePrice ? getMarketPriceAgeDays(priceUpdatedAt) : null;
  const combinedTooltip = stalePrice
    ? `Price cache is ${ageDays} days old — double-check before repricing`
    : sourceTooltip;

  return (
    <div
      className="inline-flex flex-col items-end gap-0.5 text-right tabular-nums"
      title={combinedTooltip}
    >
      <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
        {formatted}
      </span>
      {(stalePrice || deltaPct !== null || (showUsdSubLabel && usdFormatted)) && (
        <div className="flex flex-wrap items-center justify-end gap-1">
          {showUsdSubLabel && usdFormatted && (
            <span className="text-[10px] text-slate-500 whitespace-nowrap">
              USD {usdFormatted}
            </span>
          )}
          {stalePrice && (
            <span
              className="rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0 text-[10px] font-semibold text-amber-800 whitespace-nowrap"
              title={`Price cache is ${ageDays} days old — double-check before repricing`}
            >
              {ageDays}d old
            </span>
          )}
          {deltaPct !== null && (
            <span
              className={`rounded-full px-1.5 py-0 text-[10px] font-semibold whitespace-nowrap ${
                deltaPct > 0
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-800'
              }`}
              title={`Your retail price is ${deltaPct > 0 ? `+${deltaPct}% above` : `${deltaPct}% below`} Est. Market Price`}
            >
              {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function MarketplaceBrandIcon({
  platform,
  className = 'h-4 w-4',
}: {
  platform: OrderPlatform;
  className?: string;
}) {
  if (platform === 'manual') {
    return <Store className={`${className} text-slate-600`} />;
  }
  return <MarketplaceLogo platform={platform} size="sm" className={className} />;
}

const CHANNEL_BADGE_INFO: Record<
  OrderPlatform,
  {label: string; className: string}
> = {
  shopify: {
    label: 'Shopify',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100',
  },
  ebay: {
    label: 'eBay',
    className: 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100',
  },
  square: {
    label: 'Square',
    className: 'bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200/70',
  },
  wix: {
    label: 'Wix',
    className: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
  },
  mana_pool: {
    label: 'Mana Pool',
    className: 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100',
  },
  woocommerce: {
    label: 'WooCommerce',
    className: 'bg-purple-50 text-purple-800 border-purple-200 hover:bg-purple-100',
  },
  tcgplayer: {
    label: 'TCGplayer',
    className: 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100',
  },
  cardmarket: {
    label: 'Cardmarket',
    className: 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100',
  },
  manual: {
    label: 'Direct',
    className: 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/70',
  },
};

export function MarketplaceChannelBadge({
  platform,
  onClick,
  title,
}: {
  platform: OrderPlatform;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
}) {
  const info = CHANNEL_BADGE_INFO[platform];
  const content = (
    <>
      <MarketplaceBrandIcon platform={platform} className="h-3.5 w-3.5 shrink-0" />
      <span>{info.label}</span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title ?? info.label}
        className={`inline-flex min-h-[26px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold motion-safe:transition-colors whitespace-nowrap ${info.className}`}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      title={title ?? info.label}
      className={`inline-flex min-h-[26px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${info.className}`}
    >
      {content}
    </span>
  );
}

export function CardImageLightboxModal({
  target,
  onClose,
}: {
  target: LightboxImageTarget | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, Boolean(target), onClose);

  useEffect(() => {
    if (!target || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [target]);

  if (!target) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={target.title}
    >
      <div
        ref={dialogRef}
        className="animate-modal-in relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{target.title}</h3>
            {target.subtitle && (
              <p className="text-xs text-slate-500 mt-0.5">{target.subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close image preview"
            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3 flex items-center justify-center rounded-xl bg-slate-50 p-3">
          <img
            src={target.src}
            alt={target.title}
            className="max-h-[calc(100dvh-10rem)] w-auto rounded-xl object-contain shadow-sm"
          />
        </div>
      </div>
    </div>
  );
}
