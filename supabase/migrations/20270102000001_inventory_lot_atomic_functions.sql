-- Atomic lot create and break-up functions.
-- Each function runs in one PostgreSQL transaction, so any error rolls back all changes.
-- Idempotent: safe to run multiple times.

CREATE OR REPLACE FUNCTION public.create_inventory_lots(
  p_org_id uuid,
  p_lots jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_lot jsonb;
  v_title text;
  v_parent_id uuid;
  v_raw_client_id text;
  v_pricing_mode text;
  v_pricing_value numeric;
  v_list_price numeric;
  v_game text;
  v_set_name text;
  v_condition_summary text;
  v_notes text;
  v_image_url text;
  v_manifest_html text;
  v_components jsonb;
  v_requested_count integer;
  v_seen_count integer;
  v_lot_card_count integer;
  v_total_market numeric;
  v_total_cost numeric;
  v_component_count integer;
  v_components_json jsonb;
  v_lot_items jsonb;
  v_created_lots jsonb := '[]'::jsonb;
  v_created_lot_items jsonb := '[]'::jsonb;
  v_component record;
  v_uncatalogued integer;
  v_status text;
  v_next_status text;
  v_lot_config jsonb;
BEGIN
  IF p_org_id IS NULL THEN
    RAISE EXCEPTION 'LOT_ERROR:400:org_id is required.';
  END IF;

  IF p_lots IS NULL OR jsonb_typeof(p_lots) <> 'array' OR jsonb_array_length(p_lots) = 0 THEN
    RAISE EXCEPTION 'LOT_ERROR:400:At least one lot is required.';
  END IF;

  IF jsonb_array_length(p_lots) > 100 THEN
    RAISE EXCEPTION 'LOT_ERROR:400:Too many lots in one request (max 100).';
  END IF;

  FOR v_lot IN SELECT value FROM jsonb_array_elements(p_lots)
  LOOP
    v_title := btrim(coalesce(v_lot->>'title', ''));
    IF v_title = '' THEN
      RAISE EXCEPTION 'LOT_ERROR:400:Each lot requires a title.';
    END IF;

    v_pricing_mode := coalesce(v_lot->>'pricingMode', '');
    IF v_pricing_mode NOT IN ('flat', 'percent_of_market', 'per_card') THEN
      RAISE EXCEPTION 'LOT_ERROR:400:Invalid lot pricingMode for "%".', v_title;
    END IF;

    v_pricing_value := coalesce((v_lot->>'pricingValue')::numeric, -1);
    IF v_pricing_value < 0 THEN
      RAISE EXCEPTION 'LOT_ERROR:400:Invalid pricingValue for "%".', v_title;
    END IF;

    v_list_price := coalesce((v_lot->>'listPrice')::numeric, -1);
    IF v_list_price < 0 THEN
      RAISE EXCEPTION 'LOT_ERROR:400:Invalid listPrice for "%".', v_title;
    END IF;

    v_game := coalesce(nullif(btrim(v_lot->>'game'), ''), 'Mixed');
    v_set_name := coalesce(nullif(btrim(v_lot->>'setName'), ''), 'Mixed Lot');
    v_condition_summary := coalesce(nullif(btrim(v_lot->>'conditionSummary'), ''), 'NM');
    v_notes := btrim(coalesce(v_lot->>'notes', ''));
    v_image_url := nullif(btrim(coalesce(v_lot->>'imageUrl', '')), '');
    v_manifest_html := nullif(btrim(coalesce(v_lot->>'manifestHtml', '')), '');

    IF v_image_url IS NOT NULL AND v_image_url !~* '^https://' THEN
      v_image_url := NULL;
    END IF;

    v_raw_client_id := btrim(coalesce(v_lot->>'clientId', ''));
    IF v_raw_client_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_parent_id := v_raw_client_id::uuid;
    ELSE
      v_parent_id := gen_random_uuid();
    END IF;

    v_components := coalesce(v_lot->'components', '[]'::jsonb);
    IF jsonb_typeof(v_components) <> 'array' THEN
      RAISE EXCEPTION 'LOT_ERROR:400:Invalid components in lot "%".', v_title;
    END IF;

    -- Aggregate duplicate component rows before locking.
    SELECT coalesce(jsonb_agg(jsonb_build_object('inventoryItemId', item_id, 'quantity', qty)), '[]'::jsonb)
      INTO v_components_json
    FROM (
      SELECT
        btrim(coalesce(component->>'inventoryItemId', '')) AS item_id,
        SUM(GREATEST(0, floor(coalesce((component->>'quantity')::numeric, 0))))::integer AS qty
      FROM jsonb_array_elements(v_components) AS component
      GROUP BY 1
    ) AS aggregated
    WHERE item_id <> '' AND qty > 0;

    v_component_count := jsonb_array_length(v_components_json);
    v_requested_count := v_component_count;
    v_seen_count := 0;
    v_lot_card_count := 0;
    v_total_market := 0;
    v_total_cost := 0;
    v_lot_items := '[]'::jsonb;

    IF v_component_count > 0 THEN
      -- Lock component rows so concurrent lot creation or edits wait.
      FOR v_component IN
        SELECT
          ii.id,
          ii.title,
          ii.card_name,
          ii.set_name,
          ii.condition,
          ii.quantity,
          ii.status,
          ii.cost_basis,
          ii.market_price,
          ii.list_price,
          ii.item_type,
          req.qty AS requested_quantity
        FROM (
          SELECT
            (entry->>'inventoryItemId')::uuid AS item_id,
            (entry->>'quantity')::integer AS qty
          FROM jsonb_array_elements(v_components_json) AS entry
        ) AS req
        JOIN public.inventory_items AS ii
          ON ii.id = req.item_id
         AND ii.org_id = p_org_id
         AND ii.deleted_at IS NULL
        FOR UPDATE OF ii
      LOOP
        v_seen_count := v_seen_count + 1;
        IF v_component.item_type = 'lot' THEN
          RAISE EXCEPTION 'LOT_ERROR:400:Component "%" is already a lot.', v_component.title;
        END IF;
        IF v_component.quantity < v_component.requested_quantity THEN
          RAISE EXCEPTION 'LOT_ERROR:409:Not enough stock for "%" (need %, have %).',
            v_component.title, v_component.requested_quantity, v_component.quantity;
        END IF;

        v_lot_card_count := v_lot_card_count + v_component.requested_quantity;
        v_total_market := v_total_market
          + coalesce(v_component.market_price, v_component.list_price, 0)
            * v_component.requested_quantity;
        v_total_cost := v_total_cost
          + coalesce(v_component.cost_basis, 0) * v_component.requested_quantity;

        v_lot_items := v_lot_items || jsonb_build_array(
          jsonb_build_object(
            'id', gen_random_uuid(),
            'org_id', p_org_id,
            'lot_item_id', v_parent_id,
            'component_item_id', v_component.id,
            'quantity', v_component.requested_quantity,
            'unit_market_price_snapshot', round(coalesce(v_component.market_price, v_component.list_price, 0), 2),
            'unit_cost_snapshot', round(coalesce(v_component.cost_basis, 0), 2),
            'card_name_snapshot', coalesce(nullif(v_component.card_name, ''), v_component.title),
            'set_name_snapshot', coalesce(v_component.set_name, ''),
            'condition_snapshot', coalesce(v_component.condition, 'NM'),
            'created_at', now()
          )
        );
      END LOOP;

      IF v_seen_count <> v_requested_count THEN
        RAISE EXCEPTION 'LOT_ERROR:404:One or more component cards in "%" were not found.', v_title;
      END IF;

      -- Decrement the locked component quantities in the same transaction.
      FOR v_component IN
        SELECT
          ii.id,
          ii.quantity,
          ii.status,
          (entry->>'quantity')::integer AS requested_quantity
        FROM jsonb_array_elements(v_components_json) AS entry
        JOIN public.inventory_items AS ii
          ON ii.id = (entry->>'inventoryItemId')::uuid
         AND ii.org_id = p_org_id
      LOOP
        v_next_status := CASE
          WHEN v_component.quantity - v_component.requested_quantity = 0 THEN 'sold_out'
          ELSE coalesce(v_component.status, 'in_stock')
        END;
        UPDATE public.inventory_items
        SET
          quantity = v_component.quantity - v_component.requested_quantity,
          status = v_next_status,
          updated_at = now()
        WHERE id = v_component.id
          AND org_id = p_org_id;
      END LOOP;
    ELSE
      v_uncatalogued := floor(coalesce((v_lot->>'uncataloguedCardCount')::numeric, 0));
      IF v_uncatalogued <= 0 THEN
        RAISE EXCEPTION 'LOT_ERROR:400:Quick bulk lot "%" needs uncataloguedCardCount or components.', v_title;
      END IF;
      v_lot_card_count := v_uncatalogued;
    END IF;

    v_lot_config := jsonb_strip_nulls(
      jsonb_build_object(
        'pricingValue', v_pricing_value,
        'uncataloguedCardCount', CASE WHEN v_component_count = 0 THEN v_lot_card_count END,
        'highlightCardSummary', nullif(btrim(coalesce(v_lot->>'conditionSummary', '')), ''),
        'manifestHtml', v_manifest_html
      )
    );

    INSERT INTO public.inventory_items (
      id,
      org_id,
      sku,
      category,
      title,
      card_name,
      set_name,
      card_number,
      collector_number,
      rarity,
      condition,
      finish,
      language,
      grading_company,
      grade_value,
      quantity,
      is_bulk,
      cost_basis,
      purchase_cost,
      market_price,
      market_price_usd,
      list_price,
      location_id,
      location_slot,
      image_url,
      scan_image_url,
      listing_image_source,
      status,
      notes,
      item_type,
      lot_card_count,
      lot_pricing_mode,
      lot_config,
      manual_price_override,
      created_at,
      updated_at
    ) VALUES (
      v_parent_id,
      p_org_id,
      'LOT-' || upper(substr(replace(v_parent_id::text, '-', ''), 1, 8)),
      v_game,
      v_title,
      v_title,
      v_set_name,
      'LOT',
      'LOT',
      NULL,
      v_condition_summary,
      'Mixed',
      'EN',
      NULL,
      NULL,
      1,
      TRUE,
      round(v_total_cost, 2),
      round(v_total_cost, 2),
      round(v_total_market, 2),
      round(v_total_market, 2),
      round(v_list_price, 2),
      NULL,
      NULL,
      v_image_url,
      v_image_url,
      'auto',
      'in_stock',
      v_notes,
      'lot',
      v_lot_card_count,
      v_pricing_mode,
      v_lot_config,
      TRUE,
      now(),
      now()
    );

    IF jsonb_array_length(v_lot_items) > 0 THEN
      INSERT INTO public.inventory_lot_items (
        id,
        org_id,
        lot_item_id,
        component_item_id,
        quantity,
        unit_market_price_snapshot,
        unit_cost_snapshot,
        card_name_snapshot,
        set_name_snapshot,
        condition_snapshot,
        created_at
      )
      SELECT
        (li->>'id')::uuid,
        p_org_id,
        (li->>'lot_item_id')::uuid,
        (li->>'component_item_id')::uuid,
        (li->>'quantity')::integer,
        (li->>'unit_market_price_snapshot')::numeric,
        (li->>'unit_cost_snapshot')::numeric,
        li->>'card_name_snapshot',
        li->>'set_name_snapshot',
        li->>'condition_snapshot',
        coalesce((li->>'created_at')::timestamptz, now())
      FROM jsonb_array_elements(v_lot_items) AS li;

      v_created_lot_items := v_created_lot_items || v_lot_items;
    END IF;

    v_created_lots := v_created_lots || jsonb_build_array(
      (SELECT to_jsonb(item) FROM public.inventory_items AS item WHERE item.id = v_parent_id)
    );
  END LOOP;

  RETURN jsonb_build_object(
    'lots', v_created_lots,
    'lotItems', v_created_lot_items
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.break_up_inventory_lot(
  p_org_id uuid,
  p_lot_item_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_lot record;
  v_row record;
  v_restored integer := 0;
  v_updated integer := 0;
BEGIN
  IF p_org_id IS NULL OR p_lot_item_id IS NULL THEN
    RAISE EXCEPTION 'LOT_ERROR:400:lotItemId and org_id are required.';
  END IF;

  -- Lock the lot row so a second break-up waits or fails cleanly.
  SELECT id, org_id, title, item_type, status
    INTO v_lot
  FROM public.inventory_items
  WHERE id = p_lot_item_id
    AND org_id = p_org_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOT_ERROR:404:Lot not found.';
  END IF;

  IF coalesce(v_lot.item_type, 'single') <> 'lot' THEN
    RAISE EXCEPTION 'LOT_ERROR:400:This inventory item is not a lot.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.marketplace_listings
    WHERE org_id = p_org_id
      AND inventory_item_id = p_lot_item_id
      AND status IN ('active', 'pending')
  ) THEN
    RAISE EXCEPTION 'LOT_ERROR:409:This lot has an active or pending marketplace listing. End or archive the listing first, then break up the lot.';
  END IF;

  FOR v_row IN
    SELECT component_item_id, quantity
    FROM public.inventory_lot_items
    WHERE org_id = p_org_id
      AND lot_item_id = p_lot_item_id
      ORDER BY created_at ASC
  LOOP
    IF v_row.component_item_id IS NOT NULL AND v_row.quantity > 0 THEN
      UPDATE public.inventory_items
      SET
        quantity = quantity + v_row.quantity,
        status = CASE
          WHEN quantity + v_row.quantity > 0
            AND (status = 'sold_out' OR status IS NULL)
            THEN 'in_stock'
          ELSE status
        END,
        updated_at = now()
      WHERE id = v_row.component_item_id
        AND org_id = p_org_id;
      GET DIAGNOSTICS v_updated = ROW_COUNT;
      IF v_updated > 0 THEN
        v_restored := v_restored + 1;
      END IF;
    END IF;
  END LOOP;

  -- Cascades inventory_lot_items rows via ON DELETE CASCADE.
  DELETE FROM public.inventory_items
  WHERE id = p_lot_item_id
    AND org_id = p_org_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'lotItemId', p_lot_item_id,
    'title', v_lot.title,
    'restoredComponents', v_restored
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_inventory_lots(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_inventory_lots(uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.break_up_inventory_lot(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.break_up_inventory_lot(uuid, uuid) TO service_role;
