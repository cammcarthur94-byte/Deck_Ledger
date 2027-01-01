import type {MarketplacePlatform} from '@/src/types/domain';

export interface ChannelListingLimitSettings {
  listingLimitEnabled?: boolean;
  listingLimitPeriod?: 'weekly' | 'monthly';
  listingLimitCount?: number;
}

export type EbayPackageType =
  | 'PARCEL_OR_PADDED_ENVELOPE'
  | 'PACKAGE_THICK_ENVELOPE'
  | 'LETTER'
  | 'LARGE_ENVELOPE'
  | 'PADDED_BAGS'
  | 'MAILING_BOX';

export type EbayWeightUnit = 'OUNCE' | 'POUND' | 'GRAM' | 'KILOGRAM';
export type EbayDimensionUnit = 'INCH' | 'CENTIMETER';

export interface EbayChannelSettings extends ChannelListingLimitSettings {
  fulfillmentPolicyId: string;
  paymentPolicyId: string;
  returnPolicyId: string;
  marketplaceSite: 'ebay.ca' | 'ebay.com' | 'ebay.co.uk' | 'ebay.com.au';
  defaultCategory: 'ccg_singles' | 'sports_cards' | 'sealed_tcg';
  listingFormat: 'FIXED_PRICE_GTC';
  conditionMapping: 'standard_tcg' | 'raw_and_graded';
  merchantLocationKey: string;
  packageType: EbayPackageType;
  packageWeightValue: number;
  packageWeightUnit: EbayWeightUnit;
  packageLength: number;
  packageWidth: number;
  packageHeight: number;
  packageDimensionUnit: EbayDimensionUnit;
  handlingTimeDays: number;
  bestOfferEnabled: boolean;
  bestOfferAutoAcceptPct: number;
  bestOfferAutoDeclinePct: number;
  autoDelistOnSale: boolean;
  applyPriceRules: boolean;
}

export interface ShopifyTaxonomyCache {
  categoryGid?: string;
  categoryName?: string;
  categoryFullName?: string;
  categoryKind?: 'sports' | 'tcg';
  resolvedAt?: string;
  metaobjects?: Record<string, string>;
  attributes?: Array<{id: string; name: string}>;
  attributesByCategoryId?: Record<string, Array<{id: string; name: string}>>;
}

export interface ShopifyChannelSettings extends ChannelListingLimitSettings {
  defaultLocationName: string;
  onlineStoreEnabled: boolean;
  defaultProductType: string;
  vendor: string;
  autoTagGame: boolean;
  autoTagSet: boolean;
  autoTagFinish: boolean;
  publishStatus: 'active' | 'draft';
  useCompareAtPrice: boolean;
  chargeTax: boolean;
  skuFormat: 'game_set_num_finish' | 'custom_sku';
  /** OAuth scopes granted on the latest Shopify reconnect. */
  grantedScopes?: string[];
  /** Native Shopify Trading Card category + category metaobjects. */
  shopifyTaxonomyEnabled?: boolean;
  shopifyTaxonomyCache?: ShopifyTaxonomyCache;
}

export const SHOPIFY_METAOBJECT_SCOPES = ['read_metaobjects', 'write_metaobjects'] as const;

export function hasShopifyMetaobjectScopes(
  settings: Pick<ShopifyChannelSettings, 'grantedScopes'> | null | undefined,
): boolean {
  const granted = Array.isArray(settings?.grantedScopes) ? settings!.grantedScopes! : [];
  const normalized = new Set(granted.map((scope) => String(scope).trim().toLowerCase()));
  return SHOPIFY_METAOBJECT_SCOPES.every((scope) => normalized.has(scope));
}

export interface SquareChannelSettings extends ChannelListingLimitSettings {
  posLocationName: string;
  defaultCategory: string;
  posVisible: boolean;
  chargeTax: boolean;
  autoDeductOnInPersonSale: boolean;
  restockOnRefund: boolean;
}

export interface WixChannelSettings extends ChannelListingLimitSettings {
  defaultCollection: string;
  trackInventory: boolean;
  visibility: 'visible' | 'hidden';
  packageProfile: 'single_card_envelope' | 'graded_slab_mailer' | 'sealed_box';
  fulfillmentStatusMapping: 'auto_fulfilled_on_ship' | 'manual_fulfillment';
}

export interface ManaPoolChannelSettings extends ChannelListingLimitSettings {
  pricingSource: 'market_price' | 'custom_markup';
  markupPercent: number;
  autoSyncInventory: boolean;
  autoDeductOnOrder: boolean;
  shippingNote: string;
  maskedTokenPreview?: string;
}

export interface WooCommerceChannelSettings extends ChannelListingLimitSettings {
  defaultCategory: string;
  publishStatus: 'publish' | 'draft';
  manageStock: boolean;
  skuFormat: 'game_set_num_finish' | 'custom_sku';
  priceMapping: 'regular_only' | 'regular_and_sale';
  taxClass: 'standard' | 'reduced-rate' | 'zero-rate';
  webhookRetries: number;
  maskedKeyPreview?: string;
}

export interface TcgplayerChannelSettings extends ChannelListingLimitSettings {
  connectionMode: 'csv' | 'api';
  csvFormat: 'tcgplayer_native' | 'marketplace_price_override';
  markupPercent: number;
  directEligibleDefault: boolean;
  conditionMapping: 'standard_tcg' | 'strict_nm';
  maskedPublicKeyPreview?: string;
}

