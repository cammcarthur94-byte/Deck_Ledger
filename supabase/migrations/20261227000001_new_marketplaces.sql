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
      AND pg_get_constraintdef(oid) LIKE '%ebay%'
      AND pg_get_constraintdef(oid) LIKE '%shopify%'
      AND conrelid::regclass::text IN (
        'marketplace_connections',
        'marketplace_listings',
        'orders',
        'platform_fee_configs',
        'repricing_rules',
        'repricing_proposals',
        'listing_templates',
        'marketplace_sync_queue',
        'marketplace_webhook_events'
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', rec.table_name, rec.constraint_name);
  END LOOP;
END $$;

ALTER TABLE IF EXISTS marketplace_connections
  ADD CONSTRAINT marketplace_connections_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));

ALTER TABLE IF EXISTS marketplace_listings
  ADD CONSTRAINT marketplace_listings_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));

ALTER TABLE IF EXISTS orders
  ADD CONSTRAINT orders_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket', 'manual'));

ALTER TABLE IF EXISTS platform_fee_configs
  ADD CONSTRAINT platform_fee_configs_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));

ALTER TABLE IF EXISTS repricing_rules
  ADD CONSTRAINT repricing_rules_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));

ALTER TABLE IF EXISTS repricing_proposals
  ADD CONSTRAINT repricing_proposals_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));

ALTER TABLE IF EXISTS listing_templates
  ADD CONSTRAINT listing_templates_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));

ALTER TABLE IF EXISTS marketplace_sync_queue
  ADD CONSTRAINT marketplace_sync_queue_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));

ALTER TABLE IF EXISTS marketplace_webhook_events
  ADD CONSTRAINT marketplace_webhook_events_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'));
