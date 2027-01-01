import {Image as ImageIcon} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';

export type CardThumbnailPrefer = 'catalog' | 'scan' | 'listing';
export type CardThumbnailSize = 'sm' | 'md' | 'lg';

export interface CardThumbnailProps {
  catalogImageUrl?: string | null;
  scanImageUrl?: string | null;
  watermarkedImageUrl?: string | null;
  listingImageUrl?: string | null;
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
    'catalogImageUrl' | 'scanImageUrl' | 'watermarkedImageUrl' | 'listingImageUrl' | 'prefer'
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
  for (const raw of ordered) {
    if (!isValidHttpsUrl(raw)) continue;
    const url = raw.trim();
    if (seen.has(url)) continue;
    seen.add(url);
    result.push(url);
  }
  return result;
}

export function CardThumbnail({
  catalogImageUrl,
  scanImageUrl,
  watermarkedImageUrl,
  listingImageUrl,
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
        prefer,
      }),
    [catalogImageUrl, scanImageUrl, watermarkedImageUrl, listingImageUrl, prefer],
  );
  const candidatesKey = candidates.join('|');
  const [candidateIndex, setCandidateIndex] = useState(0);

  useEffect(() => {
    setCandidateIndex(0);
  }, [candidatesKey]);

  const currentSrc = candidates[candidateIndex];
  const sizeClass = SIZE_CLASSES[size];

  if (!currentSrc) {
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
        src={currentSrc}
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
