-- NightBite Complete Supabase PostgreSQL Schema, RLS, RPCs, Storage & Cron
-- Timezone rule: Asia/Kolkata (IST) for daily order limits

-- Extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Sequence for human-readable order numbers (e.g. NB1001, NB1024)
CREATE SEQUENCE IF NOT EXISTS public.order_number_seq START WITH 1001 INCREMENT BY 1;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  is_blocked boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) > 0),
  description text NOT NULL DEFAULT '',
  pack_size text NOT NULL CHECK (char_length(trim(pack_size)) > 0),
  image_url text,
  original_price numeric(10, 2) NOT NULL CHECK (original_price >= 0),
  selling_price numeric(10, 2) NOT NULL CHECK (selling_price >= 0),
  total_stock integer NOT NULL DEFAULT 0 CHECK (total_stock >= 0),
  reserved_stock integer NOT NULL DEFAULT 0 CHECK (reserved_stock >= 0 AND reserved_stock <= total_stock),
  category_id text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE DEFAULT ('NB' || nextval('public.order_number_seq')::text),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  total_amount numeric(10, 2) NOT NULL CHECK (total_amount > 0),
  status text NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'COMPLETED', 'CANCELLED', 'EXPIRED')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  collection_deadline timestamptz,
  collected_at timestamptz,
  cancelled_at timestamptz,
  expired_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  product_name_snapshot text NOT NULL,
  product_image_snapshot text,
  pack_size_snapshot text NOT NULL,
  unit_price_snapshot numeric(10, 2) NOT NULL CHECK (unit_price_snapshot >= 0),
  quantity integer NOT NULL CHECK (quantity >= 1 AND quantity <= 5),
  subtotal numeric(10, 2) NOT NULL CHECK (subtotal >= 0)
);

CREATE TABLE IF NOT EXISTS public.daily_order_tracking (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  order_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_order_tracking_user_date_unique UNIQUE (user_id, order_date)
);

CREATE TABLE IF NOT EXISTS public.cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity >= 1 AND quantity <= 5),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cart_items_user_product_unique UNIQUE (user_id, product_id)
);

-- ============================================================================
-- 2. INDEXES
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_products_active ON public.products (is_active, name);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON public.orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_deadline ON public.orders (status, collection_deadline);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_daily_order_tracking_user_date ON public.daily_order_tracking (user_id, order_date);
CREATE INDEX IF NOT EXISTS idx_cart_items_user_id ON public.cart_items (user_id);

-- ============================================================================
-- 3. HELPER FUNCTIONS & TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admins a
    WHERE a.auth_user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.current_ist_date()
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS)
-- ============================================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_order_tracking ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;

-- USERS policies
DROP POLICY IF EXISTS "Users can view own profile" ON public.users;
CREATE POLICY "Users can view own profile"
  ON public.users FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.is_admin());

-- ADMINS policies
DROP POLICY IF EXISTS "Admins can view own admin record" ON public.admins;
CREATE POLICY "Admins can view own admin record"
  ON public.admins FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid());

-- PRODUCTS policies
DROP POLICY IF EXISTS "Anyone authenticated can read active products" ON public.products;
CREATE POLICY "Anyone authenticated can read active products"
  ON public.products FOR SELECT
  TO authenticated
  USING (is_active = true OR public.is_admin());

DROP POLICY IF EXISTS "Anon can read active products" ON public.products;
CREATE POLICY "Anon can read active products"
  ON public.products FOR SELECT
  TO anon
  USING (is_active = true);

DROP POLICY IF EXISTS "Admins can insert products" ON public.products;
CREATE POLICY "Admins can insert products"
  ON public.products FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update products" ON public.products;
CREATE POLICY "Admins can update products"
  ON public.products FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ORDERS policies (Customers can ONLY SELECT their own orders; all mutations via RPC)
DROP POLICY IF EXISTS "Customers read own orders and admins read all" ON public.orders;
CREATE POLICY "Customers read own orders and admins read all"
  ON public.orders FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- ORDER_ITEMS policies (Customers can ONLY SELECT items for their own orders)
