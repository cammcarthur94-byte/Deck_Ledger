import {describe, expect, it} from 'vitest';
import {computeSalesAndProfitReport} from '@/src/lib/analytics/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';
import type {InventoryItem, Order, OrderItem, TenantWorkspace} from '@/src/types/domain';

const NOW_ISO = '2026-12-26T12:00:00.000Z';
const NOW_MS = new Date(NOW_ISO).getTime();

function makeWorkspaceWithOrders(
  orders: Order[],
  orderItems: OrderItem[],
  inventoryItems: InventoryItem[],
): TenantWorkspace {
  const base = createDemoWorkspace();
  return {
    ...base,
    orders,
    orderItems,
    inventoryItems,
  };
}

describe('Sales & Profit Reporting', () => {
  it('1. cleanly buckets orders into 7D, 14D, 30D, 60D, and 90D windows without off-by-one errors', () => {
    const daysAgoIso = (days: number) =>
      new Date(NOW_MS - days * 86_400_000).toISOString();

    const orders: Order[] = [
      {
        id: 'o-3d',
        org_id: 'org-report',
        platform: 'ebay',
        external_order_id: 'E-3',
        buyer_name: 'A',
        status: 'paid',
        subtotal: 20,
        shipping_amount: 0,
        fee_amount: 2,
        total_amount: 20,
        ordered_at: daysAgoIso(3),
        created_at: daysAgoIso(3),
        updated_at: daysAgoIso(3),
      },
      {
        id: 'o-10d',
        org_id: 'org-report',
        platform: 'shopify',
        external_order_id: 'S-10',
        buyer_name: 'B',
        status: 'paid',
        subtotal: 30,
        shipping_amount: 0,
        fee_amount: 1,
        total_amount: 30,
        ordered_at: daysAgoIso(10),
        created_at: daysAgoIso(10),
        updated_at: daysAgoIso(10),
      },
      {
        id: 'o-25d',
        org_id: 'org-report',
        platform: 'square',
        external_order_id: 'SQ-25',
        buyer_name: 'C',
        status: 'paid',
        subtotal: 40,
        shipping_amount: 0,
        fee_amount: 1,
        total_amount: 40,
        ordered_at: daysAgoIso(25),
        created_at: daysAgoIso(25),
        updated_at: daysAgoIso(25),
      },
      {
        id: 'o-45d',
        org_id: 'org-report',
        platform: 'wix',
        external_order_id: 'W-45',
        buyer_name: 'D',
        status: 'paid',
        subtotal: 50,
        shipping_amount: 0,
        fee_amount: 2,
        total_amount: 50,
        ordered_at: daysAgoIso(45),
        created_at: daysAgoIso(45),
        updated_at: daysAgoIso(45),
      },
      {
        id: 'o-75d',
        org_id: 'org-report',
        platform: 'ebay',
        external_order_id: 'E-75',
        buyer_name: 'E',
        status: 'paid',
        subtotal: 60,
        shipping_amount: 0,
        fee_amount: 6,
        total_amount: 60,
        ordered_at: daysAgoIso(75),
        created_at: daysAgoIso(75),
        updated_at: daysAgoIso(75),
      },
    ];

    const ws = makeWorkspaceWithOrders(orders, [], []);
    expect(computeSalesAndProfitReport({workspace: ws, timeframe: '7d', nowMs: NOW_MS}).orderCount).toBe(1);
    expect(computeSalesAndProfitReport({workspace: ws, timeframe: '14d', nowMs: NOW_MS}).orderCount).toBe(2);
    expect(computeSalesAndProfitReport({workspace: ws, timeframe: '30d', nowMs: NOW_MS}).orderCount).toBe(3);
    expect(computeSalesAndProfitReport({workspace: ws, timeframe: '60d', nowMs: NOW_MS}).orderCount).toBe(4);
    expect(computeSalesAndProfitReport({workspace: ws, timeframe: '90d', nowMs: NOW_MS}).orderCount).toBe(5);
  });

  it('2. calculates Total Sales, Cards Sold, AOV, Marketplace Fees, Net Profit, and Margin % accurately', () => {
    const inv: InventoryItem = {
      id: 'inv-1',
      org_id: 'org-report',
      sku: 'PKM-1',
      category: 'Pokémon',
      title: 'Charizard',
      set_name: '151',
      card_number: '006',
      condition: 'NM',
      finish: 'holo',
      language: 'EN',
      grading_company: null,
      grade_value: null,
      quantity: 10,
      is_bulk: false,
      cost_basis: 15,
      market_price: 50,
      list_price: 50,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    };

    const orders: Order[] = [
      {
        id: 'ord-1',
        org_id: 'org-report',
        platform: 'ebay',
        external_order_id: 'EB-1',
        buyer_name: 'Buyer 1',
        status: 'paid',
        subtotal: 100,
        shipping_amount: 4,
        shipping_label_cost: 4,
        packaging_cost: 1,
        fee_amount: 13,
        total_amount: 100,
        ordered_at: NOW_ISO,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'ord-2',
        org_id: 'org-report',
        platform: 'shopify',
        external_order_id: 'SH-2',
        buyer_name: 'Buyer 2',
        status: 'paid',
        subtotal: 50,
        shipping_amount: 0,
        shipping_label_cost: 0,
        packaging_cost: 0,
        fee_amount: 2,
        total_amount: 50,
        ordered_at: NOW_ISO,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
    ];

    const lines: OrderItem[] = [
      {
        id: 'l-1',
        org_id: 'org-report',
        order_id: 'ord-1',
        inventory_item_id: 'inv-1',
        sku: 'PKM-1',
        title: 'Charizard',
        quantity: 2,
        unit_price: 50,
        created_at: NOW_ISO,
      },
      {
        id: 'l-2',
        org_id: 'org-report',
        order_id: 'ord-2',
        inventory_item_id: 'inv-1',
        sku: 'PKM-1',
        title: 'Charizard',
        quantity: 1,
        unit_price: 50,
        created_at: NOW_ISO,
      },
    ];

    const ws = makeWorkspaceWithOrders(orders, lines, [inv]);
    const report = computeSalesAndProfitReport({
      workspace: ws,
      timeframe: '30d',
      nowMs: NOW_MS,
    });

    // Total Sales = 100 + 50 = 150
    // Cards Sold = 2 + 1 = 3
    // AOV = 150 / 2 = 75
    // Fees = 13 + 2 = 15 (10%)
    // Shipping/Pkg = 5
    // COGS = 3 * 15 = 45
    // Net Profit = 150 - 15 - 5 - 45 = 85
    // Margin % = (85 / 150) * 100 = 56.7%
    expect(report.totalSales).toBe(150);
    expect(report.cardsSold).toBe(3);
    expect(report.aov).toBe(75);
    expect(report.marketplaceFees).toBe(15);
    expect(report.effectiveFeePct).toBe(10);
    expect(report.netProfit).toBe(85);
    expect(report.marginPct).toBe(56.7);
  });

  it('3. 0 orders produces null (displayable as —) for AOV and Margin %, never NaN or Infinity', () => {
    const ws = makeWorkspaceWithOrders([], [], []);
    const report = computeSalesAndProfitReport({
      workspace: ws,
      timeframe: '7d',
      nowMs: NOW_MS,
    });

    expect(report.orderCount).toBe(0);
    expect(report.totalSales).toBe(0);
    expect(report.aov).toBeNull();
    expect(report.marginPct).toBeNull();
    expect(report.effectiveFeePct).toBeNull();
  });

  it('4. multi-currency orders use stored fx_rate_snapshot and exclude sales_tax from Total Sales and Net Profit', () => {
    const order: Order = {
      id: 'ord-fx',
      org_id: 'org-report',
      platform: 'ebay',
      external_order_id: 'EB-FX',
      buyer_name: 'US Buyer',
      status: 'paid',
      subtotal: 100,
      shipping_amount: 5,
      shipping_collected: 5,
      shipping_label_cost: 4,
      packaging_cost: 1,
      sales_tax: 10,
      fee_amount: 15,
      total_amount: 115, // 100 + 5 + 10 tax
      currency: 'USD',
      fx_rate_snapshot: 1.4,
      ordered_at: NOW_ISO,
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    };

    const ws = makeWorkspaceWithOrders([order], [], []);
    const report = computeSalesAndProfitReport({
      workspace: ws,
      timeframe: '30d',
      nowMs: NOW_MS,
    });

    // Total Sales (excl. tax) = (115 * 1.4) - (10 * 1.4) = 161 - 14 = 147
    // Fees = 15 * 1.4 = 21
    // Shipping/Pkg = (4 + 1) * 1.4 = 7
    // Net Profit = 147 - 21 - 7 = 119
    expect(report.salesTaxCollected).toBe(14);
    expect(report.totalSales).toBe(147);
    expect(report.marketplaceFees).toBe(21);
    expect(report.shippingAndPackaging).toBe(7);
    expect(report.netProfit).toBe(119);
  });

  it('5. groups sold cards into Sales by Card Value buckets accurately', () => {
    const order: Order = {
      id: 'ord-buckets',
      org_id: 'org-report',
      platform: 'shopify',
      external_order_id: 'SH-B',
      buyer_name: 'Collector',
      status: 'paid',
      subtotal: 138.5,
      shipping_amount: 0,
      fee_amount: 0,
      total_amount: 138.5,
      ordered_at: NOW_ISO,
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    };
    const lines: OrderItem[] = [
      {
        id: 'b-1',
        org_id: 'org-report',
        order_id: 'ord-buckets',
        inventory_item_id: null,
        sku: 'C-1',
        title: 'Common',
        quantity: 2,
        unit_price: 0.5, // Under $1.00 -> $1.00
        created_at: NOW_ISO,
      },
      {
        id: 'b-2',
        org_id: 'org-report',
        order_id: 'ord-buckets',
        inventory_item_id: null,
        sku: 'C-2',
        title: 'Holo',
        quantity: 1,
        unit_price: 3.5, // $1.00 - $4.99
        created_at: NOW_ISO,
      },
      {
        id: 'b-3',
        org_id: 'org-report',
        order_id: 'ord-buckets',
        inventory_item_id: null,
        sku: 'C-3',
        title: 'Full Art',
        quantity: 1,
        unit_price: 9.0, // $5.00 - $9.99
        created_at: NOW_ISO,
      },
      {
        id: 'b-4',
        org_id: 'org-report',
        order_id: 'ord-buckets',
        inventory_item_id: null,
        sku: 'C-4',
        title: 'Alt Art',
        quantity: 1,
        unit_price: 125.0, // $100.00+
        created_at: NOW_ISO,
      },
    ];

    const ws = makeWorkspaceWithOrders([order], lines, []);
    const report = computeSalesAndProfitReport({
      workspace: ws,
      timeframe: '30d',
      nowMs: NOW_MS,
    });

    const byId = Object.fromEntries(
      report.salesByValueBuckets.map((b) => [b.id, b]),
    );
    expect(byId.under_1.cardsSold).toBe(2);
    expect(byId.under_1.totalSales).toBe(1);
    expect(byId['1_to_4_99'].cardsSold).toBe(1);
    expect(byId['1_to_4_99'].totalSales).toBe(3.5);
    expect(byId['5_to_9_99'].cardsSold).toBe(1);
    expect(byId['5_to_9_99'].totalSales).toBe(9);
    expect(byId['100_plus'].cardsSold).toBe(1);
    expect(byId['100_plus'].totalSales).toBe(125);
  });

  it('6. strictly reports on sold orders (paid/packed/shipped) and excludes pending, canceled, and refunded orders', () => {
    const orders: Order[] = [
      {
        id: 'o-paid',
        org_id: 'org-report',
        platform: 'ebay',
        external_order_id: 'E-1',
        buyer_name: 'A',
        status: 'paid',
        subtotal: 50,
        shipping_amount: 0,
        fee_amount: 5,
        total_amount: 50,
        ordered_at: NOW_ISO,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'o-shipped',
        org_id: 'org-report',
        platform: 'shopify',
        external_order_id: 'S-1',
        buyer_name: 'B',
        status: 'shipped',
        subtotal: 40,
        shipping_amount: 0,
        fee_amount: 2,
        total_amount: 40,
        ordered_at: NOW_ISO,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'o-pending',
        org_id: 'org-report',
        platform: 'square',
        external_order_id: 'SQ-1',
        buyer_name: 'C',
        status: 'pending',
        subtotal: 999,
        shipping_amount: 0,
        fee_amount: 0,
        total_amount: 999,
        ordered_at: NOW_ISO,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'o-canceled',
        org_id: 'org-report',
        platform: 'wix',
        external_order_id: 'W-1',
        buyer_name: 'D',
        status: 'canceled',
        subtotal: 500,
        shipping_amount: 0,
        fee_amount: 0,
        total_amount: 500,
        ordered_at: NOW_ISO,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
      {
        id: 'o-refunded',
        org_id: 'org-report',
        platform: 'ebay',
        external_order_id: 'E-2',
        buyer_name: 'E',
        status: 'refunded',
        subtotal: 250,
        shipping_amount: 0,
        fee_amount: 0,
        total_amount: 250,
        ordered_at: NOW_ISO,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      },
    ];

    const ws = makeWorkspaceWithOrders(orders, [], []);
    const report = computeSalesAndProfitReport({
      workspace: ws,
      timeframe: '30d',
      nowMs: NOW_MS,
    });

    expect(report.orderCount).toBe(2);
    expect(report.totalSales).toBe(90);
    expect(report.marketplaceFees).toBe(7);
  });
});
