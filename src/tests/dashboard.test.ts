import {describe, expect, it} from 'vitest';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  computeActiveListingBatches,
  computeCardPipeline,
  computeChannelHealth,
  computeChannelIssues,
  computeDashboardKpis,
  computeGameSnapshot,
  computeGettingStartedSteps,
  computeMonthlyScanAllowance,
  computeRecentActivityFeed,
  computeTodayActionQueue,
  computeTrendSeries,
  countNeedsReviewScanItems,
  groupGameSnapshotWithOther,
  isValidStorageImageUrl,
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
        kpis.aging90dCount +
        kpis.otherAlertsCount,
    ).toBe(kpis.alertsTotal);
  });

  it('validates storage image URLs and rejects data:image/ strings', () => {
    expect(isValidStorageImageUrl('https://cdn.example.com/cards/charizard.jpg')).toBe(true);
    expect(isValidStorageImageUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(false);
    expect(isValidStorageImageUrl('')).toBe(false);
    expect(isValidStorageImageUrl(null)).toBe(false);
  });

  it('unifies Needs Review counts between KPIs and Card Pipeline', () => {
    const demo = createDemoWorkspace();
    const kpis = computeDashboardKpis(demo);
    const pipeline = computeCardPipeline(demo);
    const needsReviewStage = pipeline.find((s) => s.id === 'needs_review');
    const unified = countNeedsReviewScanItems(demo.scanItems);

    expect(kpis.needsReviewCount).toBe(unified);
    expect(needsReviewStage?.count).toBe(unified);
  });

  it('computes channel health, active listing batches, and recent activity feed', () => {
    const demo = createDemoWorkspace();
    const health = computeChannelHealth(demo);
    expect(health.length).toBe(demo.marketplaceConnections.length);
    expect(health.every((h) => ['live', 'csv', 'attention', 'disconnected'].includes(h.status))).toBe(
      true,
    );

    const csvWorkspace: TenantWorkspace = {
      ...demo,
      marketplaceConnections: [
        {
          ...demo.marketplaceConnections[0],
          id: 'conn-tcg',
          platform: 'tcgplayer',
          status: 'connected',
          mode: 'live',
        },
        {
          ...demo.marketplaceConnections[0],
          id: 'conn-cm',
          platform: 'cardmarket',
          status: 'connected',
          mode: 'live',
        },
      ],
      syncQueue: [],
    };
    const csvHealth = computeChannelHealth(csvWorkspace);
    expect(csvHealth.map((h) => h.status)).toEqual(['csv', 'csv']);

    const withBatches: TenantWorkspace = {
      ...demo,
      listingBatches: [
        {
          id: 'batch-1',
          org_id: demo.organization.id,
          label: 'Evening Bulk Batch',
          target_channels: ['ebay'],
          status: 'partial_failure',
          total_jobs: 10,
          published_jobs: 8,
          failed_jobs: 2,
          created_at: '2026-12-29T10:00:00.000Z',
          updated_at: '2026-12-29T10:05:00.000Z',
        },
        {
          id: 'batch-2',
          org_id: demo.organization.id,
          label: 'Completed Batch',
          target_channels: ['shopify'],
          status: 'completed',
          total_jobs: 5,
          published_jobs: 5,
          failed_jobs: 0,
          created_at: '2026-12-28T10:00:00.000Z',
          updated_at: '2026-12-28T10:05:00.000Z',
        },
      ],
    };

    const active = computeActiveListingBatches(withBatches);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe('batch-1');

    const feed = computeRecentActivityFeed(withBatches, 5);
    expect(feed.length).toBeGreaterThan(0);
    expect(feed.length).toBeLessThanOrEqual(5);

    const queue = computeTodayActionQueue(demo, (amt) => `CA$${amt.toFixed(2)}`);
    expect(queue.length).toBeLessThanOrEqual(4);
  });

  it('surfaces channel issues in Today’s Action Queue and stays silent when channels are healthy', () => {
    const demo = createDemoWorkspace();
    const issues = computeChannelIssues(demo);
    expect(issues.some((issue) => issue.platform === 'ebay' && issue.kind === 'sync_alert')).toBe(true);
    const ebayIssue = issues.find((issue) => issue.platform === 'ebay' && issue.kind === 'sync_alert');
    expect(ebayIssue?.title).toBe('eBay has 1 sync alert');
    expect(ebayIssue?.severityLabel).toBe('Sync Alert');
    expect(ebayIssue?.ctaLabel).toBe('Review Sync');

    const queue = computeTodayActionQueue(demo, (amt) => `CA$${amt.toFixed(2)}`);
    const channelRow = queue.find((row) => row.id.startsWith('channel-issue:'));
    expect(channelRow?.categoryLabel).toBe('Sync Alert');
    expect(channelRow?.title).toBe('eBay has 1 sync alert');
    expect(channelRow?.ctaLabel).toBe('Review Sync');
    expect(channelRow?.targetView).toBe('marketplaces');

    const healthy: TenantWorkspace = {
      ...demo,
      marketplaceConnections: demo.marketplaceConnections.map((c) => ({
        ...c,
        status: 'connected',
        token_expires_at: '2099-01-01T00:00:00.000Z',
      })),
      syncQueue: [],
    };
    expect(computeChannelIssues(healthy)).toEqual([]);
    expect(
      computeTodayActionQueue(healthy, (amt) => `CA$${amt.toFixed(2)}`).some((row) =>
        row.id.startsWith('channel-issue:'),
      ),
    ).toBe(false);
  });

  it('reports expired or errored connections as Needs Reconnect with a Reconnect CTA', () => {
    const demo = createDemoWorkspace();
    const workspace: TenantWorkspace = {
      ...demo,
      syncQueue: [],
      marketplaceConnections: [
        {
          ...demo.marketplaceConnections[0],
          id: 'conn-wix',
          platform: 'wix',
          status: 'connected',
          token_expires_at: '2020-01-01T00:00:00.000Z',
        },
      ],
    };
    const issues = computeChannelIssues(workspace);
    expect(issues).toHaveLength(1);
    expect(issues[0].kind).toBe('reconnect');
    expect(issues[0].severityLabel).toBe('Needs Reconnect');
    expect(issues[0].title).toContain('Wix connection expired');
    expect(issues[0].ctaLabel).toBe('Reconnect');
    expect(issues[0].targetView).toBe('marketplaces');
  });
});
