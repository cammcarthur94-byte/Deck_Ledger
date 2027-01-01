-- Lock down SECURITY DEFINER RPCs against unauthenticated/cross-tenant invocation (F-01, F-02)

-- 1. apply_inventory_price_change: server-only (service_role)
REVOKE ALL ON FUNCTION public.apply_inventory_price_change(uuid, uuid, uuid, numeric, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_inventory_price_change(uuid, uuid, uuid, numeric, text, text, uuid) TO service_role;

-- 2. process_marketplace_order: server-only (service_role)
REVOKE ALL ON FUNCTION public.process_marketplace_order(uuid, text, text, text, numeric, numeric, numeric, numeric, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_marketplace_order(uuid, text, text, text, numeric, numeric, numeric, numeric, jsonb) TO service_role;

-- 3. allocate_location_slot: require authenticated org member or service_role; revoke anon/PUBLIC
CREATE OR REPLACE FUNCTION public.allocate_location_slot(
  p_org_id uuid,
  p_location_id uuid
)
RETURNS TABLE (location_id uuid, slot_code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loc public.storage_locations;
  v_next_loc public.storage_locations;
  v_next_seq integer;
  v_rollover_prefix text;
BEGIN
  IF auth.role() <> 'service_role' AND (auth.uid() IS NULL OR NOT public.is_org_member(p_org_id)) THEN
    RAISE EXCEPTION 'Access denied for organization';
  END IF;

  SELECT * INTO v_loc
  FROM public.storage_locations
  WHERE id = p_location_id AND org_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage location not found';
  END IF;

  IF v_loc.last_sequence_num < v_loc.max_capacity THEN
    v_next_seq := v_loc.last_sequence_num + 1;
    UPDATE public.storage_locations
    SET last_sequence_num = v_next_seq
    WHERE id = v_loc.id;

    RETURN QUERY SELECT v_loc.id, v_loc.prefix || '-' || lpad(v_next_seq::text, 3, '0');
    RETURN;
  END IF;

  v_rollover_prefix := COALESCE(NULLIF(trim(v_loc.next_prefix), ''), public.next_prefix_label(v_loc.prefix));

  SELECT * INTO v_next_loc
  FROM public.storage_locations
  WHERE org_id = p_org_id AND prefix = v_rollover_prefix
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.storage_locations (org_id, name, prefix, zone, max_capacity, last_sequence_num)
    VALUES (p_org_id, 'Box ' || v_rollover_prefix, v_rollover_prefix, v_loc.zone, v_loc.max_capacity, 0)
    RETURNING * INTO v_next_loc;
  END IF;

  RETURN QUERY SELECT * FROM public.allocate_location_slot(p_org_id, v_next_loc.id);
END;
$$;

REVOKE ALL ON FUNCTION public.allocate_location_slot(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.allocate_location_slot(uuid, uuid) TO authenticated, service_role;
