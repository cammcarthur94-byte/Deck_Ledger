import type {OrderPlatform, ShippingCostSource, SupportedCurrency} from '@/src/types/domain';

export interface ShippingEstimateConfig {
  envelopeCost?: number;
  parcelCost?: number;
  trackedThreshold?: number;
  trackedItemThreshold?: number;
}

export const DEFAULT_SHIPPING_ESTIMATE_CONFIG: Required<ShippingEstimateConfig> = {
  envelopeCost: 1.25,
  parcelCost: 4.75,
  trackedThreshold: 20,
  trackedItemThreshold: 4,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function estimateDefaultShippingCost(params: {
  platform: OrderPlatform;
  subtotal: number;
  itemCount: number;
  config?: ShippingEstimateConfig;
}): number {
  if (params.platform === 'manual') {
    return 0;
  }
  const cfg = {...DEFAULT_SHIPPING_ESTIMATE_CONFIG, ...(params.config ?? {})};
  if (params.subtotal >= cfg.trackedThreshold || params.itemCount >= cfg.trackedItemThreshold) {
    return round2(cfg.parcelCost);
  }
  return round2(cfg.envelopeCost);
}

export interface ResolvedOrderShippingFields {
  shipping_charged: number;
  shipping_cost: number;
  shipping_currency: SupportedCurrency;
  shipping_cost_source: ShippingCostSource;
}

/**
 * Resolves buyer-paid shipping (`shipping_charged`), seller label/postage cost
 * (`shipping_cost`), currency, and `shipping_cost_source` on order sync or import.
 */
export function resolveOrderShippingFields(params: {
  platform: OrderPlatform;
  shippingCharged: number;
  apiActualShippingCost?: number | null;
  csvShippingCost?: number | null;
  subtotal: number;
  itemCount: number;
  currency?: SupportedCurrency;
  config?: ShippingEstimateConfig;
}): ResolvedOrderShippingFields {
  const shipping_charged = round2(Math.max(0, params.shippingCharged || 0));
  const shipping_currency: SupportedCurrency = params.currency ?? 'USD';

  if (
    typeof params.apiActualShippingCost === 'number' &&
    Number.isFinite(params.apiActualShippingCost) &&
    params.apiActualShippingCost >= 0
  ) {
    return {
      shipping_charged,
      shipping_cost: round2(params.apiActualShippingCost),
      shipping_currency,
      shipping_cost_source: 'api_actual',
    };
  }

  if (
    typeof params.csvShippingCost === 'number' &&
    Number.isFinite(params.csvShippingCost) &&
    params.csvShippingCost >= 0
  ) {
    return {
      shipping_charged,
      shipping_cost: round2(params.csvShippingCost),
      shipping_currency,
      shipping_cost_source: 'csv',
    };
  }

  return {
    shipping_charged,
    shipping_cost: estimateDefaultShippingCost({
      platform: params.platform,
      subtotal: params.subtotal,
      itemCount: params.itemCount,
      config: params.config,
    }),
    shipping_currency,
    shipping_cost_source: 'rule_estimate',
  };
}
