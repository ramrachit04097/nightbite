-- NightBite All-In-One Idempotent Sync Script (Migrations 002 - 010)
-- Safe to run on top of 001_nightbite_schema.sql or any partial migration state.
-- Covers:
--   1. Multi-store isolation ('ganga_b' preserved + clean 'vedavati' store)
--   2. 5-minute collection timer extension (extend_order_deadline)
--   3. Auto-accept on placement & FIFO order queue + out-of-stock auto-rejection
--   4. Customer & Admin order cancellation + queue advancement
--   5. Store Open / Close / Opening Timer / Scheduled Open / Pickup Location
--   6. Resettable Revenue & persistent non-resettable Total Revenue
--   7. Vedavati admin linking (adminvedavati@nightbite.in)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. SEQUENCES & STORE VALIDATOR
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.order_number_seq START WITH 1001 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.vedavati_order_number_seq START WITH 1001 INCREMENT BY 1;

CREATE OR REPLACE FUNCTION public.is_valid_store(p_store_id text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_store_id IN ('ganga_b', 'vedavati');
$$;

-- ============================================================================
-- 2. TABLES, COLUMNS, CONSTRAINTS & INDEXES
-- ============================================================================

-- ADMINS
ALTER TABLE public.admins
  ADD COLUMN IF NOT EXISTS store_id text NOT NULL DEFAULT 'ganga_b';

ALTER TABLE public.admins DROP CONSTRAINT IF EXISTS admins_store_id_check;
ALTER TABLE public.admins
  ADD CONSTRAINT admins_store_id_check CHECK (store_id IN ('ganga_b', 'vedavati'));

-- PRODUCTS (all existing products remain in 'ganga_b')
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS store_id text NOT NULL DEFAULT 'ganga_b';

ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_store_id_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_store_id_check CHECK (store_id IN ('ganga_b', 'vedavati'));

CREATE INDEX IF NOT EXISTS idx_products_store_active
  ON public.products (store_id, is_active, name);

-- ORDERS (all existing orders remain in 'ganga_b')
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS store_id text NOT NULL DEFAULT 'ganga_b';

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS deadline_extended boolean NOT NULL DEFAULT false;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS rejection_reason text;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_store_id_check;
ALTER TABLE public.orders
  ADD CONSTRAINT orders_store_id_check CHECK (store_id IN ('ganga_b', 'vedavati'));

CREATE INDEX IF NOT EXISTS idx_orders_store_user_created
  ON public.orders (store_id, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_store_status_deadline
  ON public.orders (store_id, status, collection_deadline);

-- DAILY_ORDER_TRACKING (1 order per day per user PER STORE)
ALTER TABLE public.daily_order_tracking
  ADD COLUMN IF NOT EXISTS store_id text NOT NULL DEFAULT 'ganga_b';

ALTER TABLE public.daily_order_tracking DROP CONSTRAINT IF EXISTS daily_order_tracking_store_id_check;
ALTER TABLE public.daily_order_tracking
  ADD CONSTRAINT daily_order_tracking_store_id_check CHECK (store_id IN ('ganga_b', 'vedavati'));

ALTER TABLE public.daily_order_tracking DROP CONSTRAINT IF EXISTS daily_order_tracking_user_date_unique;
ALTER TABLE public.daily_order_tracking DROP CONSTRAINT IF EXISTS daily_order_tracking_user_store_date_unique;

CREATE INDEX IF NOT EXISTS idx_daily_order_tracking_user_store_date
  ON public.daily_order_tracking (user_id, store_id, order_date);

-- CART_ITEMS (separate cart per user PER STORE)
ALTER TABLE public.cart_items
  ADD COLUMN IF NOT EXISTS store_id text NOT NULL DEFAULT 'ganga_b';

ALTER TABLE public.cart_items DROP CONSTRAINT IF EXISTS cart_items_store_id_check;
ALTER TABLE public.cart_items
  ADD CONSTRAINT cart_items_store_id_check CHECK (store_id IN ('ganga_b', 'vedavati'));

ALTER TABLE public.cart_items DROP CONSTRAINT IF EXISTS cart_items_user_product_unique;
ALTER TABLE public.cart_items DROP CONSTRAINT IF EXISTS cart_items_user_store_product_unique;
ALTER TABLE public.cart_items
  ADD CONSTRAINT cart_items_user_store_product_unique UNIQUE (user_id, store_id, product_id);

CREATE INDEX IF NOT EXISTS idx_cart_items_user_store
  ON public.cart_items (user_id, store_id);

-- STORE_CUSTOMERS (isolated customer accounts & block states per store)
CREATE TABLE IF NOT EXISTS public.store_customers (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  store_id text NOT NULL CHECK (store_id IN ('ganga_b', 'vedavati')),
  is_blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, store_id)
);

INSERT INTO public.store_customers (user_id, store_id, is_blocked, created_at)
SELECT u.id, 'ganga_b', u.is_blocked, u.created_at
FROM public.users u
WHERE NOT EXISTS (SELECT 1 FROM public.admins a WHERE a.auth_user_id = u.id)
ON CONFLICT (user_id, store_id) DO NOTHING;

ALTER TABLE public.store_customers ENABLE ROW LEVEL SECURITY;

-- APP_SETTINGS (composite PK (store_id, key))
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  store_id text NOT NULL DEFAULT 'ganga_b'
);

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS store_id text NOT NULL DEFAULT 'ganga_b';

ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_store_id_check;
ALTER TABLE public.app_settings
  ADD CONSTRAINT app_settings_store_id_check CHECK (store_id IN ('ganga_b', 'vedavati'));

