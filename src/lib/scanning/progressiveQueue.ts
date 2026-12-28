import type {ScanItem} from '@/src/types/domain';

export type ScanRowPhase =
  | 'queued'
  | 'scanning'
  | 'verifying'
  | 'retrying'
  | 'ready'
  | 'needs_review'
  | 'failed';

export function isRowPhasePending(phase?: ScanRowPhase): boolean {
  return (
    phase === 'queued' ||
    phase === 'scanning' ||
    phase === 'verifying' ||
    phase === 'retrying'
  );
}

/**
 * Maps a persisted Supabase `scan_items` row status + title into a UI `ScanRowPhase`
 * so paired-phone (QR) scans transition smoothly through Scanning -> Verifying -> Ready/Needs Review.
 */
export function deriveRowPhaseFromScanItem(
  item: Pick<ScanItem, 'status' | 'title'>,
  needsReview: boolean,
): ScanRowPhase {
  if (item.status === 'failed') {
    return 'failed';
  }
  if (item.status === 'processing') {
    const title = (item.title ?? '').trim();
    if (title && title !== 'Processing...' && title !== 'Queued') {
      return 'verifying';
    }
    return 'scanning';
  }
  return needsReview ? 'needs_review' : 'ready';
}

/**
 * Runs `worker` over `items` with at most `concurrency` tasks in flight at once.
 * Resolves each item independently without waiting for peers, and never aborts the
 * rest of the queue if an individual item throws.
 */
export async function runConcurrentQueue<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;

  const runWorker = async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) return;
      try {
        await worker(items[idx], idx);
      } catch {
        // Worker is responsible for recording per-item failure state; keep queue moving.
      }
    }
  };

  await Promise.all(Array.from({length: limit}, () => runWorker()));
}
