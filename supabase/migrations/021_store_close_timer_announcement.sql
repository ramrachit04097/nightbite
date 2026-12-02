-- ============================================================================
-- 021_store_close_timer_announcement.sql
-- Scheduled Close & Open (close_at + reopen_at + closed_message) & Store Status Sync
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_store_status(p_store_id text DEFAULT 'ganga_b')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.app_settings;
  v_is_open boolean;
  v_closed_msg text;
  v_reopen_at timestamptz;
  v_close_at timestamptz;
  v_default_loc text;
  v_alert_message text;
  v_alert_messages jsonb;
  v_payload jsonb;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  v_default_loc := CASE
    WHEN p_store_id = 'vedavati' THEN 'Vedavati Hostel Room'
    ELSE 'Hostel Room'
  END;

  SELECT * INTO v_row
  FROM public.app_settings
  WHERE store_id = p_store_id AND key = 'store_status';

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'is_open', true,
      'closed_message', '',
      'pickup_location', v_default_loc,
      'reopen_at', null,
      'close_at', null,
      'alert_message', '',
      'updated_at', v_now
    );
  END IF;

  v_is_open := COALESCE((v_row.value->>'is_open')::boolean, true);
  v_closed_msg := COALESCE(v_row.value->>'closed_message', '');
  v_alert_message := COALESCE(v_row.value->>'alert_message', '');
  v_alert_messages := CASE
    WHEN jsonb_typeof(v_row.value->'alert_messages') = 'array' THEN v_row.value->'alert_messages'
    ELSE NULL
  END;

  BEGIN
    v_reopen_at := NULLIF(v_row.value->>'reopen_at', '')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    v_reopen_at := NULL;
  END;

  BEGIN
    v_close_at := NULLIF(v_row.value->>'close_at', '')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    v_close_at := NULL;
  END;

  IF v_is_open AND v_close_at IS NOT NULL AND v_close_at <= v_now THEN
    IF v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
      -- Both close_at and reopen_at already passed; return store to open
      v_is_open := true;
      v_closed_msg := '';
      v_reopen_at := NULL;
      v_close_at := NULL;
    ELSE
      -- Scheduled close time reached; transition to closed while keeping reopen_at & closed_message
      v_is_open := false;
      v_close_at := NULL;
    END IF;

    v_payload := jsonb_build_object(
      'is_open', v_is_open,
      'closed_message', v_closed_msg,
      'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
      'reopen_at', v_reopen_at,
      'close_at', v_close_at,
      'alert_message', v_alert_message
    );
    IF v_alert_messages IS NOT NULL THEN
      v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
    END IF;

    UPDATE public.app_settings
    SET value = v_payload, updated_at = v_now
    WHERE store_id = p_store_id AND key = 'store_status';
  ELSIF NOT v_is_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
    -- Scheduled reopen time reached; transition to open
    v_is_open := true;
    v_closed_msg := '';
    v_reopen_at := NULL;
    v_close_at := NULL;

    v_payload := jsonb_build_object(
      'is_open', true,
      'closed_message', '',
      'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
      'reopen_at', null,
      'close_at', null,
      'alert_message', v_alert_message
    );
    IF v_alert_messages IS NOT NULL THEN
      v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
    END IF;

    UPDATE public.app_settings
    SET value = v_payload, updated_at = v_now
    WHERE store_id = p_store_id AND key = 'store_status';
  END IF;

  v_payload := jsonb_build_object(
    'is_open', v_is_open,
    'closed_message', v_closed_msg,
    'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
    'reopen_at', v_reopen_at,
    'close_at', v_close_at,
    'alert_message', v_alert_message,
    'updated_at', v_now
  );

  IF v_alert_messages IS NOT NULL THEN
    v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
  END IF;

  RETURN v_payload;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_store_status(
  p_is_open boolean,
  p_closed_message text DEFAULT '',
  p_pickup_location text DEFAULT NULL,
  p_reopen_at timestamptz DEFAULT NULL,
  p_close_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_now timestamptz := now();
  v_msg text := COALESCE(trim(p_closed_message), '');
  v_existing jsonb;
  v_loc text;
  v_default_loc text;
  v_alert_message text;
  v_alert_messages jsonb;
  v_effective_open boolean := p_is_open;
  v_effective_reopen timestamptz := p_reopen_at;
  v_effective_close timestamptz := p_close_at;
  v_payload jsonb;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  IF p_close_at IS NOT NULL AND p_reopen_at IS NOT NULL AND p_reopen_at <= p_close_at THEN
    RAISE EXCEPTION 'INVALID_SCHEDULE: Open date & time must be after close date & time.';
  END IF;

  IF p_reopen_at IS NOT NULL AND p_reopen_at <= v_now THEN
    RAISE EXCEPTION 'INVALID_SCHEDULE: Open date & time must be in the future.';
  END IF;

  v_default_loc := CASE
    WHEN v_admin_store = 'vedavati' THEN 'Vedavati Hostel Room'
    ELSE 'Hostel Room'
  END;

  SELECT value INTO v_existing
  FROM public.app_settings
  WHERE store_id = v_admin_store AND key = 'store_status';

  v_loc := COALESCE(
    NULLIF(trim(p_pickup_location), ''),
    NULLIF(trim(v_existing->>'pickup_location'), ''),
    v_default_loc
  );
  v_alert_message := COALESCE(v_existing->>'alert_message', '');
  v_alert_messages := CASE
    WHEN jsonb_typeof(v_existing->'alert_messages') = 'array' THEN v_existing->'alert_messages'
    ELSE NULL
  END;

  IF v_effective_open AND v_effective_close IS NULL THEN
    -- Manual Store Open: clear schedule & closed message
    v_msg := '';
    v_effective_reopen := NULL;
  ELSIF v_effective_open AND v_effective_close IS NOT NULL AND v_effective_close <= v_now THEN
    -- Close time is already now/past: close immediately and start reopen timer
    v_effective_open := false;
    v_effective_close := NULL;
  ELSIF NOT v_effective_open THEN
    v_effective_close := NULL;
  END IF;

  v_payload := jsonb_build_object(
    'is_open', v_effective_open,
    'closed_message', v_msg,
    'pickup_location', v_loc,
    'reopen_at', v_effective_reopen,
    'close_at', v_effective_close,
    'alert_message', v_alert_message
  );

  IF v_alert_messages IS NOT NULL THEN
    v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
  END IF;

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'store_status', v_payload, v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = EXCLUDED.value, updated_at = v_now;

  RETURN v_payload || jsonb_build_object('updated_at', v_now);
END;
$$;

-- Sync place_order so scheduled close_at is enforced atomically at order placement
CREATE OR REPLACE FUNCTION public.place_order(
  p_items jsonb,
  p_store_id text DEFAULT 'ganga_b'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_ist_date date := (v_now AT TIME ZONE 'Asia/Kolkata')::date;
  v_store_customer public.store_customers;
  v_order public.orders;
  v_order_number text;
  v_order_epoch integer := 1;
  v_total numeric(10, 2) := 0;
  v_item record;
  v_product public.products;
  v_available integer;
  v_queued_need integer;
  v_all_available boolean := true;
  v_store_setting jsonb;
  v_store_open boolean := true;
  v_closed_msg text := '';
  v_reopen_at timestamptz := NULL;
  v_close_at timestamptz := NULL;
  v_default_loc text;
  v_alert_message text := '';
  v_alert_messages jsonb := NULL;
  v_new_store_payload jsonb;
  v_queue_pos integer := NULL;
  v_qualified boolean;
  v_effective_unit_price numeric(10, 2);
  v_effective_mrp numeric(10, 2);
  v_combo_applied boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Please continue as guest before ordering.';
  END IF;

  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  v_default_loc := CASE
    WHEN p_store_id = 'vedavati' THEN 'Vedavati Hostel Room'
    ELSE 'Hostel Room'
  END;

  SELECT value INTO v_store_setting
  FROM public.app_settings
  WHERE store_id = p_store_id AND key = 'store_status';

  IF FOUND THEN
    v_store_open := COALESCE((v_store_setting->>'is_open')::boolean, true);
    v_closed_msg := COALESCE(v_store_setting->>'closed_message', '');
    v_alert_message := COALESCE(v_store_setting->>'alert_message', '');
    v_alert_messages := CASE
      WHEN jsonb_typeof(v_store_setting->'alert_messages') = 'array' THEN v_store_setting->'alert_messages'
      ELSE NULL
    END;

    BEGIN
      v_reopen_at := NULLIF(v_store_setting->>'reopen_at', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_reopen_at := NULL;
    END;

    BEGIN
      v_close_at := NULLIF(v_store_setting->>'close_at', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_close_at := NULL;
    END;

    IF v_store_open AND v_close_at IS NOT NULL AND v_close_at <= v_now THEN
      IF v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
        v_store_open := true;
        v_closed_msg := '';
        v_reopen_at := NULL;
        v_close_at := NULL;
      ELSE
        v_store_open := false;
        v_close_at := NULL;
      END IF;

      v_new_store_payload := jsonb_build_object(
        'is_open', v_store_open,
        'closed_message', v_closed_msg,
        'pickup_location', COALESCE(NULLIF(trim(v_store_setting->>'pickup_location'), ''), v_default_loc),
        'reopen_at', v_reopen_at,
        'close_at', v_close_at,
        'alert_message', v_alert_message
      );
      IF v_alert_messages IS NOT NULL THEN
        v_new_store_payload := v_new_store_payload || jsonb_build_object('alert_messages', v_alert_messages);
      END IF;
      UPDATE public.app_settings
      SET value = v_new_store_payload, updated_at = v_now
      WHERE store_id = p_store_id AND key = 'store_status';
    ELSIF NOT v_store_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
      v_store_open := true;
      v_closed_msg := '';
      v_new_store_payload := jsonb_build_object(
        'is_open', true,
        'closed_message', '',
        'pickup_location', COALESCE(NULLIF(trim(v_store_setting->>'pickup_location'), ''), v_default_loc),
        'reopen_at', null,
        'close_at', null,
        'alert_message', v_alert_message
      );
      IF v_alert_messages IS NOT NULL THEN
        v_new_store_payload := v_new_store_payload || jsonb_build_object('alert_messages', v_alert_messages);
      END IF;
      UPDATE public.app_settings
      SET value = v_new_store_payload, updated_at = v_now
      WHERE store_id = p_store_id AND key = 'store_status';
    END IF;

    IF NOT v_store_open THEN
      IF v_closed_msg <> '' THEN
        RAISE EXCEPTION 'STORE_CLOSED: Store is currently closed. %', v_closed_msg;
      ELSE
        RAISE EXCEPTION 'STORE_CLOSED: Store is currently closed.';
      END IF;
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CART: Your cart is empty.';
  END IF;

  PERFORM public.expire_overdue_orders();

  INSERT INTO public.users (id)
  VALUES (v_uid)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.store_customers (user_id, store_id)
  VALUES (v_uid, p_store_id)
  ON CONFLICT (user_id, store_id) DO NOTHING;

  SELECT * INTO v_store_customer
  FROM public.store_customers
  WHERE user_id = v_uid AND store_id = p_store_id
  FOR UPDATE;

  IF v_store_customer.is_blocked THEN
    RAISE EXCEPTION 'ACCOUNT_BLOCKED: Your account has temporarily been restricted. Please contact the NightBite team.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.user_id = v_uid
      AND o.store_id = p_store_id
      AND o.status IN ('PENDING', 'ACCEPTED')
  ) THEN
    RAISE EXCEPTION 'ACTIVE_ORDER_EXISTS: You already have an active order in progress. You can place a new order once it is delivered or cancelled.';
  END IF;

  CREATE TEMP TABLE tmp_requested_items (
    product_id uuid PRIMARY KEY,
    quantity integer NOT NULL,
    is_combo boolean NOT NULL DEFAULT false,
    effective_unit_price numeric(10, 2) NOT NULL DEFAULT 0,
    unit_mrp numeric(10, 2) NOT NULL DEFAULT 0,
    is_combo_applied boolean NOT NULL DEFAULT false
  ) ON COMMIT DROP;

  INSERT INTO tmp_requested_items (product_id, quantity, is_combo)
  SELECT
    (elem->>'product_id')::uuid AS product_id,
    SUM((elem->>'quantity')::integer)::integer AS quantity,
    BOOL_OR(COALESCE((elem->>'is_combo')::boolean, false)) AS is_combo
  FROM jsonb_array_elements(p_items) AS elem
  GROUP BY (elem->>'product_id')::uuid;

  IF NOT EXISTS (SELECT 1 FROM tmp_requested_items) THEN
    RAISE EXCEPTION 'EMPTY_CART: No valid items selected.';
  END IF;

  -- Lock all products in deterministic order and validate stock
  FOR v_item IN
    SELECT product_id, quantity, is_combo
    FROM tmp_requested_items
    ORDER BY product_id
  LOOP
    IF v_item.quantity < 1 OR v_item.quantity > 5 THEN
      RAISE EXCEPTION 'INVALID_QUANTITY: Quantity per product must be between 1 and 5.';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id AND store_id = p_store_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_product.is_active THEN
      RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: One or more selected products are no longer available in this store.';
    END IF;

    IF v_product.total_stock < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: % is out of stock (only % in stock).',
        v_product.name, GREATEST(0, v_product.total_stock);
    END IF;

    SELECT COALESCE(SUM(oi.quantity), 0)::integer INTO v_queued_need
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE o.store_id = p_store_id
      AND o.status = 'PENDING'
      AND oi.product_id = v_item.product_id;

    v_available := v_product.total_stock - v_product.reserved_stock - v_queued_need;
    IF v_available < v_item.quantity THEN
      v_all_available := false;
    END IF;
  END LOOP;

  -- Compute server-verified effective unit prices (applying combo discounts when qualified)
  FOR v_item IN
    SELECT product_id, quantity, is_combo
    FROM tmp_requested_items
    ORDER BY product_id
  LOOP
    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id AND store_id = p_store_id;

    v_effective_mrp := COALESCE(NULLIF(v_product.combo_mrp, 0), v_product.selling_price);
    v_effective_unit_price := v_product.selling_price;
    v_combo_applied := false;

    IF v_item.is_combo
      AND COALESCE(v_product.is_combo_eligible, false)
      AND v_product.combo_price IS NOT NULL
      AND v_product.combo_price >= 0
      AND v_product.combo_price < v_effective_mrp
    THEN
      SELECT EXISTS (
        SELECT 1
        FROM tmp_requested_items q
        JOIN public.products qp ON qp.id = q.product_id
        WHERE q.product_id <> v_item.product_id
          AND q.quantity > 0
          AND qp.store_id = p_store_id
          AND NOT (
            q.is_combo
            AND COALESCE(qp.is_combo_eligible, false)
            AND qp.combo_price IS NOT NULL
          )
          AND (
            COALESCE(v_product.combo_condition_type, 'any') = 'any'
            OR (
              v_product.combo_condition_type = 'category'
              AND trim(COALESCE(v_product.combo_condition_category, '')) <> ''
              AND lower(trim(COALESCE(qp.category_id, ''))) = lower(trim(v_product.combo_condition_category))
            )
            OR (
              v_product.combo_condition_type = 'product'
              AND COALESCE(v_product.combo_condition_product_ids, '[]'::jsonb) ? qp.id::text
            )
          )
      ) INTO v_qualified;

      IF v_qualified THEN
        v_effective_unit_price := v_product.combo_price;
        v_combo_applied := true;
      END IF;
    END IF;

    UPDATE tmp_requested_items
    SET
      effective_unit_price = v_effective_unit_price,
      unit_mrp = CASE WHEN v_combo_applied THEN v_effective_mrp ELSE v_product.selling_price END,
      is_combo_applied = v_combo_applied
    WHERE product_id = v_item.product_id;

    v_total := v_total + (v_effective_unit_price * v_item.quantity);
  END LOOP;

  -- Lock/read current store order reset epoch and draw next sequential number (1, 2, 3...)
  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (p_store_id, 'order_number_epoch', jsonb_build_object('epoch', 1, 'reset_at', null), v_now)
  ON CONFLICT (store_id, key) DO NOTHING;

  SELECT GREATEST(1, COALESCE((value->>'epoch')::integer, 1))
  INTO v_order_epoch
  FROM public.app_settings
  WHERE store_id = p_store_id AND key = 'order_number_epoch'
  FOR SHARE;

  v_order_number := CASE
    WHEN p_store_id = 'vedavati' THEN nextval('public.vedavati_order_number_seq')::text
    ELSE nextval('public.order_number_seq')::text
  END;

  IF v_all_available THEN
    UPDATE public.products p
    SET reserved_stock = p.reserved_stock + t.quantity
    FROM tmp_requested_items t
    WHERE p.id = t.product_id AND p.store_id = p_store_id;

    INSERT INTO public.orders (
      user_id, store_id, order_number, order_reset_epoch, total_amount, status, accepted_at, collection_deadline
    )
    VALUES (
      v_uid, p_store_id, v_order_number, v_order_epoch, v_total, 'ACCEPTED', v_now, v_now + interval '15 minutes'
    )
    RETURNING * INTO v_order;
  ELSE
    INSERT INTO public.orders (user_id, store_id, order_number, order_reset_epoch, total_amount, status)
    VALUES (v_uid, p_store_id, v_order_number, v_order_epoch, v_total, 'PENDING')
    RETURNING * INTO v_order;

    SELECT COUNT(*)::integer INTO v_queue_pos
    FROM public.orders
    WHERE store_id = p_store_id
      AND status = 'PENDING'
      AND (created_at, id) <= (v_order.created_at, v_order.id);
  END IF;

  INSERT INTO public.order_items (
    order_id,
    product_id,
    product_name_snapshot,
    product_image_snapshot,
    pack_size_snapshot,
    unit_price_snapshot,
    unit_original_price_snapshot,
    unit_mrp_snapshot,
    is_combo_applied,
    quantity,
    subtotal
  )
  SELECT
    v_order.id,
    p.id,
    p.name,
    p.image_url,
    p.pack_size,
    t.effective_unit_price,
    p.original_price,
    t.unit_mrp,
    t.is_combo_applied,
    t.quantity,
    (t.effective_unit_price * t.quantity)
  FROM tmp_requested_items t
  JOIN public.products p ON p.id = t.product_id;

  INSERT INTO public.daily_order_tracking (user_id, store_id, order_id, order_date)
  VALUES (v_uid, p_store_id, v_order.id, v_ist_date);

  DELETE FROM public.cart_items
  WHERE user_id = v_uid AND store_id = p_store_id;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'total_amount', v_order.total_amount,
    'status', v_order.status,
    'created_at', v_order.created_at,
    'queue_position', v_queue_pos
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_store_status(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_store_status(boolean, text, text, timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
