import type {ConnectionHealthLabel, MarketplacePlatform, SupportedCurrency} from '@/src/types/domain';

export interface ConnectionHealthCheck {
  platform: MarketplacePlatform;
  badge: ConnectionHealthLabel;
  mode: 'live' | 'simulated';
  ok: boolean;
  message: string;
  accountLabel?: string;
  checkedAt: string;
}

export interface AdapterItemAttributes {
  title?: string | null;
  cardName?: string | null;
  setName?: string | null;
  cardNumber?: string | null;
  sku?: string | null;
  game?: string | null;
  category?: string | null;
  condition?: string | null;
  finish?: string | null;
  rarity?: string | null;
  gradingCompany?: string | null;
  gradeValue?: string | null;
  itemType?: string | null;
  lotCardCount?: number | null;
  lotConfig?: Record<string, unknown> | null;
}

export interface AdapterCreateListingInput {
  listingId?: string;
  inventoryItemId: string;
  sku: string;
  title: string;
  description: string;
  imageUrl?: string;
  price: number;
  quantity: number;
  condition: string;
  tags?: string[];
  categoryConfig?: Record<string, unknown>;
  shippingConfig?: Record<string, unknown>;
  platformAttributes?: Record<string, unknown>;
  itemAttributes?: AdapterItemAttributes;
}

export interface AdapterCreateListingResult {
  externalListingId: string | null;
  mode: 'live' | 'simulated';
  rawResponse?: Record<string, unknown>;
}

export interface AdapterUpdatePriceInput {
  externalListingId: string;
  sku: string;
  price: number;
  variantId?: string;
}

export interface AdapterSyncQuantityInput {
  externalListingId?: string | null;
  sku: string;
  quantity: number;
  inventoryItemExternalId?: string;
  locationExternalId?: string;
}

export interface AdapterEndListingInput {
  externalListingId: string;
  sku: string;
}

export interface AdapterSyncResult {
  ok: boolean;
  mode: 'live' | 'simulated';
  externalId?: string;
  message?: string;
}

export interface WebhookOrderLineItem {
  sku: string;
  externalListingId?: string;
  title: string;
  quantity: number;
  unitPrice: number;
}

export interface WebhookParsedOrder {
  externalEventId: string;
  externalOrderId: string;
  eventType: string;
  buyerName: string;
  subtotal: number;
  shippingAmount: number;
  shippingCost?: number | null;
  currency?: SupportedCurrency;
  feeAmount: number;
  totalAmount: number;
  items: WebhookOrderLineItem[];
}

export interface MarketplaceAdapter {
  readonly platform: MarketplacePlatform;
  readonly mode: 'live' | 'simulated';
  readonly requiresExternalListingId?: boolean;
  verifyConnection(): Promise<ConnectionHealthCheck>;
  createListing(input: AdapterCreateListingInput): Promise<AdapterCreateListingResult>;
  updatePrice(input: AdapterUpdatePriceInput): Promise<AdapterSyncResult>;
  syncQuantity(input: AdapterSyncQuantityInput): Promise<AdapterSyncResult>;
  endListing(input: AdapterEndListingInput): Promise<AdapterSyncResult>;
  parseOrderWebhook(rawBody: Buffer | string, headers?: Record<string, string | undefined>): WebhookParsedOrder | null;
}