DROP POLICY IF EXISTS "Customers read own order items and admins read all" ON public.order_items;
CREATE POLICY "Customers read own order items and admins read all"
  ON public.order_items FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id AND o.user_id = auth.uid()
    )
  );

-- DAILY_ORDER_TRACKING policies (Customers can ONLY SELECT their own records)
DROP POLICY IF EXISTS "Customers read own daily tracking and admins read all" ON public.daily_order_tracking;
CREATE POLICY "Customers read own daily tracking and admins read all"
  ON public.daily_order_tracking FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- CART_ITEMS policies (Customers manage only their own cart rows in Supabase)
DROP POLICY IF EXISTS "Customers manage own cart items" ON public.cart_items;
CREATE POLICY "Customers manage own cart items"
  ON public.cart_items FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ============================================================================
-- 5. SECURE SERVER-SIDE RPC FUNCTIONS
-- ============================================================================

-- Ensure customer profile exists without duplicating on session restore
CREATE OR REPLACE FUNCTION public.ensure_customer_profile()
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

  INSERT INTO public.users (id)
  VALUES (v_uid)
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  RETURN v_user;
END;
$$;

-- Persist customer cart item quantity directly in Supabase PostgreSQL
CREATE OR REPLACE FUNCTION public.upsert_cart_item(p_product_id uuid, p_quantity integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_product public.products;
  v_available integer;
  v_clamped integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  INSERT INTO public.users (id)
  VALUES (v_uid)
  ON CONFLICT (id) DO NOTHING;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    DELETE FROM public.cart_items
    WHERE user_id = v_uid AND product_id = p_product_id;
    RETURN;
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id;

  IF NOT FOUND OR NOT v_product.is_active THEN
    DELETE FROM public.cart_items
    WHERE user_id = v_uid AND product_id = p_product_id;
    RAISE EXCEPTION 'PRODUCT_UNAVAILABLE';
  END IF;

  v_available := GREATEST(0, v_product.total_stock - v_product.reserved_stock);
  IF v_available <= 0 THEN
    DELETE FROM public.cart_items
    WHERE user_id = v_uid AND product_id = p_product_id;
    RAISE EXCEPTION 'OUT_OF_STOCK';
  END IF;

  v_clamped := LEAST(5, LEAST(v_available, p_quantity));

  INSERT INTO public.cart_items (user_id, product_id, quantity, updated_at)
  VALUES (v_uid, p_product_id, v_clamped, now())
  ON CONFLICT (user_id, product_id)
  DO UPDATE SET quantity = v_clamped, updated_at = now();
END;
$$;

-- Return authoritative server timestamp, IST calendar date, blocked flag, and today's order eligibility
CREATE OR REPLACE FUNCTION public.get_server_status()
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
  v_today_order_id uuid := NULL;
BEGIN
  IF v_uid IS NOT NULL THEN
    SELECT COALESCE(u.is_blocked, false)
    INTO v_is_blocked
    FROM public.users u
    WHERE u.id = v_uid;

    SELECT d.order_id
    INTO v_today_order_id
    FROM public.daily_order_tracking d
    WHERE d.user_id = v_uid AND d.order_date = v_ist_date
    LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'server_now', v_now,
    'ist_date', v_ist_date,
    'is_blocked', COALESCE(v_is_blocked, false),
    'has_ordered_today', v_today_order_id IS NOT NULL,
    'today_order_id', v_today_order_id
  );
END;
$$;

