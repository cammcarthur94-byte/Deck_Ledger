import {describe, expect, it} from 'vitest';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  computeCardPipeline,
  computeDashboardKpis,
  computeGameSnapshot,
  computeGettingStartedSteps,
  computeMonthlyScanAllowance,
  computeTodayActionQueue,
  computeTrendSeries,
  groupGameSnapshotWithOther,
} from '@/src/lib/dashboard/metrics';
import type {TenantWorkspace} from '@/src/types/domain';

function createEmptyWorkspace(): TenantWorkspace {
  const demo = createDemoWorkspace();
  return {
    ...demo,
    organization: {
      ...demo.organization,
      plan_tier: 'starter',
    },
    storageLocations: [
      {
        ...demo.storageLocations[0],
        last_sequence_num: 0,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    ],
    inventoryItems: [],
    marketplaceConnections: demo.marketplaceConnections.map((c) => ({
      ...c,
      status: 'disconnected',
    })),
    marketplaceListings: [],
    orders: [],
    orderItems: [],
    repricingRules: [],
    repricingProposals: [],
    scanSessions: [],
    scanItems: [],
    syncQueue: [],
    buylistSessions: [],
    buylistItems: [],
  };
}

describe('Dashboard Command Center Metrics', () => {
  it('computes KPI summary with cost basis, margin, open orders value, and listed %', () => {
    const demo = createDemoWorkspace();
    const kpis = computeDashboardKpis(demo);

    expect(kpis.totalRetailValue).toBeGreaterThan(0);
    expect(kpis.totalCostBasis).toBeGreaterThan(0);
    expect(kpis.estimatedMarginPct).not.toBeNull();
    expect(kpis.listedStockPct).toBeGreaterThanOrEqual(0);
    expect(kpis.listedStockPct).toBeLessThanOrEqual(100);
    expect(kpis.openOrdersCount).toBeGreaterThanOrEqual(0);
    expect(kpis.openOrdersValue).toBeGreaterThanOrEqual(0);
    expect(kpis.alertsTotal).toBe(
      kpis.needsReviewCount +
        kpis.missingPriceCount +
        kpis.aging90dCount +
        kpis.pendingProposalsCount +
        kpis.failedSyncCount +
        kpis.priceOutlierCount,
    );
  });

  it('handles empty workspace KPIs safely without NaN or negative values', () => {
    const empty = createEmptyWorkspace();
    const kpis = computeDashboardKpis(empty);

    expect(kpis.totalRetailValue).toBe(0);
    expect(kpis.totalCostBasis).toBe(0);
    expect(kpis.estimatedMarginPct).toBeNull();
    expect(kpis.retailTrend30dPct).toBeNull();
    expect(kpis.openOrdersCount).toBe(0);
    expect(kpis.openOrdersValue).toBe(0);
    expect(kpis.activeListingsCount).toBe(0);
    expect(kpis.listedStockPct).toBe(0);
    expect(kpis.alertsTotal).toBe(0);
  });

  it('auto-checks getting started steps from workspace data and supports manual overrides', () => {
    const empty = createEmptyWorkspace();
    const incompleteSteps = computeGettingStartedSteps(empty);
    expect(incompleteSteps).toHaveLength(4);
    expect(incompleteSteps.every((s) => !s.completed)).toBe(true);

    const manualChecked = computeGettingStartedSteps(empty, {
      connect_marketplace: true,
    });
    expect(manualChecked[0].completed).toBe(true);
    expect(manualChecked[0].autoCompleted).toBe(false);

    const demo = createDemoWorkspace();
    const demoSteps = computeGettingStartedSteps(demo);
    expect(demoSteps.every((s) => s.autoCompleted && s.completed)).toBe(true);
  });

  it('builds 7D, 30D, and 90D trend series and detects empty sales state', () => {
    const empty = createEmptyWorkspace();
    const emptyTrend = computeTrendSeries(empty, '30d');
    expect(emptyTrend.points).toHaveLength(30);
    expect(emptyTrend.hasDataByMetric.revenue).toBe(false);
    expect(emptyTrend.hasDataByMetric.net_profit).toBe(false);
    expect(emptyTrend.hasDataByMetric.cards_added).toBe(false);

    const demo = createDemoWorkspace();
    const trend7d = computeTrendSeries(demo, '7d');
    const trend90d = computeTrendSeries(demo, '90d');
    expect(trend7d.points).toHaveLength(7);
    expect(trend90d.points).toHaveLength(90);
    expect(trend90d.totals.cards_added).toBeGreaterThan(0);
  });

  it('computes game snapshot slices summing cleanly and card pipeline stages', () => {
    const demo = createDemoWorkspace();
    const slices = computeGameSnapshot(demo);
    expect(slices.length).toBeGreaterThan(0);
    expect(slices[0].value).toBeGreaterThanOrEqual(slices[slices.length - 1].value);

    const pipeline = computeCardPipeline(demo);
    expect(pipeline.map((p) => p.id)).toEqual([
      'scanned',
      'needs_review',
      'in_storage',
      'listed',
      'sold',
    ]);
  });

  it('builds prioritized Today Action Queue capped at 5 items and monthly scan allowance', () => {
    const demo = createDemoWorkspace();
    const queue = computeTodayActionQueue(demo, (amt) => `CA$${amt.toFixed(2)}`);
    expect(queue.length).toBeGreaterThan(0);
    expect(queue.length).toBeLessThanOrEqual(5);

    const allowance = computeMonthlyScanAllowance(demo);
    expect(allowance.planTier).toBe('pro');
    expect(allowance.limit).toBe(8000);
    expect(allowance.remaining).toBe(allowance.limit - allowance.used);

    const empty = createEmptyWorkspace();
    const starterAllowance = computeMonthlyScanAllowance(empty);
    expect(starterAllowance.planTier).toBe('starter');
    expect(starterAllowance.limit).toBe(3000);
    expect(starterAllowance.used).toBe(0);
    expect(starterAllowance.status).toBe('healthy');
  });

  it('groups game snapshot slices beyond 5 into Other so percentages total 100%', () => {
    const slices = [
      {category: 'Pokémon TCG', shortName: 'Pokémon', value: 450, units: 45, valuePct: 45, unitsPct: 45, color: '#059669'},
      {category: 'Magic: The Gathering', shortName: 'MTG', value: 250, units: 25, valuePct: 25, unitsPct: 25, color: '#2563EB'},
      {category: 'Yu-Gi-Oh!', shortName: 'Yu-Gi-Oh!', value: 100, units: 10, valuePct: 10, unitsPct: 10, color: '#4F46E5'},
      {category: 'One Piece', shortName: 'One Piece', value: 60, units: 6, valuePct: 6, unitsPct: 6, color: '#D97706'},
      {category: 'Disney Lorcana', shortName: 'Lorcana', value: 50, units: 5, valuePct: 5, unitsPct: 5, color: '#0D9488'},
      {category: 'Digimon', shortName: 'Digimon', value: 50, units: 5, valuePct: 5, unitsPct: 5, color: '#64748B'},
      {category: 'Flesh and Blood', shortName: 'Flesh & Blood', value: 40, units: 4, valuePct: 4, unitsPct: 4, color: '#059669'},
    ];

    const grouped = groupGameSnapshotWithOther(slices, 5);
    expect(grouped).toHaveLength(6);
    expect(grouped[5].category).toBe('Other');
    expect(grouped[5].value).toBe(90);
    expect(grouped[5].units).toBe(9);
    expect(grouped.reduce((sum, s) => sum + s.valuePct, 0)).toBe(100);
    expect(grouped.reduce((sum, s) => sum + s.unitsPct, 0)).toBe(100);
  });

  it('exposes retailAdded30dValue, listedCopiesCount, and otherAlertsCount for KPI reconciliation', () => {
    const demo = createDemoWorkspace();
    const kpis = computeDashboardKpis(demo);

    expect(kpis.retailAdded30dValue).toBeGreaterThanOrEqual(0);
    expect(kpis.listedCopiesCount).toBeGreaterThanOrEqual(0);
    expect(
      kpis.needsReviewCount +
        kpis.missingPriceCount +
        kpis.aging90dCount +
        kpis.otherAlertsCount,
    ).toBe(kpis.alertsTotal);
  });
});
