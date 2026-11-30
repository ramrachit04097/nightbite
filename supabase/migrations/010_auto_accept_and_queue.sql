-- NightBite Incremental Migration 010:
-- 1. Automatic order acceptance on placement when stock is available
-- 2. FIFO order queue ('PENDING') when stock is currently reserved by uncollected orders
-- 3. Queue processing on cancellation, expiration, collection confirmation, deletion, and stock restock
-- 4. Automatic rejection with 'Out of stock items' reason when collected orders exhaust physical stock

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS rejection_reason text;

-- ============================================================================
-- 1. QUEUE PROCESSOR (FIFO per store)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.process_order_queue(p_store_id text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_order public.orders;
  v_item record;
  v_product public.products;
  v_available integer;
  v_has_out_of_stock boolean;
  v_can_accept boolean;
  v_out_of_stock_names text[];
  v_reserved_by_earlier jsonb := '{}'::jsonb;
  v_earlier_qty integer;
  v_accepted_count integer := 0;
BEGIN
  FOR v_order IN
    SELECT *
    FROM public.orders
    WHERE store_id = p_store_id AND status = 'PENDING'
    ORDER BY created_at ASC, id ASC
    FOR UPDATE
  LOOP
    v_has_out_of_stock := false;
    v_can_accept := true;
    v_out_of_stock_names := ARRAY[]::text[];

    FOR v_item IN
      SELECT oi.product_id, oi.quantity, oi.product_name_snapshot
      FROM public.order_items oi
      WHERE oi.order_id = v_order.id
      ORDER BY oi.product_id
    LOOP
      SELECT * INTO v_product
      FROM public.products
      WHERE id = v_item.product_id AND store_id = p_store_id
      FOR UPDATE;

      IF NOT FOUND OR NOT v_product.is_active OR v_product.total_stock < v_item.quantity THEN
        v_has_out_of_stock := true;
        v_can_accept := false;
        v_out_of_stock_names := array_append(
          v_out_of_stock_names,
          COALESCE(v_product.name, v_item.product_name_snapshot)
        );
      ELSE
        v_earlier_qty := COALESCE((v_reserved_by_earlier ->> v_item.product_id::text)::integer, 0);
        v_available := v_product.total_stock - v_product.reserved_stock - v_earlier_qty;
        IF v_available < v_item.quantity THEN
          v_can_accept := false;
        END IF;
      END IF;
    END LOOP;

    IF v_has_out_of_stock THEN
      UPDATE public.orders
      SET
        status = 'REJECTED',
        rejection_reason = 'Out of stock items: ' || array_to_string(v_out_of_stock_names, ', ')
      WHERE id = v_order.id;
    ELSIF v_can_accept THEN
      UPDATE public.products p
      SET reserved_stock = p.reserved_stock + oi.quantity
      FROM public.order_items oi
      WHERE oi.order_id = v_order.id
        AND p.id = oi.product_id
        AND p.store_id = p_store_id;

      UPDATE public.orders
      SET
        status = 'ACCEPTED',
        accepted_at = v_now,
        collection_deadline = v_now + interval '15 minutes'
      WHERE id = v_order.id;

      v_accepted_count := v_accepted_count + 1;
    ELSE
      -- Keep in queue and protect needed units so later orders cannot jump ahead
      FOR v_item IN
        SELECT oi.product_id, oi.quantity
        FROM public.order_items oi
        WHERE oi.order_id = v_order.id
      LOOP
        v_earlier_qty := COALESCE((v_reserved_by_earlier ->> v_item.product_id::text)::integer, 0);
        v_reserved_by_earlier := jsonb_set(
          v_reserved_by_earlier,
          ARRAY[v_item.product_id::text],
          to_jsonb(v_earlier_qty + v_item.quantity),
          true
        );
      END LOOP;
    END IF;
  END LOOP;

  RETURN v_accepted_count;
END;
$$;

-- ============================================================================
-- 2. CUSTOMER QUEUE POSITION LOOKUP
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_customer_queue_info(p_store_id text DEFAULT 'ganga_b')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_total integer := 0;
  v_result jsonb := '{}'::jsonb;
  v_row record;
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;

  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  SELECT COUNT(*)::integer INTO v_total
  FROM public.orders
  WHERE store_id = p_store_id AND status = 'PENDING';

  FOR v_row IN
    WITH ranked AS (
      SELECT
        id,
        user_id,
        ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC)::integer AS pos
      FROM public.orders
      WHERE store_id = p_store_id AND status = 'PENDING'
    )
    SELECT id, pos
    FROM ranked
    WHERE user_id = v_uid
  LOOP
    v_result := jsonb_set(
      v_result,
      ARRAY[v_row.id::text],
      jsonb_build_object('position', v_row.pos, 'total', v_total),
      true
    );
  END LOOP;

  RETURN v_result;
