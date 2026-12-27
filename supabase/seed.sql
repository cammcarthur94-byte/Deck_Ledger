-- Idempotent sample TCG shop seed data for local Supabase development
INSERT INTO public.organizations (id, name, slug, plan_tier, billing_status, currency)
VALUES (
  '11111111-1111-4111-8111-111111111111',
  'Cobalt Crown Cards',
  'cobalt-crown-cards',
  'pro',
  'active',
  'USD'
)
ON CONFLICT (id) DO NOTHING;

SELECT public.seed_default_platform_fee_configs('11111111-1111-4111-8111-111111111111');

INSERT INTO public.storage_locations (id, org_id, name, prefix, zone, max_capacity, last_sequence_num, next_prefix)
VALUES
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'Singles Cabinet A', 'A', 'Floor Vault', 50, 50, 'B'),
  ('22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111111', 'Singles Cabinet B', 'B', 'Floor Vault', 50, 3, 'C'),
  ('22222222-2222-4222-8222-222222222203', '11111111-1111-4111-8111-111111111111', 'Bulk Crate 01', 'BLK', 'Backroom', 500, 12, NULL)
ON CONFLICT (org_id, prefix) DO NOTHING;

INSERT INTO public.inventory_items (
  id, org_id, sku, category, title, set_name, card_number, condition, finish,
  quantity, is_bulk, cost_basis, market_price, list_price, location_id, location_slot, status
)
VALUES
  ('33333333-3333-4333-8333-333333333301', '11111111-1111-4111-8111-111111111111', 'PKM-SVI-198', 'Pokémon', 'Umbreon ex SIR', 'Prismatic Evolutions', '161/131', 'NM', 'Holo', 2, false, 480.00, 825.00, 839.99, '22222222-2222-4222-8222-222222222201', 'A-049', 'listed'),
  ('33333333-3333-4333-8333-333333333302', '11111111-1111-4111-8111-111111111111', 'MTG-MH3-224', 'Magic: The Gathering', 'Ulamog, the Defiler', 'Modern Horizons 3', '224', 'NM', 'Foil', 4, false, 24.00, 42.50, 44.00, '22222222-2222-4222-8222-222222222201', 'A-050', 'listed'),
  ('33333333-3333-4333-8333-333333333303', '11111111-1111-4111-8111-111111111111', 'OP-09-118', 'One Piece', 'Gol.D.Roger Manga Rare', 'Emperors in the New World', 'OP09-118', 'NM', 'Alt Art', 1, false, 610.00, 995.00, 1025.00, '22222222-2222-4222-8222-222222222202', 'B-001', 'listed'),
  ('33333333-3333-4333-8333-333333333304', '11111111-1111-4111-8111-111111111111', 'LOR-06-052', 'Disney Lorcana', 'Elsa - Spirit of Winter Enchanted', 'The First Chapter', '207/204', 'NM', 'Enchanted', 1, false, 450.00, 740.00, 755.00, '22222222-2222-4222-8222-222222222202', 'B-002', 'in_stock'),
  ('33333333-3333-4333-8333-333333333305', '11111111-1111-4111-8111-111111111111', 'SPT-2024-99', 'Sports Cards', 'Victor Wembanyama Prizm Silver', '2023-24 Panini Prizm', '136', 'NM', 'Silver Prizm', 3, false, 185.00, 310.00, 325.00, '22222222-2222-4222-8222-222222222202', 'B-003', 'listed'),
  ('33333333-3333-4333-8333-333333333306', '11111111-1111-4111-8111-111111111111', 'YGO-BLK-1000', 'Yu-Gi-Oh!', 'Yu-Gi-Oh! Common/Rare Bulk 1,000ct', 'Mixed Sets', 'BULK', 'LP', 'Regular', 14, true, 6.00, 18.00, 19.99, '22222222-2222-4222-8222-222222222203', 'BLK-012', 'in_stock')
ON CONFLICT (org_id, sku) DO NOTHING;

INSERT INTO public.marketplace_connections (id, org_id, platform, account_label, external_store_id, status, mode, last_synced_at)
VALUES
  ('44444444-4444-4444-8444-444444444401', '11111111-1111-4111-8111-111111111111', 'ebay', 'CobaltCrown_TCG', 'ebay-store-991', 'connected', 'simulated', now()),
  ('44444444-4444-4444-8444-444444444402', '11111111-1111-4111-8111-111111111111', 'shopify', 'cobaltcrowncards.myshopify.com', 'shop-99201', 'connected', 'simulated', now()),
  ('44444444-4444-4444-8444-444444444403', '11111111-1111-4111-8111-111111111111', 'square', 'Cobalt Crown Counter POS', 'sq-loc-101', 'connected', 'simulated', now())
ON CONFLICT (org_id, platform) DO NOTHING;

