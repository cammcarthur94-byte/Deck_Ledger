import {describe, expect, it} from 'vitest';
import {
  computeAnalyticsSalesSummary,
  computeAnalyticsTimeline,
  computeChannelBreakdown,
  computeProfitWaterfall,
  computeSalesByGame,
  computeStockAgeBreakdown,
  computeTopMovers,
} from '@/src/lib/analytics/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {serializeCsv} from '@/src/lib/exports/marketplaceCsv';

describe('Shop Analytics Metrics & CSV Export', () => {
  it('computes sales summary, timeline, and profit waterfall cleanly', () => {
    const demo = createDemoWorkspace();
    const {filteredOrders, summary, cogsByOrderId} = computeAnalyticsSalesSummary(demo, 'all');
    const timeline = computeAnalyticsTimeline(filteredOrders, cogsByOrderId);
    const waterfall = computeProfitWaterfall(summary);

    expect(summary.gross).toBeGreaterThanOrEqual(0);
    expect(summary.orderCount).toBe(filteredOrders.length);
    expect(waterfall.map((w) => w.id)).toEqual(['gross', 'fees', 'shipping', 'cogs', 'net']);
    expect(waterfall[0].amount).toBe(summary.gross);
    expect(waterfall[4].amount).toBe(summary.netProfit);
    if (filteredOrders.length > 0) {
      expect(timeline.length).toBeGreaterThan(0);
    }
  });

  it('includes Shopify, eBay, Square, Wix, and In-Store / Direct in channel breakdown', () => {
    const demo = createDemoWorkspace();
    const {filteredOrders} = computeAnalyticsSalesSummary(demo, '30d');
    const channels = computeChannelBreakdown(demo, filteredOrders);

    expect(channels.map((c) => c.platform)).toEqual([
      'Shopify',
      'eBay',
      'Square',
      'Wix',
      'In-Store / Direct',
    ]);
  });

  it('ranks top movers and falls back to stock value when no orders exist in window', () => {
    const demo = createDemoWorkspace();
    const emptyOrders = computeTopMovers(demo, []);
    expect(emptyOrders.mode).toBe('stock_value');
    expect(emptyOrders.rows.length).toBeGreaterThan(0);
    expect(emptyOrders.rows.length).toBeLessThanOrEqual(5);
  });

  it('computes stock age buckets summing to 100% of active copies', () => {
    const demo = createDemoWorkspace();
    const age = computeStockAgeBreakdown(demo);

    expect(age.totalUnits).toBeGreaterThan(0);
    expect(age.buckets.map((b) => b.id)).toEqual(['0_30', '31_60', '61_90', '90_plus']);
    const bucketUnitSum = age.buckets.reduce((s, b) => s + b.units, 0);
    expect(bucketUnitSum).toBe(age.totalUnits);
  });

  it('sanitizes formula-injection prefixes when exporting analytics CSV', () => {
    const csv = serializeCsv(['Card', 'Value'], [['=SUM(A1:A2)', '42.50']]);
    expect(csv).toContain("'=SUM(A1:A2)");
  });

  it('aggregates sold revenue and net profit by game while excluding non-sold orders', () => {
    const demo = createDemoWorkspace();
    const {filteredOrders} = computeAnalyticsSalesSummary(demo, 'all');
    const byGame = computeSalesByGame(demo, filteredOrders);

    expect(byGame.length).toBeGreaterThan(0);
    for (const row of byGame) {
      expect(row.totalSales).toBeGreaterThan(0);
      expect(row.units).toBeGreaterThan(0);
      expect(row.orders).toBeGreaterThan(0);
    }
  });
});