-- Place customer order atomically (does NOT reserve stock yet; enforces 1 order/day IST)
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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Please continue as guest before ordering.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CART: Your cart is empty.';
  END IF;

  -- Ensure profile exists and lock user row to enforce block status & serialize concurrent user tabs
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

  -- Check daily order limit in Asia/Kolkata timezone
  IF EXISTS (
    SELECT 1 FROM public.daily_order_tracking d
    WHERE d.user_id = v_uid AND d.order_date = v_ist_date
  ) THEN
    RAISE EXCEPTION 'DAILY_LIMIT_REACHED: You''ve already placed your order for tonight! You can order again tomorrow.';
  END IF;

  -- Aggregate quantities by product_id (prevents duplicate line exploits exceeding max 5 per product)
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

  -- Validate quantities and stock in deterministic product ID order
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

  -- Create order with PENDING status (no stock reserved at this stage)
  INSERT INTO public.orders (user_id, total_amount, status)
  VALUES (v_uid, v_total, 'PENDING')
  RETURNING * INTO v_order;

  -- Create immutable order item snapshots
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

  -- Record daily order usage (unique constraint guarantees strict 1/day IST)
  INSERT INTO public.daily_order_tracking (user_id, order_id, order_date)
  VALUES (v_uid, v_order.id, v_ist_date);

  -- Clear persisted cart items for this customer atomically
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

-- Admin accepts pending order -> atomically checks & reserves stock + starts 15-min deadline
CREATE OR REPLACE FUNCTION public.admin_accept_order(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_item record;
  v_product public.products;
  v_available integer;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status <> 'PENDING' THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only PENDING orders can be accepted (current: %).', v_order.status;
  END IF;

  -- Lock all products in order deterministically to prevent concurrent overselling
  FOR v_item IN
    SELECT oi.product_id, oi.quantity, oi.product_name_snapshot
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id
    ORDER BY oi.product_id
  LOOP
    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    v_available := v_product.total_stock - v_product.reserved_stock;
    IF v_available < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: % has only % available (requested %). Reject the order or restock first.',
        v_product.name, GREATEST(0, v_available), v_item.quantity;
    END IF;
  END LOOP;

  -- Reserve stock for all items
  UPDATE public.products p
  SET reserved_stock = p.reserved_stock + oi.quantity
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id AND p.id = oi.product_id;

  -- Update order to ACCEPTED with exact 15-minute server collection deadline
  UPDATE public.orders
  SET
    status = 'ACCEPTED',
    accepted_at = v_now,
    collection_deadline = v_now + interval '15 minutes'
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

-- Admin rejects pending order -> no stock change, daily limit still counts
CREATE OR REPLACE FUNCTION public.admin_reject_order(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status <> 'PENDING' THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only PENDING orders can be rejected.';
  END IF;

  UPDATE public.orders
  SET status = 'REJECTED'
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

-- Expire all overdue ACCEPTED orders -> releases reserved_stock atomically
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
BEGIN
  FOR v_order IN
    SELECT id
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

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- Admin confirms collection -> permanently deducts total_stock & reserved_stock
CREATE OR REPLACE FUNCTION public.admin_confirm_collection(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_item record;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  -- Expire any overdue orders first so expired orders cannot be falsely collected
  PERFORM public.expire_overdue_orders();

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status = 'EXPIRED' THEN
    RAISE EXCEPTION 'ORDER_EXPIRED: Collection window of 15 minutes has expired.';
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
    PERFORM 1 FROM public.products WHERE id = v_item.product_id FOR UPDATE;
    UPDATE public.products
    SET
      total_stock = GREATEST(0, total_stock - v_item.quantity),
      reserved_stock = GREATEST(0, reserved_stock - v_item.quantity)
    WHERE id = v_item.product_id;
  END LOOP;

  UPDATE public.orders
  SET
    status = 'COMPLETED',
    collected_at = v_now
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

-- Admin cancels order -> releases reserved_stock if ACCEPTED; never deletes daily_order_tracking
CREATE OR REPLACE FUNCTION public.admin_cancel_order(p_order_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_item record;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status NOT IN ('PENDING', 'ACCEPTED') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only PENDING or ACCEPTED orders can be cancelled.';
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

  RETURN v_order;
END;
$$;

-- Admin inventory adjustment -> preserves reserved_stock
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
  v_product public.products;
  v_target integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id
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
  WHERE id = p_product_id
  RETURNING * INTO v_product;

  RETURN v_product;
END;
$$;

-- Admin customer management: block/unblock
CREATE OR REPLACE FUNCTION public.admin_toggle_block_user(p_user_id uuid, p_is_blocked boolean)
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  UPDATE public.users
  SET is_blocked = p_is_blocked
  WHERE id = p_user_id
  RETURNING * INTO v_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  RETURN v_user;
END;
$$;

-- Admin customer summary list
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
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  RETURN QUERY
  SELECT
    u.id,
    u.created_at,
    u.is_blocked,
    COUNT(o.id) AS total_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'COMPLETED') AS completed_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'CANCELLED') AS cancelled_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'EXPIRED') AS expired_orders
  FROM public.users u
  LEFT JOIN public.orders o ON o.user_id = u.id
  GROUP BY u.id, u.created_at, u.is_blocked
  ORDER BY u.created_at DESC;
END;
$$;

-- ============================================================================
-- 6. REALTIME PUBLICATION
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.products;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.users;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.daily_order_tracking;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.cart_items;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END;
$$;

-- ============================================================================
-- 7. STORAGE BUCKET & POLICIES FOR PRODUCT IMAGES
-- ============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read access for product images" ON storage.objects;
CREATE POLICY "Public read access for product images"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Admins can upload product images" ON storage.objects;
CREATE POLICY "Admins can upload product images"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'product-images' AND public.is_admin());

