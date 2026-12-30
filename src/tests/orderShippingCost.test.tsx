// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {OrdersPickListView} from '@/src/components/views/OrdersPickListView';
import {computeAnalyticsSalesSummary, computeOrderAccounting} from '@/src/lib/analytics/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {resolveOrderShippingFields} from '@/src/lib/orders/shippingCost';
import type {Order, TenantWorkspace} from '@/src/types/domain';

describe('Automatic Order Shipping Cost Tracking', () => {
  it('preserves API actual shipping cost and tags shipping_cost_source = api_actual', () => {
    const res = resolveOrderShippingFields({
      platform: 'shopify',
      shippingCharged: 5.0,
      apiActualShippingCost: 3.85,
      subtotal: 25.0,
      itemCount: 2,
      currency: 'USD',
    });

    expect(res.shipping_charged).toBe(5.0);
    expect(res.shipping_cost).toBe(3.85);
    expect(res.shipping_currency).toBe('USD');
    expect(res.shipping_cost_source).toBe('api_actual');
  });

  it('applies fallback rule_estimate when actual cost is missing (envelope vs parcel vs in-store)', () => {
    const envelope = resolveOrderShippingFields({
      platform: 'ebay',
      shippingCharged: 1.25,
      apiActualShippingCost: null,
      subtotal: 8.0,
      itemCount: 1,
    });
    expect(envelope.shipping_cost).toBe(1.25);
    expect(envelope.shipping_cost_source).toBe('rule_estimate');

    const parcel = resolveOrderShippingFields({
      platform: 'ebay',
      shippingCharged: 4.99,
      apiActualShippingCost: null,
      subtotal: 35.0,
      itemCount: 2,
    });
    expect(parcel.shipping_cost).toBe(4.75);
    expect(parcel.shipping_cost_source).toBe('rule_estimate');

    const inStore = resolveOrderShippingFields({
      platform: 'manual',
      shippingCharged: 0,
      apiActualShippingCost: null,
      subtotal: 35.0,
      itemCount: 2,
    });
    expect(inStore.shipping_cost).toBe(0);
    expect(inStore.shipping_cost_source).toBe('rule_estimate');
  });

  it('renders Est. badge for rule_estimate and triggers onUpdateOrderShippingCost on manual edit', async () => {
    const demo = createDemoWorkspace();
    const now = new Date().toISOString();
    const order: Order = {
      ...demo.orders[0],
      id: 'ord-est-1',
      external_order_id: '10099',
      status: 'paid',
      subtotal: 12.0,
      shipping_amount: 1.25,
      shipping_charged: 1.25,
      shipping_cost: 1.25,
      shipping_currency: 'USD',
      shipping_cost_source: 'rule_estimate',
      fee_amount: 1.5,
      total_amount: 13.25,
      ordered_at: now,
      created_at: now,
      updated_at: now,
    };

    const workspace: TenantWorkspace = {
      ...demo,
      orders: [order],
      orderItems: [],
    };

    const onUpdateOrderShippingCost = vi.fn().mockResolvedValue(undefined);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <OrdersPickListView
            workspace={workspace}
            onSimulateOrder={vi.fn()}
            onUpdateOrderStatus={vi.fn()}
            onUpdateOrderShippingCost={onUpdateOrderShippingCost}
          />
        </ToastProvider>,
      );
    });

    expect(container.textContent).toContain('Shipping Charged');
    expect(container.textContent).toContain('Shipping Cost');
    expect(container.textContent).toContain('Est.');

    const input = container.querySelector(
      'input[aria-label="Shipping cost for order 10099"]',
    ) as HTMLInputElement | null;
    expect(input).toBeTruthy();

    await act(async () => {
      if (input) {
        input.focus();
        input.value = '4.20';
        input.dispatchEvent(new FocusEvent('focusout', {bubbles: true}));
      }
    });

    expect(onUpdateOrderShippingCost).toHaveBeenCalledWith(order, 4.2);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('subtracts shipping_cost at the order level in Analytics without double-counting multi-card orders', () => {
    const demo = createDemoWorkspace();
    const now = new Date().toISOString();
    const inv1 = {...demo.inventoryItems[0], id: 'inv-mc-1', cost_basis: 2.0};
    const inv2 = {...demo.inventoryItems[0], id: 'inv-mc-2', cost_basis: 3.0};

    const multiCardOrder: Order = {
      ...demo.orders[0],
      id: 'ord-multi-1',
      status: 'paid',
      subtotal: 20.0,
      shipping_amount: 5.0,
      shipping_charged: 5.0,
      shipping_cost: 4.2,
      shipping_cost_source: 'api_actual',
      fee_amount: 2.5,
      total_amount: 25.0,
      ordered_at: now,
      created_at: now,
      updated_at: now,
    };

    const workspace: TenantWorkspace = {
      ...demo,
      inventoryItems: [inv1, inv2],
      orders: [multiCardOrder],
      orderItems: [
        {
          id: 'oi-1',
          org_id: demo.organization.id,
          order_id: multiCardOrder.id,
          inventory_item_id: inv1.id,
          sku: inv1.sku,
          title: inv1.title,
          quantity: 1,
          unit_price: 10,
          created_at: now,
        },
        {
          id: 'oi-2',
          org_id: demo.organization.id,
          order_id: multiCardOrder.id,
          inventory_item_id: inv2.id,
          sku: inv2.sku,
          title: inv2.title,
          quantity: 1,
          unit_price: 10,
          created_at: now,
        },
      ],
    };

    const {summary} = computeAnalyticsSalesSummary(workspace, '30d');
    // Gross = 25.00, Fees = 2.50, Shipping = 4.20 (once, NOT 2 * 4.20), COGS = 2.00 + 3.00 = 5.00
    // Net Profit = 25.00 - 2.50 - 4.20 - 5.00 = 13.30
    expect(summary.shippingAndHandling).toBe(4.2);
    expect(summary.cogs).toBe(5.0);
    expect(summary.netProfit).toBe(13.3);
    expect(computeOrderAccounting(multiCardOrder, 5.0).netProfit).toBe(13.3);
  });
});