INSERT INTO public.listing_templates (
  id, org_id, platform, name, is_default, title_template, description_template, tags_template,
  category_config, condition_mapping, shipping_config, platform_attributes, max_title_length
)
VALUES
  (
    '55555555-5555-4555-8555-555555555501',
    '11111111-1111-4111-8111-111111111111',
    'ebay',
    'eBay TCG Standard',
    true,
    '{{card_name}} {{set_name}} #{{collector_number}} {{condition_mapped}} {{finish}}',
    '{{game}} single: {{card_name}} ({{set_name}} #{{collector_number}}). Condition: {{condition_mapped}}. Stored in slot {{location_code}}. Ships sleeved and top-loaded.',
    '{{game}}, {{set_name}}, {{finish}}',
    '{"category_id":"183454"}'::jsonb,
    '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
    '{"shipping_policy_id":"ebay-std-ship","return_policy_id":"ebay-30d-ret"}'::jsonb,
    '{"item_specifics":["Game","Set","Card Number","Finish","Rarity","Language","Year"]}'::jsonb,
    80
  ),
  (
    '55555555-5555-4555-8555-555555555502',
    '11111111-1111-4111-8111-111111111111',
    'shopify',
    'Shopify Storefront Single',
    true,
    '{{card_name}} — {{set_name}} ({{condition_mapped}})',
    '<p><strong>{{card_name}}</strong> from <em>{{set_name}}</em> (#{{collector_number}}).</p><ul><li>Game: {{game}}</li><li>Condition: {{condition_mapped}}</li><li>Finish: {{finish}}</li><li>Slot: {{location_code}}</li></ul>',
    '{{game}}, {{set_name}}, {{finish}}',
    '{"product_type":"Trading Card Single","vendor":"DeckLedger Shop","collections":["Singles","Featured"]}'::jsonb,
    '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
    '{"requires_shipping":true}'::jsonb,
    '{"track_inventory":true}'::jsonb,
    255
  ),
  (
    '55555555-5555-4555-8555-555555555503',
    '11111111-1111-4111-8111-111111111111',
    'wix',
    'Wix Storefront Card',
    true,
    '{{card_name}} | {{set_name}} #{{collector_number}} {{condition_mapped}}',
    '{{game}} · {{set_name}} · Condition {{condition_mapped}} · SKU {{sku}} · Slot {{location_code}}.',
    '{{game}}, {{set_name}}',
    '{"collections":["Trading Cards"]}'::jsonb,
    '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
    '{"shipping_profile":"Standard Card Mailer"}'::jsonb,
    '{"ribbon":"{{finish}}","sku_format":"{{sku}}","manage_variants":false}'::jsonb,
    100
  ),
  (
    '55555555-5555-4555-8555-555555555504',
    '11111111-1111-4111-8111-111111111111',
    'square',
    'Square Counter POS Single',
    true,
    '{{card_name}} ({{condition_mapped}} {{finish}})',
    '{{set_name}} #{{collector_number}} · {{condition_mapped}} · Slot {{location_code}}',
    '{{game}}',
    '{"category_name":"Trading Card Singles","reporting_category":"TCG Singles"}'::jsonb,
    '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
    '{"fulfillment_types":["PICKUP","SHIPMENT"]}'::jsonb,
    '{"item_variation_name":"{{condition_mapped}} / {{finish}}","receipt_label":"{{card_name}} ({{condition_mapped}})"}'::jsonb,
    100
  )
ON CONFLICT DO NOTHING;

INSERT INTO public.marketplace_listings (
  id, org_id, inventory_item_id, connection_id, platform, external_listing_id,
  status, listed_price, listed_quantity, template_id, rendered_title
)
VALUES
  ('66666666-6666-4666-8666-666666666601', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333301', '44444444-4444-4444-8444-444444444401', 'ebay', 'EBY-77812', 'active', 839.99, 2, '55555555-5555-4555-8555-555555555501', 'Umbreon ex SIR Prismatic Evolutions #161/131 NM Holo'),
  ('66666666-6666-4666-8666-666666666602', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333301', '44444444-4444-4444-8444-444444444402', 'shopify', 'SHP-44102', 'active', 825.00, 2, '55555555-5555-4555-8555-555555555502', 'Umbreon ex SIR — Prismatic Evolutions (NM)'),
  ('66666666-6666-4666-8666-666666666603', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333302', '44444444-4444-4444-8444-444444444401', 'ebay', 'EBY-77819', 'active', 44.00, 4, '55555555-5555-4555-8555-555555555501', 'Ulamog, the Defiler Modern Horizons 3 #224 NM Foil')
ON CONFLICT (org_id, inventory_item_id, platform) DO NOTHING;

INSERT INTO public.sift_rule_sets (id, org_id, name, description, is_default)
VALUES ('77777777-7777-4777-8777-777777777701', '11111111-1111-4111-8111-111111111111', 'Default Intake Sifter', 'Routes high-value singles to Showcase, mid-tier to Singles Cabinet, low-value to Bulk, and low-confidence scans to Manual Review.', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.sift_bins (id, org_id, rule_set_id, name, bin_code, destination_location_id, is_system_locked, sort_order)
VALUES
  ('88888888-8888-4888-8888-888888888801', '11111111-1111-4111-8111-111111111111', '77777777-7777-4777-8777-777777777701', 'Manual Review', 'REV-01', NULL, true, 0),
  ('88888888-8888-4888-8888-888888888802', '11111111-1111-4111-8111-111111111111', '77777777-7777-4777-8777-777777777701', 'High-Value Showcase', 'HV-01', '22222222-2222-4222-8222-222222222202', false, 1),
  ('88888888-8888-4888-8888-888888888803', '11111111-1111-4111-8111-111111111111', '77777777-7777-4777-8777-777777777701', 'Bulk Sort Crate', 'BLK-01', '22222222-2222-4222-8222-222222222203', false, 2)
ON CONFLICT (org_id, name) DO NOTHING;
