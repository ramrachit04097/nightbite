-- NightBite Incremental Migration 002:
-- 1. Persistent app_settings table + Total Revenue reset RPCs
-- 2. Admin order & order-history deletion RPC (safely releases reserved stock & tracking rows)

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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_revenue_reset_at() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_revenue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_orders(uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
