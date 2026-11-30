-- NightBite Incremental Migration 006:
-- Allow customers to extend an ACCEPTED order's collection_deadline by 5 minutes once

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS deadline_extended boolean NOT NULL DEFAULT false;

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

  -- Ensure already-expired orders cannot be extended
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

GRANT EXECUTE ON FUNCTION public.extend_order_deadline(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
