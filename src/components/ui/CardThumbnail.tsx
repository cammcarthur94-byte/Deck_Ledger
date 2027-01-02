import {Image as ImageIcon} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {resolveListingImageSelection} from '@/src/lib/images/listingImageResolver';
import {useFreshStorageImageUrl} from '@/src/lib/images/useFreshStorageImageUrl';

export type CardThumbnailPrefer = 'catalog' | 'scan' | 'listing';
export type CardThumbnailSize = 'sm' | 'md' | 'lg';

export interface CardThumbnailProps {
  catalogImageUrl?: string | null;
  scanImageUrl?: string | null;
  watermarkedImageUrl?: string | null;
  listingImageUrl?: string | null;
  /** Optional TCGplayer product id used as a last-resort CDN image fallback. */
  tcgplayerId?: string | null;
  /**
   * When provided (or when price/threshold props are supplied), the shared
   * listing image resolver picks the primary photo using the user's
   * scan / catalog / Auto ($20+ Rule) settings before falling back.
   */
  listingImageSource?: string | null;
  listPrice?: number | null;
  marketPrice?: number | null;
  photoSourceThreshold?: number | null;
  watermarkEnabled?: boolean | null;
  prefer?: CardThumbnailPrefer;
  alt: string;
  size?: CardThumbnailSize;
  placeholderLabel?: string | null;
}

const SIZE_CLASSES: Record<CardThumbnailSize, string> = {
  sm: 'h-[44px] w-[32px]',
  md: 'h-[56px] w-[40px]',
  lg: 'h-[84px] w-[60px]',
};

function isValidHttpsUrl(value: string | null | undefined): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildCandidates(
  props: Pick<
    CardThumbnailProps,
    | 'catalogImageUrl'
    | 'scanImageUrl'
    | 'watermarkedImageUrl'
    | 'listingImageUrl'
    | 'tcgplayerId'
    | 'listingImageSource'
    | 'listPrice'
    | 'marketPrice'
    | 'photoSourceThreshold'
    | 'watermarkEnabled'
    | 'prefer'
  >,
): string[] {
  const catalog = props.catalogImageUrl;
  const scan = props.scanImageUrl;
  const watermarked = props.watermarkedImageUrl;
  const listing = props.listingImageUrl;
  let ordered: Array<string | null | undefined>;
  if (props.prefer === 'scan') {
    ordered = [scan, watermarked, listing, catalog];
  } else if (props.prefer === 'listing') {
    ordered = [listing, catalog, watermarked, scan];
  } else {
    ordered = [catalog, listing, watermarked, scan];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  const push = (raw: string | null | undefined) => {
    if (!isValidHttpsUrl(raw)) return;
    const url = raw.trim();
    if (seen.has(url)) return;
    seen.add(url);
    result.push(url);
  };

  // Shared resolver: honors scan / catalog / Auto ($20+ Rule) settings.
  const hasResolverInputs =
    props.listingImageSource !== undefined ||
    props.listPrice !== undefined ||
    props.marketPrice !== undefined ||
    props.photoSourceThreshold !== undefined;
  if (hasResolverInputs) {
    const selection = resolveListingImageSelection(
      {
        listing_image_source: props.listingImageSource ?? 'auto',
        catalog_image_url: catalog,
        scan_image_url: scan,
        image_url: listing,
        watermarked_image_url: watermarked,
        list_price: props.listPrice ?? null,
        market_price: props.marketPrice ?? null,
      },
      {
        photoSourceThreshold: props.photoSourceThreshold ?? null,
        watermarkEnabled: props.watermarkEnabled ?? null,
      },
    );
    push(selection.url);
  }

  for (const raw of ordered) {
    push(raw);
  }

  // Last-resort CDN fallback when the stored image URLs are missing or broken.
  const tcgId = typeof props.tcgplayerId === 'string' ? props.tcgplayerId.trim() : '';
  if (/^\d+$/.test(tcgId)) {
    const cdnUrl = `https://tcgplayer-cdn.tcgplayer.com/product/${tcgId}_in_200x200.jpg`;
    push(cdnUrl);
  }
  return result;
}

export function CardThumbnail({
  catalogImageUrl,
  scanImageUrl,
  watermarkedImageUrl,
  listingImageUrl,
  tcgplayerId,
  listingImageSource,
  listPrice,
  marketPrice,
  photoSourceThreshold,
  watermarkEnabled,
  prefer = 'catalog',
  alt,
  size = 'md',
  placeholderLabel,
}: CardThumbnailProps) {
  const candidates = useMemo(
    () =>
      buildCandidates({
        catalogImageUrl,
        scanImageUrl,
        watermarkedImageUrl,
        listingImageUrl,
        tcgplayerId,
        listingImageSource,
        listPrice,
        marketPrice,
        photoSourceThreshold,
        watermarkEnabled,
        prefer,
      }),
    [
      catalogImageUrl,
      scanImageUrl,
      watermarkedImageUrl,
      listingImageUrl,
      tcgplayerId,
      listingImageSource,
      listPrice,
      marketPrice,
      photoSourceThreshold,
      watermarkEnabled,
      prefer,
    ],
  );
  const candidatesKey = candidates.join('|');
  const [candidateIndex, setCandidateIndex] = useState(0);

  useEffect(() => {
    setCandidateIndex(0);
  }, [candidatesKey]);

  const currentSrc = candidates[candidateIndex] ?? null;
  const displaySrc = useFreshStorageImageUrl(currentSrc);
  const sizeClass = SIZE_CLASSES[size];

  if (!currentSrc || !displaySrc) {
    const label = placeholderLabel?.trim() || null;
    return (
      <div
        data-testid="card-thumbnail-placeholder"
        className={`${sizeClass} flex shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 px-0.5 text-slate-400 select-none`}
        title={label ? `${label} · No card image yet` : 'No card image yet'}
        aria-label={`${alt}: no image available`}
      >
        <ImageIcon className="h-4 w-4 shrink-0 text-slate-400" />
        {label && (
          <span className="max-w-full truncate text-[8px] font-semibold leading-none tracking-tight text-slate-500">
            {label}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} relative shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100`}
    >
      <img
        key={displaySrc}
        src={displaySrc}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => {
          setCandidateIndex((index) => Math.min(index + 1, candidates.length));
        }}
        className="h-full w-full object-contain"
      />
    </div>
  );
}
