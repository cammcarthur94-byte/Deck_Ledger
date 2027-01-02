import {useEffect, useState} from 'react';
import {getSupabaseClient} from '@/src/lib/supabaseClient';
import {
  createFreshStorageSignedUrl,
  parseStorageSignedUrl,
} from '@/src/lib/images/storageImageUrl';

const signedImageCache = new Map<string, {url: string; fetchedAt: number}>();
const SIGNED_IMAGE_CACHE_MS = 30 * 60 * 1000;

/**
 * Resolves expired Supabase storage signed URLs to a fresh signed URL.
 * Non-storage URLs are returned unchanged.
 */
export function useFreshStorageImageUrl(src: string | null): string | null {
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
