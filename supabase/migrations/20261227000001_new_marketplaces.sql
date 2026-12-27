-- Expand platform CHECK constraints to support Mana Pool, WooCommerce, TCGplayer, and Cardmarket

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT
      conrelid::regclass AS table_name,
      conname AS constraint_name
    FROM pg_constraint
    WHERE contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%platform%'
      AND conrelid::regclass::text IN (
        'marketplace_connections',
        'marketplace_listings',
        'orders',
        'platform_fee_configs',
        'repricing_rules',
        'repricing_proposals',
        'listing_templates',
        'marketplace_sync_queue',
        'marketplace_webhook_events',
        'public.marketplace_connections',
        'public.marketplace_listings',
        'public.orders',
        'public.platform_fee_configs',
        'public.repricing_rules',
        'public.repricing_proposals',
        'public.listing_templates',
        'public.marketplace_sync_queue',
        'public.marketplace_webhook_events'
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', rec.table_name, rec.constraint_name);
  END LOOP;
END $$;

ALTER TABLE IF EXISTS marketplace_connections
  DROP CONSTRAINT IF EXISTS marketplace_connections_platform_check,
  ADD CONSTRAINT marketplace_connections_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS marketplace_listings
  DROP CONSTRAINT IF EXISTS marketplace_listings_platform_check,
  ADD CONSTRAINT marketplace_listings_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS orders
  DROP CONSTRAINT IF EXISTS orders_platform_check,
  ADD CONSTRAINT orders_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket', 'manual')) NOT VALID;

ALTER TABLE IF EXISTS platform_fee_configs
  DROP CONSTRAINT IF EXISTS platform_fee_configs_platform_check,
  ADD CONSTRAINT platform_fee_configs_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS repricing_rules
  DROP CONSTRAINT IF EXISTS repricing_rules_platform_check,
  ADD CONSTRAINT repricing_rules_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS repricing_proposals
  DROP CONSTRAINT IF EXISTS repricing_proposals_platform_check,
  ADD CONSTRAINT repricing_proposals_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS listing_templates
  DROP CONSTRAINT IF EXISTS listing_templates_platform_check,
  ADD CONSTRAINT listing_templates_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS marketplace_sync_queue
  DROP CONSTRAINT IF EXISTS marketplace_sync_queue_platform_check,
  ADD CONSTRAINT marketplace_sync_queue_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS marketplace_webhook_events
  DROP CONSTRAINT IF EXISTS marketplace_webhook_events_platform_check,
  ADD CONSTRAINT marketplace_webhook_events_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;