END;
$$;

-- ============================================================================
-- 3. AUTO-ACCEPT OR QUEUE ON PLACE_ORDER
-- ============================================================================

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
  v_total numeric(10, 2) := 0;
  v_total_qty integer := 0;
  v_item record;
  v_product public.products;
  v_available integer;
  v_queued_need integer;
  v_all_available boolean := true;
  v_store_setting jsonb;
  v_store_open boolean := true;
  v_closed_msg text := '';
  v_reopen_at timestamptz := NULL;
  v_default_loc text;
  v_queue_pos integer := NULL;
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
    BEGIN
      v_reopen_at := NULLIF(v_store_setting->>'reopen_at', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_reopen_at := NULL;
    END;

    IF NOT v_store_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
      v_store_open := true;
      UPDATE public.app_settings
      SET value = jsonb_build_object(
            'is_open', true,
            'closed_message', '',
            'pickup_location', COALESCE(NULLIF(trim(v_store_setting->>'pickup_location'), ''), v_default_loc),
            'reopen_at', null
          ),
          updated_at = v_now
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
    SELECT 1 FROM public.daily_order_tracking d
    WHERE d.user_id = v_uid AND d.store_id = p_store_id AND d.order_date = v_ist_date
  ) THEN
    RAISE EXCEPTION 'DAILY_LIMIT_REACHED: You''ve already placed your order for tonight at this store! You can order again tomorrow.';
  END IF;

  CREATE TEMP TABLE tmp_requested_items (
    product_id uuid PRIMARY KEY,
    quantity integer NOT NULL
  ) ON COMMIT DROP;

  INSERT INTO tmp_requested_items (product_id, quantity)
  SELECT
    (elem->>'product_id')::uuid AS product_id,
    SUM((elem->>'quantity')::integer)::integer AS quantity
  FROM jsonb_array_elements(p_items) AS elem
  GROUP BY (elem->>'product_id')::uuid;

  IF NOT EXISTS (SELECT 1 FROM tmp_requested_items) THEN
    RAISE EXCEPTION 'EMPTY_CART: No valid items selected.';
  END IF;

  SELECT COALESCE(SUM(quantity), 0)::integer INTO v_total_qty
  FROM tmp_requested_items;

  IF v_total_qty < 2 THEN
    RAISE EXCEPTION 'MIN_CART_QUANTITY: Minimum order quantity is 2 items.';
  END IF;

  -- Lock products deterministically and evaluate immediate stock vs queue eligibility
  FOR v_item IN
    SELECT product_id, quantity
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

    -- Also count any earlier queued orders waiting on this product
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

    v_total := v_total + (v_product.selling_price * v_item.quantity);
  END LOOP;

  v_order_number := CASE
    WHEN p_store_id = 'vedavati' THEN 'VD' || nextval('public.vedavati_order_number_seq')::text
    ELSE 'NB' || nextval('public.order_number_seq')::text
  END;

  IF v_all_available THEN
    -- Reserve stock immediately and auto-accept the order
    UPDATE public.products p
    SET reserved_stock = p.reserved_stock + t.quantity
    FROM tmp_requested_items t
    WHERE p.id = t.product_id AND p.store_id = p_store_id;

    INSERT INTO public.orders (
      user_id, store_id, order_number, total_amount, status, accepted_at, collection_deadline
    )
    VALUES (
      v_uid, p_store_id, v_order_number, v_total, 'ACCEPTED', v_now, v_now + interval '15 minutes'
    )
    RETURNING * INTO v_order;
  ELSE
    -- Put order into the FIFO queue ('PENDING') without reserving stock yet
    INSERT INTO public.orders (user_id, store_id, order_number, total_amount, status)
    VALUES (v_uid, p_store_id, v_order_number, v_total, 'PENDING')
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
    quantity,
    subtotal
  )
  SELECT
    v_order.id,
    p.id,
    p.name,
    p.image_url,
    p.pack_size,
    p.selling_price,
    t.quantity,
    (p.selling_price * t.quantity)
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

-- ============================================================================
-- 4. QUEUE-AWARE CANCELLATION, EXPIRATION, COLLECTION, DELETION & RESTOCK
-- ============================================================================

