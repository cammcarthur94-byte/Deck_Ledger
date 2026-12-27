import type {ListingTemplate, MarketplacePlatform} from '@/src/types/domain';

export const DEFAULT_MAX_TITLE_LENGTH: Record<MarketplacePlatform, number> = {
  ebay: 80,
  shopify: 255,
  wix: 100,
  square: 100,
  mana_pool: 160,
  woocommerce: 255,
  tcgplayer: 160,
  cardmarket: 160,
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

  if (platform === 'mana_pool') {
    return {
      id: crypto.randomUUID(),
      org_id: orgId,
      platform: 'mana_pool',
      name: 'Mana Pool TCG Standard',
      is_default: true,
      title_template: '{{card_name}} ({{set_name}} #{{collector_number}})',
      description_template: '{{condition_mapped}} {{finish}} · {{language}} · Slot {{location_code}}',
      tags_template: '{{game}}, {{set_name}}',
      category_config: {default_category: 'MTG Singles'},
      condition_mapping: baseConditionMapping,
      shipping_config: {handling_note: 'Ships within 1 business day in a top-loader.'},
      platform_attributes: {finish: '{{finish}}', language: '{{language}}'},
      payload_template: {},
      max_title_length: 160,
      created_at: now,
      updated_at: now,
      ...overrides,
    };
  }

  if (platform === 'woocommerce') {
    return {
      id: crypto.randomUUID(),
      org_id: orgId,
      platform: 'woocommerce',
      name: 'WooCommerce Storefront Single',
      is_default: true,
      title_template: '{{card_name}} — {{set_name}} ({{condition_mapped}})',
      description_template:
        '<p><strong>{{card_name}}</strong> ({{set_name}} #{{collector_number}}). Condition: {{condition_mapped}}. Finish: {{finish}}.</p>',
      tags_template: '{{game}}, {{set_name}}, {{finish}}',
      category_config: {default_category: 'Trading Card Singles'},
      condition_mapping: baseConditionMapping,
      shipping_config: {handling_note: 'Tracked or sleeved mailer shipping.'},
      platform_attributes: {manage_stock: true},
      payload_template: {},
      max_title_length: 255,
      created_at: now,
      updated_at: now,
      ...overrides,
    };
  }

  if (platform === 'tcgplayer') {
    return {
      id: crypto.randomUUID(),
      org_id: orgId,
      platform: 'tcgplayer',
      name: 'TCGplayer Inventory Standard',
      is_default: true,
      title_template: '{{card_name}} [{{set_name}}] #{{collector_number}} ({{condition_mapped}})',
      description_template: '{{condition_mapped}} {{finish}} · {{language}} · SKU {{sku}}',
      tags_template: '{{game}}, {{set_name}}',
      category_config: {default_category: 'Trading Card Singles'},
      condition_mapping: baseConditionMapping,
      shipping_config: {handling_note: 'TCGplayer standard sleeved mailer.'},
      platform_attributes: {finish: '{{finish}}'},
      payload_template: {},
      max_title_length: 160,
      created_at: now,
      updated_at: now,
      ...overrides,
    };
  }

  if (platform === 'cardmarket') {
    return {
      id: crypto.randomUUID(),
      org_id: orgId,
      platform: 'cardmarket',
      name: 'Cardmarket EU Standard',
      is_default: true,
      title_template: '{{card_name}} ({{set_name}} #{{collector_number}})',
      description_template: '{{condition_mapped}} · {{language}} · {{finish}} · Slot {{location_code}}',
      tags_template: '{{game}}, {{set_name}}',
      category_config: {default_category: 'Singles'},
      condition_mapping: {...baseConditionMapping, LP: 'EX', MP: 'GD', HP: 'LP', DMG: 'PO'},
      shipping_config: {handling_note: 'Ships protected in sleeve and toploader.'},
      platform_attributes: {currency: 'EUR'},
      payload_template: {},
      max_title_length: 160,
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
  return ([
    'ebay',
    'shopify',
    'wix',
    'square',
    'mana_pool',
    'woocommerce',
    'tcgplayer',
    'cardmarket',
  ] as const).map((platform) => buildDefaultTemplateForPlatform(orgId, platform));
}
