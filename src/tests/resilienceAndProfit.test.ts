import {describe, expect, it} from 'vitest';
import {computeOrderAccounting} from '@/src/lib/analytics/metrics';
import {GeminiScannerError, analyzeCardCropsWithGemini} from '@/src/lib/gemini/server';
import {
  filterActiveInventory,
  filterTrashedInventory,
  restoreInventoryItem,
  softDeleteInventoryItem,
} from '@/src/lib/inventory/trash';
import {reportError} from '@/src/lib/observability/reportError';
import {runOptimisticEdit} from '@/src/lib/resilience/optimistic';
import {safePrepareScanImages} from '@/src/lib/scanning/cropRegions';
import type {InventoryItem, Order} from '@/src/types/domain';

const NOW = '2026-12-26T12:00:00.000Z';

describe('Resilience, Accounting Accuracy & Observability', () => {
  it('1. malformed JSON from Gemini triggers exactly one retry and succeeds on valid second response', async () => {
    let calls = 0;
    const res = await analyzeCardCropsWithGemini({
      crops: [{region: 'composite', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
      invokeGeminiPass: async () => {
        calls += 1;
        if (calls === 1) {
          throw new GeminiScannerError('Gemini returned malformed JSON for card recognition.', 502);
        }
        return {
          rawJson: {
            game: 'Pokémon',
            cardName: 'Pikachu',
            setName: 'Scarlet & Violet Base',
            setCode: 'SVI',
            collectorNumber: '025/198',
            rarity: 'Common',
            year: 2023,
            finish: 'normal',
            language: 'EN',
            languageConfidence: 98,
            conditionEstimate: 'NM',
            imageQuality: 'good',
            confidence: 95,
          },
        };
      },
    });

    expect(calls).toBe(2);
    expect(res.cardName).toBe('Pikachu');

    // Verify it caps at 1 retry and does not infinite loop
    let failCalls = 0;
    await expect(
      analyzeCardCropsWithGemini({
        crops: [{region: 'composite', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
        invokeGeminiPass: async () => {
          failCalls += 1;
          throw new GeminiScannerError('Gemini returned malformed JSON for card recognition.', 502);
        },
      }),
    ).rejects.toThrow('malformed JSON');
    expect(failCalls).toBe(2);
  });

  it('2. auto-warp failure falls back gracefully to the original image without stalling the queue', async () => {
    const blob = new Blob(['fake-jpeg-bytes'], {type: 'image/jpeg'});
    const prepared = await safePrepareScanImages(blob, {
      timeoutMs: 50,
      prepareFn: async () => {
        throw new Error('Canvas warp failed on unusual aspect ratio');
      },
    });

    expect(prepared.usedFallback).toBe(true);
    expect(prepared.fullFrontPreview?.dataUrl).toContain('data:');
    expect(prepared.includedRegions).toEqual(['full']);
  });

  it('3. order Take-Home Profit uses saved fx_rate_snapshot and subtracts shipping/packaging while excluding sales tax', () => {
    const order: Order = {
      id: 'ord-fx-1',
      org_id: 'org-1',
      platform: 'ebay',
      external_order_id: 'EBAY-500',
      buyer_name: 'Collector',
      status: 'paid',
      subtotal: 100,
      shipping_amount: 5,
      shipping_collected: 5,
      shipping_label_cost: 4.5,
      packaging_cost: 1.5,
      sales_tax: 13,
      fee_amount: 14,
      total_amount: 118, // 100 item + 5 shipping + 13 tax
      currency: 'USD',
      fx_rate_snapshot: 1.4,
      ordered_at: NOW,
      created_at: NOW,
      updated_at: NOW,
    };

    // In CAD (fx = 1.40):
    // grossExclTax = (118 * 1.4) - (13 * 1.4) = 165.20 - 18.20 = 147.00
    // fees = 14 * 1.4 = 19.60
    // shippingAndPackaging = (4.5 + 1.5) * 1.4 = 8.40
    // netProfit (with COGS 50 CAD) = 147.00 - 19.60 - 8.40 - 50 = 69.00
    const acct = computeOrderAccounting(order, 50);
    expect(acct.salesTax).toBe(18.2);
    expect(acct.grossExclTax).toBe(147);
    expect(acct.fees).toBe(19.6);
    expect(acct.shippingAndPackaging).toBe(8.4);
    expect(acct.netProfit).toBe(69);
  });

  it('4. optimistic inline edit failure rolls back to the previous cell value cleanly', async () => {
    let cellValue = 'NM';
    const ok = await runOptimisticEdit({
      previousValue: 'NM',
      nextValue: 'LP',
      applyState: (v) => {
        cellValue = v;
      },
      persist: async () => {
        throw new Error('Network error');
      },
    });

    expect(ok).toBe(false);
    expect(cellValue).toBe('NM');
  });

  it('5. soft-deleted cards stay excluded from active queries and return cleanly when restored', () => {
    const item: InventoryItem = {
      id: 'inv-trash-1',
      org_id: 'org-1',
      sku: 'PKM-001',
      category: 'Pokémon',
      title: 'Pikachu',
      set_name: '151',
      card_number: '025/165',
      condition: 'NM',
      finish: 'normal',
      language: 'EN',
      grading_company: null,
      grade_value: null,
      quantity: 1,
      is_bulk: false,
      cost_basis: 1,
      market_price: 2,
      list_price: 3,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      created_at: NOW,
      updated_at: NOW,
    };

    const deleted = softDeleteInventoryItem(item, NOW);
    expect(filterActiveInventory([deleted])).toHaveLength(0);
    expect(filterTrashedInventory([deleted], new Date(NOW).getTime() + 5 * 86_400_000)).toHaveLength(1);

    const restored = restoreInventoryItem(deleted, NOW);
    expect(restored.deleted_at).toBeNull();
    expect(filterActiveInventory([restored])).toHaveLength(1);
    expect(filterTrashedInventory([restored])).toHaveLength(0);
  });

  it('6. error logger scrubs tokens, API keys, emails, and base64 image payloads', () => {
    const err = new Error(
      'Failed for Bearer secret-jwt-123 with key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz123456 and user@example.com on data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAA==',
    );
    const report = reportError(err, 'test/scrub', {
      authorization: 'Bearer abc',
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      safeCount: 3,
    });

    expect(report.message).not.toContain('secret-jwt-123');
    expect(report.message).not.toContain('AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz123456');
    expect(report.message).not.toContain('user@example.com');
    expect(report.message).not.toContain('/9j/4AAQ');
    expect(report.metadata?.authorization).toBe('[REDACTED]');
    expect(report.metadata?.dataUrl).toBe('[REDACTED]');
    expect(report.metadata?.safeCount).toBe(3);
  });
});
