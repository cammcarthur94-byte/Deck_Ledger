import {describe, expect, it} from 'vitest';
import {
  deriveRowPhaseFromScanItem,
  isRowPhasePending,
  runConcurrentQueue,
} from '@/src/lib/scanning/progressiveQueue';

describe('progressive batch scanning queue', () => {
  it('runConcurrentQueue enforces max 3 in-flight workers and streams completions without waiting for slower items', async () => {
    let active = 0;
    let maxActive = 0;
    const completedOrder: number[] = [];

    const items = [
      {id: 1, delayMs: 80},
      {id: 2, delayMs: 10},
      {id: 3, delayMs: 40},
      {id: 4, delayMs: 15},
      {id: 5, delayMs: 5},
    ];

    await runConcurrentQueue(items, 3, async (item) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, item.delayMs));
      active -= 1;
      completedOrder.push(item.id);
    });

    expect(maxActive).toBeLessThanOrEqual(3);
    expect(completedOrder).toHaveLength(5);
    // Item 2 (10ms) must complete before Item 1 (80ms)
    expect(completedOrder.indexOf(2)).toBeLessThan(completedOrder.indexOf(1));
  });

  it('isolates per-item errors so remaining cards in the batch still complete', async () => {
    const succeeded: string[] = [];
    const failed: string[] = [];

    await runConcurrentQueue(['card-a', 'card-bad', 'card-b'], 3, async (id) => {
      if (id === 'card-bad') {
        failed.push(id);
        throw new Error('429 rate limit');
      }
      succeeded.push(id);
    });

    expect(succeeded).toEqual(['card-a', 'card-b']);
    expect(failed).toEqual(['card-bad']);
  });

  it('maps paired-phone scan_items statuses cleanly through Stage A (scanning), Stage B (verifying), Stage C (ready/needs_review), and failed', () => {
    expect(
      deriveRowPhaseFromScanItem({status: 'processing', title: 'Processing...'}, false),
    ).toBe('scanning');
    expect(
      deriveRowPhaseFromScanItem({status: 'processing', title: 'Charizard ex'}, false),
    ).toBe('verifying');
    expect(
      deriveRowPhaseFromScanItem({status: 'confirmed', title: 'Charizard ex'}, false),
    ).toBe('ready');
    expect(
      deriveRowPhaseFromScanItem({status: 'manual_review', title: 'Charizard ex'}, true),
    ).toBe('needs_review');
    expect(
      deriveRowPhaseFromScanItem({status: 'failed', title: 'Scan Failed'}, true),
    ).toBe('failed');

    expect(isRowPhasePending('queued')).toBe(true);
    expect(isRowPhasePending('scanning')).toBe(true);
    expect(isRowPhasePending('verifying')).toBe(true);
    expect(isRowPhasePending('retrying')).toBe(true);
    expect(isRowPhasePending('ready')).toBe(false);
    expect(isRowPhasePending('needs_review')).toBe(false);
    expect(isRowPhasePending('failed')).toBe(false);
  });
});
