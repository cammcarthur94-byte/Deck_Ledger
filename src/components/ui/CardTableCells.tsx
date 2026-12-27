import {Image as ImageIcon, Sparkles, Store, X} from 'lucide-react';
import {useEffect} from 'react';
import type {TableDensity} from '@/src/components/ui/DataTable';
import {
  formatMoney,
  getMarketPriceAgeDays,
  isMarketPriceStale,
  type SupportedCurrency,
} from '@/src/lib/currency';
import {FINISH_LABELS, normalizeFinish} from '@/src/lib/scanning/foil-detection';
import type {InventoryItem, OrderPlatform} from '@/src/types/domain';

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
};

const GAME_PILL_STYLES: Record<string, string> = {
  MTG: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  Pokémon: 'bg-amber-50 text-amber-800 border-amber-200/80',
  Lorcana: 'bg-violet-50 text-violet-700 border-violet-200/80',
  'One Piece': 'bg-rose-50 text-rose-700 border-rose-200/80',
  'Yu-Gi-Oh!': 'bg-orange-50 text-orange-800 border-orange-200/80',
  'Star Wars': 'bg-sky-50 text-sky-700 border-sky-200/80',
  Sports: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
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

export function extractCardMetadata(item: InventoryItem): {
  setCode: string | null;
  rarity: string | null;
  year: number | null;
  marketAgeTooltip: string;
} {
  // Parse setCode from SKU like PKM-PRE-161 -> PRE
  const skuParts = item.sku.split('-').filter(Boolean);
  const setCode = skuParts.length >= 2 && skuParts[1].length <= 6 ? skuParts[1].toUpperCase() : null;

  // Parse rarity & year if present in notes (e.g. "Chute BIN_1 · Rare · 2024")
  let rarity: string | null = null;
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
    if (
      !rarity &&
      /^(sir|special illustration rare|mythic|mythic rare|rare|uncommon|common|alt art|enchanted|secret rare|ultra rare|super rare|leader|promo|holo rare)$/i.test(
        part,
      )
    ) {
      rarity = part;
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

  return {setCode, rarity, year, marketAgeTooltip};
}

export function CardThumbnailCell({
  src,
  title,
  subtitle,
  density,
  onOpenLightbox,
}: {
  src: string | null;
  title: string;
  subtitle?: string;
  density: TableDensity;
  onOpenLightbox?: (target: LightboxImageTarget) => void;
}) {
  const sizeClass = density === 'compact' ? 'h-[44px] w-[32px]' : 'h-[56px] w-[40px]';

  if (!src) {
    return (
      <div
        className={`${sizeClass} shrink-0 rounded-lg border border-dashed border-slate-200 bg-slate-50/80 flex flex-col items-center justify-center text-slate-300`}
        title="No card image yet"
      >
        <ImageIcon className="h-3.5 w-3.5" />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenLightbox?.({src, title, subtitle});
      }}
      title={`Zoom ${title}`}
      aria-label={`View larger image of ${title}`}
      className={`${sizeClass} group relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 hover:border-emerald-400 hover:shadow-sm motion-safe:transition-all motion-safe:duration-150`}
    >
      <img
        src={src}
        alt={title}
        loading="lazy"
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
      className="inline-flex flex-col items-end text-right tabular-nums whitespace-nowrap"
      title={combinedTooltip}
    >
      <div className="flex items-center justify-end gap-1.5">
        <span className="text-sm font-semibold text-slate-900">{formatted}</span>
        {stalePrice && (
          <span
            className="rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
            title={`Price cache is ${ageDays} days old — double-check before repricing`}
          >
            {ageDays}d old
          </span>
        )}
        {deltaPct !== null && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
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
      {showUsdSubLabel && usdFormatted && (
        <span className="text-[11px] text-slate-500">USD {usdFormatted}</span>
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
  if (platform === 'shopify') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
        <path
          d="M17.5 6.8c-.1-.5-.5-.8-.9-.8-.4 0-.8-.1-.8-.1s-.6-.6-.9-.9c-.2-.2-.5-.2-.7-.1l-.6.2C13.2 4 12.4 3 11.1 3c-.1 0-.2 0-.3.1-.5-.6-1.1-.8-1.6-.7-1.4.2-2.2 1.8-2.5 3.3l-1.9.6c-.5.2-.6.2-.6.7L2.5 19.3 15 21.6l6-1.3L17.5 6.8Z"
          fill="#95BF47"
        />
        <path
          d="M16.6 6c-.4 0-.8-.1-.8-.1s-.6-.6-.9-.9c-.1-.1-.2-.1-.3-.1V21.5l6-1.3-3.1-13.4c-.1-.5-.5-.8-.9-.8Z"
          fill="#5E8E3E"
        />
        <path
          d="M11.6 9.9l-.7 2.1s-.6-.3-1.4-.3c-1.1 0-1.2.7-1.2.9 0 1 2.5 1.3 2.5 3.6 0 1.8-1.1 2.9-2.6 2.9-1.8 0-2.7-1.1-2.7-1.1l.5-1.6s.9.8 1.7.8c.5 0 .7-.4.7-.7 0-1.2-2.1-1.3-2.1-3.3 0-1.7 1.2-3.4 3.7-3.4.9-.1 1.6.1 1.6.1Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }

  if (platform === 'ebay') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
        <rect x="2" y="4" width="20" height="16" rx="4" fill="#EFF6FF" stroke="#BFDBFE" />
        <text
          x="12"
          y="15"
          textAnchor="middle"
          fontSize="8.5"
          fontWeight="800"
          fontFamily="Open Sans, system-ui, sans-serif"
          fill="#2563EB"
        >
          eBay
        </text>
      </svg>
    );
  }

  if (platform === 'square') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
        <rect x="3" y="3" width="18" height="18" rx="4.5" fill="#0F172A" />
        <rect x="7" y="7" width="10" height="10" rx="2" fill="#FFFFFF" />
        <rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="#0F172A" />
      </svg>
    );
  }

  if (platform === 'wix') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none">
        <rect x="2" y="4" width="20" height="16" rx="4" fill="#FEF3C7" stroke="#FDE68A" />
        <path
          d="M5.8 9.2l1.9 6.2 1.6-4.5 1.6 4.5 1.9-6.2M14.5 9.2v6.2M16.5 9.2l3 6.2M19.5 9.2l-3 6.2"
          stroke="#B45309"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return <Store className={`${className} text-slate-600`} />;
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
  useEffect(() => {
    if (!target) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  if (!target) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={target.title}
    >
      <div
        className="animate-modal-in relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl"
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
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3 flex items-center justify-center rounded-xl bg-slate-50 p-3">
          <img
            src={target.src}
            alt={target.title}
            className="max-h-[65vh] w-auto rounded-xl object-contain shadow-sm"
          />
        </div>
      </div>
    </div>
  );
}