DROP POLICY IF EXISTS "Admins can update product images" ON storage.objects;
CREATE POLICY "Admins can update product images"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'product-images' AND public.is_admin());

DROP POLICY IF EXISTS "Admins can delete product images" ON storage.objects;
CREATE POLICY "Admins can delete product images"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'product-images' AND public.is_admin());

-- ============================================================================
-- 8. PG_CRON AUTOMATIC EXPIRATION (Every 1 minute)
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.unschedule('nightbite_expire_orders')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'nightbite_expire_orders');
    PERFORM cron.schedule(
      'nightbite_expire_orders',
      '* * * * *',
      'SELECT public.expire_overdue_orders();'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  -- If pg_cron requires dashboard activation on free tier, use supabase/functions/expire-orders
  RAISE NOTICE 'pg_cron skipped: %', SQLERRM;
END;
$$;

-- ============================================================================
-- 9. ADMIN REVENUE RESET & ORDER DELETION
-- ============================================================================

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

CREATE OR REPLACE FUNCTION public.admin_get_revenue_reset_at()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_val text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT value->>'reset_at'
  INTO v_val
  FROM public.app_settings
  WHERE key = 'revenue_reset_at';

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
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  INSERT INTO public.app_settings (key, value, updated_at)
  VALUES ('revenue_reset_at', jsonb_build_object('reset_at', v_now), v_now)
  ON CONFLICT (key)
  DO UPDATE SET value = jsonb_build_object('reset_at', v_now), updated_at = v_now;

  RETURN v_now;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_orders(p_order_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_item record;
  v_deleted integer := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_order IN
    SELECT *
    FROM public.orders
    WHERE id = ANY(p_order_ids)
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
        PERFORM 1 FROM public.products WHERE id = v_item.product_id FOR UPDATE;
        UPDATE public.products
        SET reserved_stock = GREATEST(0, reserved_stock - v_item.quantity)
        WHERE id = v_item.product_id;
      END LOOP;
    END IF;

    DELETE FROM public.daily_order_tracking WHERE order_id = v_order.id;
    DELETE FROM public.orders WHERE id = v_order.id;

    v_deleted := v_deleted + 1;
  END LOOP;

  RETURN v_deleted;
END;
$$;

DROP POLICY IF EXISTS "Anyone can read store_status setting" ON public.app_settings;
CREATE POLICY "Anyone can read store_status setting"
  ON public.app_settings FOR SELECT
  TO anon, authenticated
  USING (key = 'store_status');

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

