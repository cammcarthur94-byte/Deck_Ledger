import type {ListingTemplate, MarketplacePlatform} from '@/src/types/domain';

export const DEFAULT_MAX_TITLE_LENGTH: Record<MarketplacePlatform, number> = {
  ebay: 80,
  shopify: 255,
  wix: 100,
  square: 100,
};

export const DEFAULT_CONDITION_MAPPING: Record<string, string> = {
  NM: 'NM',
  LP: 'LP',
  MP: 'MP',
  HP: 'HP',
  DMG: 'DMG',
  Graded: 'Graded',
};

export function buildDefaultTemplateForPlatform(
  orgId: string,
  platform: MarketplacePlatform,
  overrides?: Partial<ListingTemplate>,
): ListingTemplate {
  const now = new Date().toISOString();
  const baseConditionMapping = {...DEFAULT_CONDITION_MAPPING};

  if (platform === 'ebay') {
    return {
      id: crypto.randomUUID(),
      org_id: orgId,
      platform: 'ebay',
      name: 'eBay TCG Standard',
      is_default: true,
      title_template: '{{card_name}} {{set_name}} #{{collector_number}} {{condition_mapped}} {{finish}}',
      description_template:
        '{{game}} single: {{card_name}} ({{set_name}} #{{collector_number}}). Condition: {{condition_mapped}}. Stored in slot {{location_code}}. Ships sleeved and top-loaded.',
      tags_template: '{{game}}, {{set_name}}, {{finish}}',
      category_config: {category_id: '183454'},
      condition_mapping: baseConditionMapping,
      shipping_config: {
        shipping_policy_id: 'ebay-std-ship',
        return_policy_id: 'ebay-30d-ret',
      },
      platform_attributes: {
        item_specifics: ['Game', 'Set', 'Card Number', 'Finish', 'Rarity', 'Language', 'Year'],
      },
      payload_template: {shippingService: 'USPSGroundAdvantage'},
      max_title_length: 80,
      created_at: now,
      updated_at: now,
      ...overrides,
    };
  }

  if (platform === 'shopify') {
    return {
      id: crypto.randomUUID(),
      org_id: orgId,
      platform: 'shopify',
      name: 'Shopify Storefront Single',
      is_default: true,
      title_template: '{{card_name}} — {{set_name}} ({{condition_mapped}})',
      description_template:
        '<p><strong>{{card_name}}</strong> from <em>{{set_name}}</em> (#{{collector_number}}).</p><ul><li>Game: {{game}}</li><li>Condition: {{condition_mapped}}</li><li>Finish: {{finish}}</li><li>Slot: {{location_code}}</li></ul>',
      tags_template: '{{game}}, {{set_name}}, {{finish}}',
      category_config: {
        product_type: 'Trading Card Single',
        vendor: 'DeckLedger Shop',
        collections: ['Singles', 'Featured'],
      },
      condition_mapping: baseConditionMapping,
      shipping_config: {requires_shipping: true},
      platform_attributes: {track_inventory: true},
      payload_template: {inventoryPolicy: 'deny'},
      max_title_length: 255,
      created_at: now,
      updated_at: now,
      ...overrides,
    };
  }

  if (platform === 'wix') {
    return {
      id: crypto.randomUUID(),
      org_id: orgId,
      platform: 'wix',
      name: 'Wix Storefront Card',
      is_default: true,
      title_template: '{{card_name}} | {{set_name}} #{{collector_number}} {{condition_mapped}}',
      description_template:
        '{{game}} · {{set_name}} · Condition {{condition_mapped}} · SKU {{sku}} · Slot {{location_code}}.',
      tags_template: '{{game}}, {{set_name}}',
      category_config: {collections: ['Trading Cards']},
      condition_mapping: baseConditionMapping,
      shipping_config: {shipping_profile: 'Standard Card Mailer'},
      platform_attributes: {
        ribbon: '{{finish}}',
        sku_format: '{{sku}}',
        manage_variants: false,
      },
      payload_template: {},
      max_title_length: 100,
      created_at: now,
      updated_at: now,
      ...overrides,
    };
  }

  return {
    id: crypto.randomUUID(),
    org_id: orgId,
    platform: 'square',
    name: 'Square Counter POS Single',
    is_default: true,
    title_template: '{{card_name}} ({{condition_mapped}} {{finish}})',
    description_template:
      '{{set_name}} #{{collector_number}} · {{condition_mapped}} · Slot {{location_code}}',
    tags_template: '{{game}}',
    category_config: {
      category_name: 'Trading Card Singles',
      reporting_category: 'TCG Singles',
    },
    condition_mapping: baseConditionMapping,
    shipping_config: {fulfillment_types: ['PICKUP', 'SHIPMENT']},
    platform_attributes: {
      item_variation_name: '{{condition_mapped}} / {{finish}}',
      receipt_label: '{{card_name}} ({{condition_mapped}})',
    },
    payload_template: {},
    max_title_length: 100,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

export function buildAllDefaultTemplates(orgId: string): ListingTemplate[] {
  return (['ebay', 'shopify', 'wix', 'square'] as const).map((platform) =>
    buildDefaultTemplateForPlatform(orgId, platform),
  );
}
