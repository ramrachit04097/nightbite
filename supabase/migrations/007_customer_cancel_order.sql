-- NightBite Incremental Migration 007:
-- Allow customers to cancel their ACCEPTED order and release reserved_stock atomically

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

  -- Expire overdue orders first so expired orders cannot be cancelled
  PERFORM public.expire_overdue_orders();

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.user_id <> v_uid THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order not found.';
  END IF;

  IF v_order.status <> 'ACCEPTED' THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only accepted orders can be cancelled.';
  END IF;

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

  UPDATE public.orders
  SET
    status = 'CANCELLED',
    cancelled_at = v_now
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

GRANT EXECUTE ON FUNCTION public.customer_cancel_order(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
