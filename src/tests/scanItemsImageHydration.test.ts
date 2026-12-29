import type {SupabaseClient} from '@supabase/supabase-js';
import {describe, expect, it} from 'vitest';
import {
  listBatchScanItems,
  PAIRING_SCAN_ITEMS_LIST_COLUMNS,
} from '@/src/lib/scanning/pairingStore';
import {
  SCAN_ITEMS_LIST_COLUMNS,
  sanitizeRemoteImageUrl,
} from '@/src/lib/workspaceDb';

describe('Continuous Mobile Scan Image Hydration & Base64 Guard', () => {
  it('includes image_url in both workspaceDb and pairingStore scan_items column lists', () => {
    expect(SCAN_ITEMS_LIST_COLUMNS.split(',')).toContain('image_url');
    expect(PAIRING_SCAN_ITEMS_LIST_COLUMNS.split(',')).toContain('image_url');
  });

  it('preserves https:// Storage URLs while stripping inline data:image/ base64 payloads', async () => {
    const httpsUrl =
      'https://example.supabase.co/storage/v1/object/sign/card-photos/org-1/scan-1.webp?token=abc';
    expect(sanitizeRemoteImageUrl(httpsUrl)).toBe(httpsUrl);
    expect(sanitizeRemoteImageUrl('data:image/webp;base64,UklGRh4AAABXRUJQ')).toBeNull();
    expect(sanitizeRemoteImageUrl('  ')).toBeNull();

    const mockSupabase = {
      from: () => ({
        select: () => ({
          or: () => ({
            order: async () => ({
              data: [
                {
                  id: 'scan-1',
                  org_id: 'org-1',
                  session_id: 'batch-1',
                  batch_id: 'batch-1',
                  title: 'Pikachu',
                  image_url: httpsUrl,
                  status: 'matched',
                },
                {
                  id: 'scan-2',
                  org_id: 'org-1',
                  session_id: 'batch-1',
                  batch_id: 'batch-1',
                  title: 'Spoofed Base64',
                  image_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
                  status: 'matched',
                },
              ],
              error: null,
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    const items = await listBatchScanItems({
      batchId: 'batch-1',
      supabase: mockSupabase,
    });

    expect(items).toHaveLength(2);
    expect(items[0].image_url).toBe(httpsUrl);
    expect(items[1].image_url).toBeNull();
  });
});
