-- Ensure scan_items has diagnostic_reason for tracking why cards enter Confirm printing
-- Safe to run on both fresh and existing databases.

ALTER TABLE public.scan_items
  ADD COLUMN IF NOT EXISTS diagnostic_reason TEXT;

COMMENT ON COLUMN public.scan_items.diagnostic_reason IS
  'Reason a scanned card required manual review or Confirm printing (e.g. multiple_sets_same_number_total, missing_set_total, catalog_miss, symbol_glare, code_unreadable).';

-- Partial index to make querying flagged / stuck rows fast
CREATE INDEX IF NOT EXISTS idx_scan_items_diagnostic_reason
  ON public.scan_items (diagnostic_reason)
  WHERE diagnostic_reason IS NOT NULL;
