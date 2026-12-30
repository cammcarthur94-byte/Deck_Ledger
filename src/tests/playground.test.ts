import {describe, expect, it} from 'vitest';
import {
  computePriceRuleSandbox,
  computeRoiPlayground,
  INITIAL_PICK_ITEMS,
  recommendPlanForVolume,
  sortPickListWalkOrder,
} from '@/src/lib/landing/playground';

describe('Interactive Playground pure helpers', () => {
  it('ROI estimator scales currency and annual timeframe and recommends Starter/Pro/Store/Scale plans', () => {
    expect(recommendPlanForVolume(2000, 2).id).toBe('starter');
    expect(recommendPlanForVolume(2000, 3).id).toBe('shop_pro');
    expect(recommendPlanForVolume(7000, 4).id).toBe('shop_pro');
    expect(recommendPlanForVolume(12000, 5).id).toBe('store');
    expect(recommendPlanForVolume(25000, 6).id).toBe('scale');

    const monthlyUsd = computeRoiPlayground({
      cardsPerMonth: 1800,
      selectedChannels: ['shopify', 'ebay', 'tcgplayer'],
      avgCardValue: 15,
      currency: 'USD',
      timeframe: 'monthly',
    });
    expect(monthlyUsd.recommendedPlan.id).toBe('shop_pro');
    expect(monthlyUsd.hoursSaved).toBe(
      monthlyUsd.timeBreakdown.scanningHours +
        monthlyUsd.timeBreakdown.repricingHours +
        monthlyUsd.timeBreakdown.crossListingHours,
    );
    expect(monthlyUsd.roiMultiple).toBeGreaterThan(1);

    const annualCad = computeRoiPlayground({
      cardsPerMonth: 1800,
      selectedChannels: ['shopify', 'ebay', 'tcgplayer'],
      avgCardValue: 15,
      currency: 'CAD',
      timeframe: 'annual',
    });
    expect(annualCad.currencySymbol).toBe('CA$');
    expect(annualCad.hoursSaved).toBeGreaterThan(monthlyUsd.hoursSaved * 10);
    expect(annualCad.protectedMargin).toBeGreaterThan(monthlyUsd.protectedMargin * 12);
  });

  it('Price Rule sandbox locks list price at protected floor when markdown breaches margin and releases when off', () => {
    // Charizard ex (SIR): $48 market, $28 cost, eBay 13.25% + $0.30, $1.25 shipping, -40% markdown
    const guarded = computePriceRuleSandbox({
      marketPriceUsd: 48,
      costBasisUsd: 28,
      channelId: 'ebay',
      shippingCostUsd: 1.25,
      markdownPct: -40,
      floorGuardrailEnabled: true,
    });
    expect(guarded.rawTargetPrice).toBe(28.8);
    expect(guarded.guardrailTriggered).toBe(true);
    expect(guarded.listPrice).toBe(guarded.protectedFloorPrice);
    expect(guarded.netMarginPct).toBeGreaterThanOrEqual(20);
    expect(guarded.netProfit).toBeGreaterThanOrEqual(2);

    const unguarded = computePriceRuleSandbox({
      marketPriceUsd: 48,
      costBasisUsd: 28,
      channelId: 'ebay',
      shippingCostUsd: 1.25,
      markdownPct: -40,
      floorGuardrailEnabled: false,
    });
    expect(unguarded.guardrailTriggered).toBe(false);
    expect(unguarded.listPrice).toBe(28.8);
    expect(unguarded.netProfit).toBeLessThan(0);
  });

  it('Walk-order pick list sorts scattered chaos bins in warehouse order', () => {
    const sorted = sortPickListWalkOrder(INITIAL_PICK_ITEMS);
    expect(sorted.map((item) => item.binSlot)).toEqual([
      'A-#003',
      'A-#008',
      'B-#014',
      'B-#115',
      'C-#019',
      'C-#042',
    ]);
  });
});
