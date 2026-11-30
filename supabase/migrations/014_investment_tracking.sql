-- Migration 014: Investment and Total Investment calculation based on Canteen Price (original_price)
-- Safe & idempotent: run in Supabase SQL Editor.

-- 1. Add unit_original_price_snapshot to order_items to preserve canteen price historical snapshots
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS unit_original_price_snapshot numeric(10, 2) NOT NULL DEFAULT 0;

-- 2. Update place_order to record unit_original_price_snapshot from products.original_price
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
  v_store_available_stock integer := 0;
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

  SELECT COALESCE(SUM(GREATEST(0, p.total_stock - p.reserved_stock)), 0)::integer
  INTO v_store_available_stock
  FROM public.products p
  WHERE p.store_id = p_store_id
    AND p.is_active = true;

  IF v_total_qty < 2 AND v_store_available_stock >= 2 THEN
    RAISE EXCEPTION 'MIN_CART_QUANTITY: Minimum order quantity is 2 items.';
  END IF;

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
    unit_original_price_snapshot,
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
    p.original_price,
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

-- 3. Update admin_confirm_collection to atomically update lifetime_investment simultaneously with lifetime_revenue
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
  v_lifetime_investment numeric;
  v_order_investment numeric := 0;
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
    SELECT product_id, quantity, unit_original_price_snapshot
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

    v_order_investment := v_order_investment + (COALESCE(v_item.unit_original_price_snapshot, 0) * v_item.quantity);
  END LOOP;

  UPDATE public.orders
  SET
    status = 'COMPLETED',
    collected_at = v_now
  WHERE id = p_order_id AND store_id = v_admin_store
  RETURNING * INTO v_order;

  -- Revenue Update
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

  -- Investment Update (based on Canteen Price / original_price)
  SELECT (value->>'total')::numeric INTO v_lifetime_investment
  FROM public.app_settings
  WHERE store_id = v_admin_store AND key = 'lifetime_investment'
  FOR UPDATE;

  IF NOT FOUND OR v_lifetime_investment IS NULL THEN
    SELECT COALESCE(SUM(oi.unit_original_price_snapshot * oi.quantity), 0) INTO v_lifetime_investment
    FROM public.orders o
    JOIN public.order_items oi ON oi.order_id = o.id
    WHERE o.store_id = v_admin_store AND o.status = 'COMPLETED';
  ELSE
    v_lifetime_investment := v_lifetime_investment + v_order_investment;
  END IF;

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'lifetime_investment', jsonb_build_object('total', v_lifetime_investment), v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = jsonb_build_object('total', v_lifetime_investment), updated_at = v_now;

  PERFORM public.process_order_queue(v_admin_store);

  RETURN v_order;
END;
$$;

-- 4. Investment Reset & Total Investment functions
CREATE OR REPLACE FUNCTION public.admin_get_investment_reset_at()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_val text;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT value->>'reset_at'
  INTO v_val
  FROM public.app_settings
  WHERE store_id = v_admin_store AND key = 'investment_reset_at';

  IF v_val IS NULL OR v_val = '' THEN
    RETURN NULL;
  END IF;

  RETURN v_val::timestamptz;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reset_investment()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_now timestamptz := now();
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'investment_reset_at', jsonb_build_object('reset_at', v_now), v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = jsonb_build_object('reset_at', v_now), updated_at = v_now;

  RETURN v_now;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_total_investment()
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_stored numeric;
  v_orders_sum numeric;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT (value->>'total')::numeric
  INTO v_stored
  FROM public.app_settings
  WHERE store_id = v_admin_store AND key = 'lifetime_investment';

  SELECT COALESCE(SUM(oi.unit_original_price_snapshot * oi.quantity), 0)
  INTO v_orders_sum
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  WHERE o.store_id = v_admin_store AND o.status = 'COMPLETED';

  RETURN GREATEST(COALESCE(v_stored, 0), v_orders_sum);
END;
$$;

-- Seed lifetime_investment and store status for existing stores
INSERT INTO public.app_settings (store_id, key, value, updated_at)
VALUES
  (
    'ganga_b',
    'lifetime_investment',
    jsonb_build_object(
      'total',
      COALESCE((
        SELECT SUM(oi.unit_original_price_snapshot * oi.quantity)
        FROM public.orders o
        JOIN public.order_items oi ON oi.order_id = o.id
        WHERE o.store_id = 'ganga_b' AND o.status = 'COMPLETED'
      ), 0)
    ),
    now()
  ),
  (
    'vedavati',
    'lifetime_investment',
    '{"total": 0}'::jsonb,
    now()
  )
ON CONFLICT (store_id, key) DO NOTHING;

GRANT EXECUTE ON FUNCTION public.admin_get_investment_reset_at() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_investment() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_total_investment() TO authenticated;

NOTIFY pgrst, 'reload schema';