CREATE OR REPLACE FUNCTION public.expire_overdue_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order record;
  v_item record;
  v_count integer := 0;
  v_now timestamptz := now();
  v_stores text[] := ARRAY[]::text[];
  v_store text;
BEGIN
  FOR v_order IN
    SELECT id, store_id
    FROM public.orders
    WHERE status = 'ACCEPTED' AND collection_deadline <= v_now
    ORDER BY id
    FOR UPDATE SKIP LOCKED
  LOOP
    FOR v_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = v_order.id
      ORDER BY product_id
    LOOP
      PERFORM 1 FROM public.products WHERE id = v_item.product_id FOR UPDATE;
      UPDATE public.products
      SET reserved_stock = GREATEST(0, reserved_stock - v_item.quantity)
      WHERE id = v_item.product_id;
    END LOOP;

    UPDATE public.orders
    SET
      status = 'EXPIRED',
      expired_at = v_now
    WHERE id = v_order.id;

    IF NOT (v_order.store_id = ANY(v_stores)) THEN
      v_stores := array_append(v_stores, v_order.store_id);
    END IF;

    v_count := v_count + 1;
  END LOOP;

  IF v_count > 0 THEN
    FOREACH v_store IN ARRAY v_stores LOOP
      PERFORM public.process_order_queue(v_store);
    END LOOP;
  END IF;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.customer_cancel_order(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_item record;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Please continue as guest.';
  END IF;

  PERFORM public.expire_overdue_orders();

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.user_id <> v_uid THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order not found.';
  END IF;

  IF v_order.status NOT IN ('PENDING', 'ACCEPTED') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only queued or accepted orders can be cancelled.';
  END IF;

  IF v_order.status = 'ACCEPTED' THEN
    FOR v_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = p_order_id
      ORDER BY product_id
    LOOP
      PERFORM 1 FROM public.products WHERE id = v_item.product_id FOR UPDATE;
      UPDATE public.products
      SET reserved_stock = GREATEST(0, reserved_stock - v_item.quantity)
      WHERE id = v_item.product_id;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET
    status = 'CANCELLED',
    cancelled_at = v_now
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  PERFORM public.process_order_queue(v_order.store_id);

  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_cancel_order(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_order public.orders;
  v_item record;
  v_now timestamptz := now();
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND store_id = v_admin_store
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status NOT IN ('PENDING', 'ACCEPTED') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only queued or accepted orders can be cancelled.';
  END IF;

  IF v_order.status = 'ACCEPTED' THEN
    FOR v_item IN
      SELECT product_id, quantity
      FROM public.order_items
      WHERE order_id = p_order_id
      ORDER BY product_id
    LOOP
      PERFORM 1 FROM public.products WHERE id = v_item.product_id AND store_id = v_admin_store FOR UPDATE;
      UPDATE public.products
      SET reserved_stock = GREATEST(0, reserved_stock - v_item.quantity)
      WHERE id = v_item.product_id AND store_id = v_admin_store;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET
    status = 'CANCELLED',
    cancelled_at = v_now
  WHERE id = p_order_id AND store_id = v_admin_store
  RETURNING * INTO v_order;

  PERFORM public.process_order_queue(v_admin_store);

  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_confirm_collection(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_order public.orders;
  v_item record;
  v_now timestamptz := now();
  v_lifetime_total numeric;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  PERFORM public.expire_overdue_orders();

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND store_id = v_admin_store
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status = 'EXPIRED' THEN
    RAISE EXCEPTION 'ORDER_EXPIRED: Collection window has expired.';
  END IF;

  IF v_order.status <> 'ACCEPTED' THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only ACCEPTED orders can be marked collected.';
  END IF;

  FOR v_item IN
    SELECT product_id, quantity
    FROM public.order_items
    WHERE order_id = p_order_id
    ORDER BY product_id
  LOOP
    PERFORM 1 FROM public.products WHERE id = v_item.product_id AND store_id = v_admin_store FOR UPDATE;
    UPDATE public.products
    SET
      total_stock = GREATEST(0, total_stock - v_item.quantity),
      reserved_stock = GREATEST(0, reserved_stock - v_item.quantity)
    WHERE id = v_item.product_id AND store_id = v_admin_store;
  END LOOP;

  UPDATE public.orders
  SET
    status = 'COMPLETED',
    collected_at = v_now
  WHERE id = p_order_id AND store_id = v_admin_store
  RETURNING * INTO v_order;

  SELECT (value->>'total')::numeric INTO v_lifetime_total
  FROM public.app_settings
  WHERE store_id = v_admin_store AND key = 'lifetime_revenue'
  FOR UPDATE;

  IF NOT FOUND OR v_lifetime_total IS NULL THEN
    SELECT COALESCE(SUM(total_amount), 0) INTO v_lifetime_total
    FROM public.orders
    WHERE store_id = v_admin_store AND status = 'COMPLETED';
  ELSE
    v_lifetime_total := v_lifetime_total + v_order.total_amount;
  END IF;

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'lifetime_revenue', jsonb_build_object('total', v_lifetime_total), v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = jsonb_build_object('total', v_lifetime_total), updated_at = v_now;

  -- Release queue: auto-reject queued orders whose items are now out of stock, or promote remaining ones
  PERFORM public.process_order_queue(v_admin_store);

  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_orders(p_order_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_order public.orders;
  v_item record;
  v_deleted integer := 0;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_order IN
    SELECT *
    FROM public.orders
    WHERE id = ANY(p_order_ids) AND store_id = v_admin_store
    ORDER BY id
    FOR UPDATE
  LOOP
    IF v_order.status = 'ACCEPTED' THEN
      FOR v_item IN
        SELECT product_id, quantity
        FROM public.order_items
        WHERE order_id = v_order.id
        ORDER BY product_id
      LOOP
        PERFORM 1 FROM public.products WHERE id = v_item.product_id AND store_id = v_admin_store FOR UPDATE;
        UPDATE public.products
        SET reserved_stock = GREATEST(0, reserved_stock - v_item.quantity)
        WHERE id = v_item.product_id AND store_id = v_admin_store;
      END LOOP;
    END IF;

    DELETE FROM public.daily_order_tracking WHERE order_id = v_order.id;
    DELETE FROM public.orders WHERE id = v_order.id AND store_id = v_admin_store;

    v_deleted := v_deleted + 1;
  END LOOP;

  IF v_deleted > 0 THEN
    PERFORM public.process_order_queue(v_admin_store);
  END IF;

  RETURN v_deleted;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_stock(
  p_product_id uuid,
  p_delta integer DEFAULT NULL,
  p_new_total integer DEFAULT NULL
)
RETURNS public.products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_product public.products;
  v_target integer;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND store_id = v_admin_store
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCT_NOT_FOUND';
  END IF;

  IF p_delta IS NOT NULL THEN
    v_target := v_product.total_stock + p_delta;
  ELSIF p_new_total IS NOT NULL THEN
    v_target := p_new_total;
  ELSE
    RAISE EXCEPTION 'INVALID_ARGS: Provide delta or new_total.';
  END IF;

  IF v_target < v_product.reserved_stock THEN
    RAISE EXCEPTION 'INVALID_STOCK: Total stock (%) cannot be less than currently reserved stock (%).',
      v_target, v_product.reserved_stock;
  END IF;

  UPDATE public.products
  SET total_stock = v_target
  WHERE id = p_product_id AND store_id = v_admin_store
  RETURNING * INTO v_product;

  PERFORM public.process_order_queue(v_admin_store);

  RETURN v_product;
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_cart_item(
  p_product_id uuid,
  p_quantity integer,
  p_store_id text DEFAULT 'ganga_b'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_product public.products;
  v_clamped integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  INSERT INTO public.users (id)
  VALUES (v_uid)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.store_customers (user_id, store_id)
  VALUES (v_uid, p_store_id)
  ON CONFLICT (user_id, store_id) DO NOTHING;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    DELETE FROM public.cart_items
    WHERE user_id = v_uid AND store_id = p_store_id AND product_id = p_product_id;
    RETURN;
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id AND store_id = p_store_id;

  IF NOT FOUND OR NOT v_product.is_active THEN
    DELETE FROM public.cart_items
    WHERE user_id = v_uid AND store_id = p_store_id AND product_id = p_product_id;
    RAISE EXCEPTION 'PRODUCT_UNAVAILABLE';
  END IF;

  IF v_product.total_stock <= 0 THEN
    DELETE FROM public.cart_items
    WHERE user_id = v_uid AND store_id = p_store_id AND product_id = p_product_id;
    RAISE EXCEPTION 'OUT_OF_STOCK';
  END IF;

  v_clamped := LEAST(5, LEAST(v_product.total_stock, p_quantity));

  INSERT INTO public.cart_items (user_id, store_id, product_id, quantity, updated_at)
  VALUES (v_uid, p_store_id, p_product_id, v_clamped, now())
  ON CONFLICT (user_id, store_id, product_id)
  DO UPDATE SET quantity = v_clamped, updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.process_order_queue(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_cart_item(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_queue_info(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
