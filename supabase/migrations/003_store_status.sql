-- NightBite Incremental Migration 003:
-- Live Store Open / Store Close status + student message + server-side checkout guard

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage app settings" ON public.app_settings;
CREATE POLICY "Admins manage app settings"
  ON public.app_settings FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Anyone can read store_status setting" ON public.app_settings;
CREATE POLICY "Anyone can read store_status setting"
  ON public.app_settings FOR SELECT
  TO anon, authenticated
  USING (key = 'store_status');

-- Seed default open state if missing
INSERT INTO public.app_settings (key, value)
VALUES ('store_status', '{"is_open": true, "closed_message": ""}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_store_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.app_settings;
BEGIN
  SELECT * INTO v_row
  FROM public.app_settings
  WHERE key = 'store_status';

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'is_open', true,
      'closed_message', '',
      'updated_at', now()
    );
  END IF;

  RETURN jsonb_build_object(
    'is_open', COALESCE((v_row.value->>'is_open')::boolean, true),
    'closed_message', COALESCE(v_row.value->>'closed_message', ''),
    'updated_at', v_row.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_store_status(
  p_is_open boolean,
  p_closed_message text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_msg text := COALESCE(trim(p_closed_message), '');
  v_payload jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  IF p_is_open THEN
    v_msg := '';
  END IF;

  v_payload := jsonb_build_object(
    'is_open', p_is_open,
    'closed_message', v_msg
  );

  INSERT INTO public.app_settings (key, value, updated_at)
  VALUES ('store_status', v_payload, v_now)
  ON CONFLICT (key)
  DO UPDATE SET value = v_payload, updated_at = v_now;

  RETURN jsonb_build_object(
    'is_open', p_is_open,
    'closed_message', v_msg,
    'updated_at', v_now
  );
END;
$$;

-- Enforce store open status during atomic order placement
CREATE OR REPLACE FUNCTION public.place_order(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ist_date date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_user public.users;
  v_order public.orders;
  v_total numeric(10, 2) := 0;
  v_item record;
  v_product public.products;
  v_available integer;
  v_store_setting jsonb;
  v_store_open boolean := true;
  v_closed_msg text := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Please continue as guest before ordering.';
  END IF;

  SELECT value INTO v_store_setting
  FROM public.app_settings
  WHERE key = 'store_status';

  IF FOUND THEN
    v_store_open := COALESCE((v_store_setting->>'is_open')::boolean, true);
    v_closed_msg := COALESCE(v_store_setting->>'closed_message', '');
    IF NOT v_store_open THEN
      IF v_closed_msg <> '' THEN
        RAISE EXCEPTION 'STORE_CLOSED: Store is currently closed. %', v_closed_msg;
      ELSE
        RAISE EXCEPTION 'STORE_CLOSED: NightBite is currently closed.';
      END IF;
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CART: Your cart is empty.';
  END IF;

  INSERT INTO public.users (id)
  VALUES (v_uid)
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_user
  FROM public.users
  WHERE id = v_uid
  FOR UPDATE;

  IF v_user.is_blocked THEN
    RAISE EXCEPTION 'ACCOUNT_BLOCKED: Your account has temporarily been restricted. Please contact the NightBite team.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.daily_order_tracking d
    WHERE d.user_id = v_uid AND d.order_date = v_ist_date
  ) THEN
    RAISE EXCEPTION 'DAILY_LIMIT_REACHED: You''ve already placed your order for tonight! You can order again tomorrow.';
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
    WHERE id = v_item.product_id
    FOR SHARE;

    IF NOT FOUND OR NOT v_product.is_active THEN
      RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: One or more selected products are no longer available.';
    END IF;

    v_available := v_product.total_stock - v_product.reserved_stock;
    IF v_available < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: Only % left of %.', GREATEST(0, v_available), v_product.name;
    END IF;

    v_total := v_total + (v_product.selling_price * v_item.quantity);
  END LOOP;

  INSERT INTO public.orders (user_id, total_amount, status)
  VALUES (v_uid, v_total, 'PENDING')
  RETURNING * INTO v_order;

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

  INSERT INTO public.daily_order_tracking (user_id, order_id, order_date)
  VALUES (v_uid, v_order.id, v_ist_date);

  DELETE FROM public.cart_items WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'total_amount', v_order.total_amount,
    'status', v_order.status,
    'created_at', v_order.created_at
  );
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.app_settings;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

GRANT SELECT ON public.app_settings TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.app_settings TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_store_status() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_store_status(boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
