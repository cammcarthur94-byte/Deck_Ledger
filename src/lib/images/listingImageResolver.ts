export type ListingImageSource = 'auto' | 'scan' | 'catalog';
export type ResolvedListingImageSource = 'scan' | 'catalog' | null;

export interface ListingImageOrgSettings {
  photoSourceThreshold?: number | null;
  watermarkEnabled?: boolean | null;
  watermarkText?: string | null;
  watermarkPosition?: 'bottom-right' | 'bottom-left' | 'top-right' | 'center-subtle' | null;
  watermarkOpacity?: number | null;
}

export interface ListingImageCandidateItem {
  listing_image_source?: string | null;
  watermarked_image_url?: string | null;
  scan_image_url?: string | null;
  catalog_image_url?: string | null;
  image_url?: string | null;
  list_price?: number | null;
  market_price?: number | null;
}

export interface ListingImageSelection {
  url: string | null;
  source: ResolvedListingImageSource;
  requestedSource: ListingImageSource;
  hasScan: boolean;
  hasCatalog: boolean;
  usedWatermarked: boolean;
}

export const DEFAULT_PHOTO_SOURCE_THRESHOLD = 20;

export function sanitizeListingImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^data:/i.test(trimmed)) return null;
  if (!/^https:\/\//i.test(trimmed)) return null;
  return trimmed;
}

function normalizeRequestedSource(value: unknown): ListingImageSource {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'scan' || normalized === 'catalog') return normalized;
  return 'auto';
}

function normalizeThreshold(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_PHOTO_SOURCE_THRESHOLD;
  return parsed;
}

export function resolveListingImageSelection(
  item: ListingImageCandidateItem | null | undefined,
  orgSettings?: ListingImageOrgSettings | null,
): ListingImageSelection {
  const requestedSource = normalizeRequestedSource(item?.listing_image_source);
  const legacyUrl = sanitizeListingImageUrl(item?.image_url);
  const explicitScan = sanitizeListingImageUrl(item?.scan_image_url);
  const explicitCatalog = sanitizeListingImageUrl(item?.catalog_image_url);

  // If explicit catalog is absent, legacy image_url can stand in for either role.
  const scanUrl = explicitScan ?? (!explicitCatalog ? legacyUrl : null);
  const catalogUrl = explicitCatalog ?? legacyUrl ?? explicitScan;
  const watermarkedUrl = sanitizeListingImageUrl(item?.watermarked_image_url);

  const hasScan = Boolean(scanUrl);
  const hasCatalog = Boolean(catalogUrl);
  const threshold = normalizeThreshold(orgSettings?.photoSourceThreshold);
  const price = Number(item?.list_price ?? item?.market_price ?? 0);
  const autoUsesScan =
    Number.isFinite(price) && price >= threshold && hasScan;

  const effectiveSource: ListingImageSource =
    requestedSource === 'auto'
      ? autoUsesScan
        ? 'scan'
        : 'catalog'
      : requestedSource;

  if (effectiveSource === 'scan') {
    if (hasScan) {
      const canUseWatermarked =
        Boolean(orgSettings?.watermarkEnabled) && Boolean(watermarkedUrl);
      const url = canUseWatermarked ? watermarkedUrl : scanUrl;
      return {
        url,
        source: 'scan',
        requestedSource,
        hasScan,
        hasCatalog,
        usedWatermarked: canUseWatermarked,
      };
    }
    if (hasCatalog) {
      return {
        url: catalogUrl,
        source: 'catalog',
        requestedSource,
        hasScan,
        hasCatalog,
        usedWatermarked: false,
      };
    }
    return {
      url: null,
      source: null,
      requestedSource,
      hasScan,
      hasCatalog,
      usedWatermarked: false,
    };
  }

  if (hasCatalog) {
    return {
      url: catalogUrl,
      source: 'catalog',
      requestedSource,
      hasScan,
      hasCatalog,
      usedWatermarked: false,
    };
  }
  if (hasScan) {
    return {
      url: scanUrl,
      source: 'scan',
      requestedSource,
      hasScan,
      hasCatalog,
      usedWatermarked: false,
    };
  }
  return {
    url: null,
    source: null,
    requestedSource,
    hasScan,
    hasCatalog,
    usedWatermarked: false,
  };
}

/**
 * Resolves the image URL that should be published for a listing.
 * - 'scan': watermarked image (when enabled and present) → scan image → catalog image
 * - 'catalog': catalog image → scan image
 * - 'auto': scan for prices >= threshold when scan exists, otherwise catalog
 */
export function resolveListingImageUrl(
  item: ListingImageCandidateItem | null | undefined,
  orgSettings?: ListingImageOrgSettings | null,
): string | null {
  return resolveListingImageSelection(item, orgSettings).url;
}

/**
 * Chooses between a freshly resolved DB image and an image queued by the wizard.
 * An explicit Step 3 photo-source override (preferFallback) wins over stale DB
 * listing_image_source values.
 */
export function pickPublishImageCandidate(
  resolved: string | null | undefined,
  fallbackUrl: string,
  preferFallback = false,
): string | undefined {
  if (preferFallback) return fallbackUrl || resolved || undefined;
  return resolved || fallbackUrl || undefined;
}