export interface CardmarketChannelSettings extends ChannelListingLimitSettings {
  connectionMode: 'csv' | 'api';
  currency: 'EUR';
  defaultLanguage: 'English' | 'German' | 'French' | 'Italian' | 'Spanish' | 'Japanese';
  conditionMapping: 'cardmarket_eu' | 'tcg_to_cm';
  defaultFoil: boolean;
  defaultSigned: boolean;
  defaultAltered: boolean;
  pricingRule: 'trend' | 'low' | 'avg1' | 'avg7';
  dailyRequestLimit: number;
  maskedTokenPreview?: string;
}

export type MarketplaceChannelSettings =
  | EbayChannelSettings
  | ShopifyChannelSettings
  | SquareChannelSettings
  | WixChannelSettings
  | ManaPoolChannelSettings
  | WooCommerceChannelSettings
  | TcgplayerChannelSettings
  | CardmarketChannelSettings;

export interface EbayPolicyOption {
  id: string;
  name: string;
}

export interface EbayBusinessPoliciesPayload {
  fulfillmentPolicies: EbayPolicyOption[];
  paymentPolicies: EbayPolicyOption[];
  returnPolicies: EbayPolicyOption[];
  source: 'live_ebay' | 'practice_defaults';
  note?: string;
}

export function getDefaultMarketplaceSettings(
  platform: MarketplacePlatform,
): MarketplaceChannelSettings {
  switch (platform) {
    case 'ebay':
      return {
        fulfillmentPolicyId: 'default-tracked-singles',
        paymentPolicyId: 'default-managed-payments',
        returnPolicyId: 'default-30-day-returns',
        marketplaceSite: 'ebay.ca',
        defaultCategory: 'ccg_singles',
        listingFormat: 'FIXED_PRICE_GTC',
        conditionMapping: 'standard_tcg',
        merchantLocationKey: 'main-shop',
        packageType: 'PARCEL_OR_PADDED_ENVELOPE',
        packageWeightValue: 2,
        packageWeightUnit: 'OUNCE',
        packageLength: 6,
        packageWidth: 4,
        packageHeight: 1,
        packageDimensionUnit: 'INCH',
        handlingTimeDays: 1,
        bestOfferEnabled: false,
        bestOfferAutoAcceptPct: 90,
        bestOfferAutoDeclinePct: 70,
        autoDelistOnSale: true,
        applyPriceRules: true,
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 100,
      };
    case 'shopify':
      return {
        defaultLocationName: 'Main Shop Floor',
        onlineStoreEnabled: true,
        defaultProductType: 'Trading Card Singles',
        vendor: 'DeckLedger',
        autoTagGame: true,
        autoTagSet: true,
        autoTagFinish: true,
        publishStatus: 'active',
        useCompareAtPrice: false,
        chargeTax: true,
        skuFormat: 'game_set_num_finish',
        shopifyTaxonomyEnabled: true,
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 250,
      };
    case 'square':
      return {
        posLocationName: 'Front Counter POS',
        defaultCategory: 'Trading Cards',
        posVisible: true,
        chargeTax: true,
        autoDeductOnInPersonSale: true,
        restockOnRefund: true,
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 250,
      };
    case 'wix':
      return {
        defaultCollection: 'Trading Card Singles',
        trackInventory: true,
        visibility: 'visible',
        packageProfile: 'single_card_envelope',
        fulfillmentStatusMapping: 'auto_fulfilled_on_ship',
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 250,
      };
    case 'mana_pool':
      return {
        pricingSource: 'market_price',
        markupPercent: 0,
        autoSyncInventory: true,
        autoDeductOnOrder: true,
        shippingNote: 'Ships within 1 business day in a top-loader.',
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 500,
      };
    case 'woocommerce':
      return {
        defaultCategory: 'Trading Card Singles',
        publishStatus: 'publish',
        manageStock: true,
        skuFormat: 'game_set_num_finish',
        priceMapping: 'regular_only',
        taxClass: 'standard',
        webhookRetries: 3,
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 500,
      };
    case 'tcgplayer':
      return {
        connectionMode: 'csv',
        csvFormat: 'tcgplayer_native',
        markupPercent: 0,
        directEligibleDefault: false,
        conditionMapping: 'standard_tcg',
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 500,
      };
    case 'cardmarket':
      return {
        connectionMode: 'csv',
        currency: 'EUR',
        defaultLanguage: 'English',
        conditionMapping: 'cardmarket_eu',
        defaultFoil: false,
        defaultSigned: false,
        defaultAltered: false,
        pricingRule: 'trend',
        dailyRequestLimit: 5000,
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 500,
      };
  }
}

export function readLocalMarketplaceSettings(
  orgId: string,
  platform: MarketplacePlatform,
): MarketplaceChannelSettings {
  const defaults = getDefaultMarketplaceSettings(platform);
  if (typeof window === 'undefined' || !window.localStorage) {
    return defaults;
  }
  try {
    const raw = window.localStorage.getItem(`deckledger.mpSettings.${orgId}.${platform}`);
    if (!raw) return defaults;
    return {
      ...defaults,
      ...(JSON.parse(raw) as Partial<MarketplaceChannelSettings>),
    } as MarketplaceChannelSettings;
  } catch {
    return defaults;
  }
}

export function writeLocalMarketplaceSettings(
  orgId: string,
  platform: MarketplacePlatform,
  settings: MarketplaceChannelSettings,
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `deckledger.mpSettings.${orgId}.${platform}`,
      JSON.stringify(settings),
    );
  } catch {
    // Ignore storage quota errors
  }
}