DO $$
DECLARE
  v_pk_name text;
BEGIN
  SELECT tc.constraint_name INTO v_pk_name
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name
   AND tc.table_schema = kcu.table_schema
  WHERE tc.table_schema = 'public'
    AND tc.table_name = 'app_settings'
    AND tc.constraint_type = 'PRIMARY KEY'
  GROUP BY tc.constraint_name
  HAVING COUNT(*) = 1;

  IF v_pk_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.app_settings DROP CONSTRAINT %I', v_pk_name);
    ALTER TABLE public.app_settings ADD PRIMARY KEY (store_id, key);
  ELSIF NOT EXISTS (
    SELECT 1
    FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'app_settings'
      AND constraint_type = 'PRIMARY KEY'
  ) THEN
    ALTER TABLE public.app_settings ADD PRIMARY KEY (store_id, key);
  END IF;
END;
$$;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- Seed defaults for Ganga B and Vedavati without overwriting existing settings
INSERT INTO public.app_settings (store_id, key, value, updated_at)
VALUES
  (
    'ganga_b',
    'store_status',
    '{"is_open": true, "closed_message": "", "pickup_location": "Hostel Room", "reopen_at": null}'::jsonb,
    now()
  ),
  (
    'ganga_b',
    'lifetime_revenue',
    jsonb_build_object(
      'total',
      COALESCE((SELECT SUM(total_amount) FROM public.orders WHERE store_id = 'ganga_b' AND status = 'COMPLETED'), 0)
    ),
    now()
  ),
  (
    'vedavati',
    'store_status',
    '{"is_open": true, "closed_message": "", "pickup_location": "Vedavati Hostel Room", "reopen_at": null}'::jsonb,
    now()
  ),
  (
    'vedavati',
    'lifetime_revenue',
    '{"total": 0}'::jsonb,
    now()
  )
ON CONFLICT (store_id, key) DO NOTHING;

-- ============================================================================
-- 3. ADMIN STORE IDENTITY HELPERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_store_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.store_id
  FROM public.admins a
  WHERE a.auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_store()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.admin_store_id();
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.admin_store_id() IS NOT NULL;
$$;

-- ============================================================================
-- 4. STORE-ISOLATED RLS POLICIES
-- ============================================================================

