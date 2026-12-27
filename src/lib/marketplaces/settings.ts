import type {MarketplacePlatform} from '@/src/types/domain';

export interface ChannelListingLimitSettings {
  listingLimitEnabled?: boolean;
  listingLimitPeriod?: 'weekly' | 'monthly';
  listingLimitCount?: number;
}

export interface EbayChannelSettings extends ChannelListingLimitSettings {
  fulfillmentPolicyId: string;
  paymentPolicyId: string;
  returnPolicyId: string;
  marketplaceSite: 'ebay.ca' | 'ebay.com' | 'ebay.co.uk' | 'ebay.com.au';
  defaultCategory: 'ccg_singles' | 'sports_cards' | 'sealed_tcg';
  listingFormat: 'FIXED_PRICE_GTC';
  conditionMapping: 'standard_tcg' | 'raw_and_graded';
  merchantLocationKey: string;
  handlingTimeDays: number;
  bestOfferEnabled: boolean;
  bestOfferAutoAcceptPct: number;
  bestOfferAutoDeclinePct: number;
  autoDelistOnSale: boolean;
  applyPriceRules: boolean;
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

export type MarketplaceChannelSettings =
  | EbayChannelSettings
  | ShopifyChannelSettings
  | SquareChannelSettings
  | WixChannelSettings;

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
