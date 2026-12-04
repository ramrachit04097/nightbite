-- ============================================================================
-- 022_guest_user_labels.sql
-- Assign clean sequential guest names ("User 1", "User 2", ...) per store
-- ============================================================================

DROP FUNCTION IF EXISTS public.admin_get_customers();

CREATE OR REPLACE FUNCTION public.admin_get_customers()
RETURNS TABLE (
  id uuid,
  created_at timestamptz,
  is_blocked boolean,
  total_orders bigint,
  completed_orders bigint,
  cancelled_orders bigint,
  expired_orders bigint,
  guest_number integer,
  guest_name text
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
  WITH numbered_customers AS (
    SELECT
      sc.user_id,
      sc.created_at,
      sc.is_blocked,
      ROW_NUMBER() OVER (ORDER BY sc.created_at ASC, sc.user_id ASC)::integer AS guest_num
    FROM public.store_customers sc
    WHERE sc.store_id = v_admin_store
  )
  SELECT
    nc.user_id AS id,
    nc.created_at,
    nc.is_blocked,
    COUNT(o.id) AS total_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'COMPLETED') AS completed_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'CANCELLED') AS cancelled_orders,
    COUNT(o.id) FILTER (WHERE o.status = 'EXPIRED') AS expired_orders,
    nc.guest_num AS guest_number,
    ('User ' || nc.guest_num::text) AS guest_name
  FROM numbered_customers nc
  LEFT JOIN public.orders o
    ON o.user_id = nc.user_id AND o.store_id = v_admin_store
  GROUP BY nc.user_id, nc.created_at, nc.is_blocked, nc.guest_num
  ORDER BY nc.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_get_customers() TO authenticated;

NOTIFY pgrst, 'reload schema';