DROP POLICY IF EXISTS "Anyone authenticated can read active products" ON public.products;
CREATE POLICY "Anyone authenticated can read active products"
  ON public.products FOR SELECT
  TO authenticated
  USING (is_active = true OR store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Admins can insert products" ON public.products;
CREATE POLICY "Admins can insert products"
  ON public.products FOR INSERT
  TO authenticated
  WITH CHECK (store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Admins can update products" ON public.products;
CREATE POLICY "Admins can update products"
  ON public.products FOR UPDATE
  TO authenticated
  USING (store_id = public.admin_store_id())
  WITH CHECK (store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Customers read own orders and admins read all" ON public.orders;
CREATE POLICY "Customers read own orders and admins read all"
  ON public.orders FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Customers read own order items and admins read all" ON public.order_items;
CREATE POLICY "Customers read own order items and admins read all"
  ON public.order_items FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (o.user_id = auth.uid() OR o.store_id = public.admin_store_id())
    )
  );

DROP POLICY IF EXISTS "Customers read own daily tracking and admins read all" ON public.daily_order_tracking;
CREATE POLICY "Customers read own daily tracking and admins read all"
  ON public.daily_order_tracking FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Customers read own store profile and admins read store customers" ON public.store_customers;
CREATE POLICY "Customers read own store profile and admins read store customers"
  ON public.store_customers FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Admins manage app settings" ON public.app_settings;
CREATE POLICY "Admins manage app settings"
  ON public.app_settings FOR ALL
  TO authenticated
  USING (store_id = public.admin_store_id())
  WITH CHECK (store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Anyone can read store_status setting" ON public.app_settings;
CREATE POLICY "Anyone can read store_status setting"
  ON public.app_settings FOR SELECT
  TO anon, authenticated
  USING (key = 'store_status');

-- ============================================================================
-- 5. DROP LEGACY SINGLE-STORE / MANUAL ACCEPT SIGNATURES
-- ============================================================================

DROP FUNCTION IF EXISTS public.ensure_customer_profile();
DROP FUNCTION IF EXISTS public.get_server_status();
DROP FUNCTION IF EXISTS public.get_store_status();
DROP FUNCTION IF EXISTS public.upsert_cart_item(uuid, integer);
DROP FUNCTION IF EXISTS public.place_order(jsonb);
DROP FUNCTION IF EXISTS public.admin_set_store_status(boolean, text);
DROP FUNCTION IF EXISTS public.admin_accept_order(uuid);
DROP FUNCTION IF EXISTS public.admin_reject_order(uuid);

-- ============================================================================
-- 6. CUSTOMER & SHARED RPC FUNCTIONS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.ensure_customer_profile(p_store_id text DEFAULT 'ganga_b')
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_user public.users;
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

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_server_status(p_store_id text DEFAULT 'ganga_b')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_ist_date date := (v_now AT TIME ZONE 'Asia/Kolkata')::date;
  v_is_blocked boolean := false;
  v_active_order_id uuid := NULL;
BEGIN
  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  PERFORM public.expire_overdue_orders();

  IF v_uid IS NOT NULL THEN
    SELECT COALESCE(sc.is_blocked, false)
    INTO v_is_blocked
    FROM public.store_customers sc
    WHERE sc.user_id = v_uid AND sc.store_id = p_store_id;

    SELECT o.id
    INTO v_active_order_id
    FROM public.orders o
    WHERE o.user_id = v_uid
      AND o.store_id = p_store_id
      AND o.status IN ('PENDING', 'ACCEPTED')
    ORDER BY o.created_at DESC
    LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'server_now', v_now,
    'ist_date', v_ist_date,
    'is_blocked', COALESCE(v_is_blocked, false),
    'has_active_order', v_active_order_id IS NOT NULL,
    'active_order_id', v_active_order_id,
    'has_ordered_today', v_active_order_id IS NOT NULL,
    'today_order_id', v_active_order_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_store_status(p_store_id text DEFAULT 'ganga_b')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.app_settings;
  v_is_open boolean;
  v_reopen_at timestamptz;
  v_default_loc text;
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
      'updated_at', now()
    );
  END IF;

  v_is_open := COALESCE((v_row.value->>'is_open')::boolean, true);
  BEGIN
    v_reopen_at := NULLIF(v_row.value->>'reopen_at', '')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    v_reopen_at := NULL;
  END;

  IF NOT v_is_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= now() THEN
    RETURN jsonb_build_object(
      'is_open', true,
      'closed_message', '',
      'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
      'reopen_at', null,
      'updated_at', now()
    );
  END IF;

  RETURN jsonb_build_object(
    'is_open', v_is_open,
    'closed_message', COALESCE(v_row.value->>'closed_message', ''),
    'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
    'reopen_at', v_reopen_at,
    'updated_at', v_row.updated_at
  );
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

-- ============================================================================
-- 7. FIFO ORDER QUEUE, AUTO-ACCEPT PLACEMENT & 5-MIN EXTENSION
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

CREATE OR REPLACE FUNCTION public.extend_order_deadline(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders;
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

  IF v_order.status <> 'ACCEPTED' OR v_order.collection_deadline IS NULL THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only active confirmed orders can be extended.';
  END IF;

  IF v_order.deadline_extended THEN
    RAISE EXCEPTION 'ALREADY_EXTENDED: You can only add 5 minutes once per order.';
  END IF;

  UPDATE public.orders
  SET
    collection_deadline = collection_deadline + interval '5 minutes',
    deadline_extended = true
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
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

-- ============================================================================
-- 8. STORE-ISOLATED ADMIN RPCs
-- ============================================================================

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

  PERFORM public.process_order_queue(v_admin_store);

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

CREATE OR REPLACE FUNCTION public.admin_toggle_block_user(p_user_id uuid, p_is_blocked boolean)
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_user public.users;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  INSERT INTO public.store_customers (user_id, store_id, is_blocked)
  VALUES (p_user_id, v_admin_store, p_is_blocked)
  ON CONFLICT (user_id, store_id)
  DO UPDATE SET is_blocked = p_is_blocked;

  IF v_admin_store = 'ganga_b' THEN
    UPDATE public.users SET is_blocked = p_is_blocked WHERE id = p_user_id;
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_customers()
RETURNS TABLE (
  id uuid,
  created_at timestamptz,
  is_blocked boolean,
  total_orders bigint,
  completed_orders bigint,
  cancelled_orders bigint,
  expired_orders bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  RETURN QUERY
  SELECT
    sc.user_id AS id,
    sc.created_at,
    sc.is_blocked,
    COUNT(o.id) AS total_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'COMPLETED') AS completed_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'CANCELLED') AS cancelled_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'EXPIRED') AS expired_orders
  FROM public.store_customers sc
  LEFT JOIN public.orders o
    ON o.user_id = sc.user_id AND o.store_id = v_admin_store
  WHERE sc.store_id = v_admin_store
  GROUP BY sc.user_id, sc.created_at, sc.is_blocked
  ORDER BY sc.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_revenue_reset_at()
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
  WHERE store_id = v_admin_store AND key = 'revenue_reset_at';

  IF v_val IS NULL OR v_val = '' THEN
    RETURN NULL;
  END IF;

  RETURN v_val::timestamptz;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reset_revenue()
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
  VALUES (v_admin_store, 'revenue_reset_at', jsonb_build_object('reset_at', v_now), v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = jsonb_build_object('reset_at', v_now), updated_at = v_now;

  RETURN v_now;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_total_revenue()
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
  WHERE store_id = v_admin_store AND key = 'lifetime_revenue';

  SELECT COALESCE(SUM(total_amount), 0)
  INTO v_orders_sum
  FROM public.orders
  WHERE store_id = v_admin_store AND status = 'COMPLETED';

  RETURN GREATEST(COALESCE(v_stored, 0), v_orders_sum);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_store_status(
  p_is_open boolean,
  p_closed_message text DEFAULT '',
  p_pickup_location text DEFAULT NULL,
  p_reopen_at timestamptz DEFAULT NULL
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
  v_payload jsonb;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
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

  IF p_is_open THEN
    v_msg := '';
  END IF;

  v_payload := jsonb_build_object(
    'is_open', p_is_open,
    'closed_message', v_msg,
    'pickup_location', v_loc,
    'reopen_at', CASE WHEN p_is_open THEN NULL ELSE p_reopen_at END
  );

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'store_status', v_payload, v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = v_payload, updated_at = v_now;

  RETURN v_payload || jsonb_build_object('updated_at', v_now);
END;
$$;

-- ============================================================================
-- 9. REALTIME, GRANTS & VEDAVATI ADMIN LINKING
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.products; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.orders; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.users; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.daily_order_tracking; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.cart_items; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.app_settings; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.store_customers; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.process_order_queue(text) FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.store_customers TO authenticated;
GRANT SELECT ON public.app_settings TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.app_settings TO authenticated;

GRANT EXECUTE ON FUNCTION public.get_admin_store() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_customer_profile(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_server_status(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_store_status(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_cart_item(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_queue_info(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.extend_order_deadline(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_cancel_order(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_overdue_orders() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_confirm_collection(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_order(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_orders(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_stock(uuid, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_toggle_block_user(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_customers() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_revenue_reset_at() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_revenue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_total_revenue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_store_status(boolean, text, text, timestamptz) TO authenticated;

-- Link adminvedavati@nightbite.in (created in Auth -> Users) to Vedavati store
INSERT INTO public.admins (auth_user_id, store_id)
SELECT id, 'vedavati'
FROM auth.users
WHERE lower(email) = 'adminvedavati@nightbite.in'
ON CONFLICT (auth_user_id) DO UPDATE SET store_id = 'vedavati';

NOTIFY pgrst, 'reload schema';
