-- Migration 015: Blinkit-Style Combo / Add-on Offers
-- Safe & idempotent: run in Supabase SQL Editor.

-- 1. Add combo offer configuration columns to public.products
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_combo_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS combo_price numeric(10, 2),
  ADD COLUMN IF NOT EXISTS combo_mrp numeric(10, 2),
  ADD COLUMN IF NOT EXISTS combo_condition_type text NOT NULL DEFAULT 'any',
  ADD COLUMN IF NOT EXISTS combo_condition_category text,
  ADD COLUMN IF NOT EXISTS combo_condition_product_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'products_combo_condition_type_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_combo_condition_type_check
      CHECK (combo_condition_type IN ('any', 'category', 'product'));
  END IF;
END;
$$;

-- 2. Track combo opt-in in cart_items and applied combo metadata on order_items
ALTER TABLE public.cart_items
  ADD COLUMN IF NOT EXISTS is_combo boolean NOT NULL DEFAULT false;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS is_combo_applied boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS unit_mrp_snapshot numeric(10, 2);

-- 3. Update upsert_cart_item to persist is_combo flag alongside quantity
DROP FUNCTION IF EXISTS public.upsert_cart_item(uuid, integer, text);
DROP FUNCTION IF EXISTS public.upsert_cart_item(uuid, integer, text, boolean);

CREATE OR REPLACE FUNCTION public.upsert_cart_item(
  p_product_id uuid,
  p_quantity integer,
  p_store_id text DEFAULT 'ganga_b',
  p_is_combo boolean DEFAULT false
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
  v_is_combo boolean := COALESCE(p_is_combo, false);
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
  IF NOT COALESCE(v_product.is_combo_eligible, false) THEN
    v_is_combo := false;
  END IF;

  INSERT INTO public.cart_items (user_id, store_id, product_id, quantity, is_combo, updated_at)
  VALUES (v_uid, p_store_id, p_product_id, v_clamped, v_is_combo, now())
  ON CONFLICT (user_id, store_id, product_id)
  DO UPDATE SET quantity = v_clamped, is_combo = v_is_combo, updated_at = now();
END;
$$;

-- 4. Update place_order to securely evaluate & apply Blinkit-style combo prices server-side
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

  SELECT COALESCE(SUM(quantity), 0)::integer INTO v_total_qty
  FROM tmp_requested_items;

  SELECT COALESCE(SUM(GREATEST(0, p.total_stock - p.reserved_stock)), 0)::integer
  INTO v_store_available_stock
  FROM public.products p
  WHERE p.store_id = p_store_id
    AND p.is_active = true;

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

GRANT EXECUTE ON FUNCTION public.upsert_cart_item(uuid, integer, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
