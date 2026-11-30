-- NightBite Incremental Migration 008:
-- Persistent lifetime Total Revenue counter (never resets, unaffected by Revenue reset or order deletion)

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed lifetime_revenue once from existing completed orders if not already set
INSERT INTO public.app_settings (key, value, updated_at)
SELECT
  'lifetime_revenue',
  jsonb_build_object(
    'total',
    COALESCE((SELECT SUM(total_amount) FROM public.orders WHERE status = 'COMPLETED'), 0)
  ),
  now()
ON CONFLICT (key) DO NOTHING;

-- Update admin_confirm_collection to atomically increment lifetime_revenue on completion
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
  v_lifetime_total numeric;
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

  -- Atomically increment lifetime_revenue so Total Revenue never resets
  SELECT (value->>'total')::numeric INTO v_lifetime_total
  FROM public.app_settings
  WHERE key = 'lifetime_revenue'
  FOR UPDATE;

  IF NOT FOUND OR v_lifetime_total IS NULL THEN
    SELECT COALESCE(SUM(total_amount), 0) INTO v_lifetime_total
    FROM public.orders
    WHERE status = 'COMPLETED';
  ELSE
    v_lifetime_total := v_lifetime_total + v_order.total_amount;
  END IF;

  INSERT INTO public.app_settings (key, value, updated_at)
  VALUES ('lifetime_revenue', jsonb_build_object('total', v_lifetime_total), v_now)
  ON CONFLICT (key)
  DO UPDATE SET value = jsonb_build_object('total', v_lifetime_total), updated_at = v_now;

  RETURN v_order;
END;
$$;

-- Fetch lifetime Total Revenue (never resets; preserves revenue even if completed orders are deleted)
CREATE OR REPLACE FUNCTION public.admin_get_total_revenue()
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stored numeric;
  v_orders_sum numeric;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  SELECT (value->>'total')::numeric
  INTO v_stored
  FROM public.app_settings
  WHERE key = 'lifetime_revenue';

  SELECT COALESCE(SUM(total_amount), 0)
  INTO v_orders_sum
  FROM public.orders
  WHERE status = 'COMPLETED';

  RETURN GREATEST(COALESCE(v_stored, 0), v_orders_sum);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_confirm_collection(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_total_revenue() TO authenticated;

NOTIFY pgrst, 'reload schema';
