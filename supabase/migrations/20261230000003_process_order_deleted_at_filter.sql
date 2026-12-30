-- Ensure process_marketplace_order ignores soft-deleted inventory items (F-11)
-- while preserving service_role-only execution posture (F-02).

CREATE OR REPLACE FUNCTION public.process_marketplace_order(
  p_org_id uuid,
  p_platform text,
  p_external_order_id text,
  p_buyer_name text,
  p_subtotal numeric,
  p_shipping_amount numeric,
  p_fee_amount numeric,
  p_total_amount numeric,
  p_items jsonb
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.orders;
  v_order public.orders;
  v_item jsonb;
  v_inv public.inventory_items;
  v_qty integer;
  v_item_id uuid;
  v_new_qty integer;
BEGIN
  IF auth.role() <> 'service_role' AND (auth.uid() IS NULL OR NOT public.is_org_member(p_org_id)) THEN
    RAISE EXCEPTION 'Access denied for organization';
  END IF;

  SELECT * INTO v_existing
  FROM public.orders
  WHERE org_id = p_org_id
    AND platform = p_platform
    AND external_order_id = p_external_order_id;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  INSERT INTO public.orders (
    org_id, platform, external_order_id, buyer_name, status,
    subtotal, shipping_amount, fee_amount, total_amount
  )
  VALUES (
    p_org_id, p_platform, p_external_order_id, COALESCE(p_buyer_name, ''), 'paid',
    COALESCE(p_subtotal, 0), COALESCE(p_shipping_amount, 0), COALESCE(p_fee_amount, 0), COALESCE(p_total_amount, 0)
  )
  RETURNING * INTO v_order;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS value
    ORDER BY (value->>'inventory_item_id') ASC
  LOOP
    v_item_id := (v_item->>'inventory_item_id')::uuid;
    v_qty := GREATEST(1, COALESCE((v_item->>'quantity')::integer, 1));

    SELECT * INTO v_inv
    FROM public.inventory_items
    WHERE id = v_item_id AND org_id = p_org_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Inventory item % not found for organization', v_item_id;
    END IF;

    IF v_inv.quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for SKU % (available %, requested %)', v_inv.sku, v_inv.quantity, v_qty;
    END IF;

    v_new_qty := v_inv.quantity - v_qty;

    UPDATE public.inventory_items
    SET quantity = v_new_qty,
        status = CASE WHEN v_new_qty = 0 THEN 'sold_out' ELSE status END
    WHERE id = v_inv.id;

    UPDATE public.marketplace_listings
    SET listed_quantity = LEAST(listed_quantity, v_new_qty),
        status = CASE WHEN v_new_qty = 0 THEN 'sold_out' ELSE status END
    WHERE org_id = p_org_id
      AND inventory_item_id = v_inv.id;

    INSERT INTO public.order_items (
      org_id, order_id, inventory_item_id, sku, title, quantity, unit_price
    )
    VALUES (
      p_org_id, v_order.id, v_inv.id, v_inv.sku, v_inv.title, v_qty,
      COALESCE((v_item->>'unit_price')::numeric, v_inv.list_price)
    );
  END LOOP;

  INSERT INTO public.activity_log (
    org_id, actor_label, action, entity_type, entity_id, summary, metadata
  )
  VALUES (
    p_org_id,
    initcap(p_platform) || ' Sync',
    'order.processed',
    'order',
    v_order.id::text,
    'Processed ' || p_platform || ' order #' || p_external_order_id,
    jsonb_build_object('platform', p_platform, 'external_order_id', p_external_order_id, 'total_amount', p_total_amount)
  );

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.process_marketplace_order(uuid, text, text, text, numeric, numeric, numeric, numeric, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_marketplace_order(uuid, text, text, text, numeric, numeric, numeric, numeric, jsonb) TO service_role;
