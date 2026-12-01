-- ============================================================================
-- 019_bulk_price_adjustment.sql
-- Admin Bulk Price Adjustment RPC + Store-Isolated Price Adjustment History
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.price_adjustment_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id text NOT NULL CHECK (store_id IN ('ganga_b', 'vedavati')),
  admin_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  adjustment_batch_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  product_name_snapshot text NOT NULL,
  previous_price numeric(10, 2) NOT NULL CHECK (previous_price >= 0),
  new_price numeric(10, 2) NOT NULL CHECK (new_price >= 0),
  adjustment_amount numeric(10, 2) NOT NULL CHECK (adjustment_amount <> 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.price_adjustment_logs
  DROP CONSTRAINT IF EXISTS price_adjustment_logs_adjustment_amount_check;
ALTER TABLE public.price_adjustment_logs
  ADD CONSTRAINT price_adjustment_logs_adjustment_amount_check CHECK (adjustment_amount <> 0);

CREATE INDEX IF NOT EXISTS idx_price_adjustment_logs_store_created
  ON public.price_adjustment_logs (store_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_price_adjustment_logs_batch
  ON public.price_adjustment_logs (adjustment_batch_id);

ALTER TABLE public.price_adjustment_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read store price adjustment logs" ON public.price_adjustment_logs;
CREATE POLICY "Admins read store price adjustment logs"
  ON public.price_adjustment_logs FOR SELECT
  TO authenticated
  USING (store_id = public.admin_store_id());

CREATE OR REPLACE FUNCTION public.admin_bulk_adjust_product_prices(
  p_product_ids uuid[],
  p_amount numeric,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_admin_uid uuid := auth.uid();
  v_unique_ids uuid[];
  v_amount numeric(10, 2);
  v_batch_id uuid := COALESCE(p_idempotency_key, gen_random_uuid());
  v_now timestamptz := now();
  v_found_count integer;
  v_items jsonb := '[]'::jsonb;
  v_existing_items jsonb;
  v_existing_created_at timestamptz;
  v_existing_amount numeric(10, 2);
  v_prod record;
  v_prev_price numeric(10, 2);
  v_new_price numeric(10, 2);
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  IF p_amount IS NULL OR abs(p_amount) > 10000 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Adjustment amount must be a non-zero number within ±10000.';
  END IF;

  v_amount := round(p_amount::numeric, 2);
  IF v_amount = 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT: Adjustment amount cannot be zero.';
  END IF;

  SELECT array_agg(DISTINCT id)
  INTO v_unique_ids
  FROM unnest(COALESCE(p_product_ids, ARRAY[]::uuid[])) AS id
  WHERE id IS NOT NULL;

  IF COALESCE(array_length(v_unique_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'NO_PRODUCTS: Select at least one product to adjust prices.';
  END IF;

  -- Idempotency check to prevent duplicate adjustments on retries / double-clicks
  IF p_idempotency_key IS NOT NULL THEN
    SELECT
      jsonb_agg(
        jsonb_build_object(
          'product_id', l.product_id,
          'product_name', l.product_name_snapshot,
          'previous_price', l.previous_price,
          'new_price', l.new_price,
          'adjustment_amount', l.adjustment_amount
        )
        ORDER BY l.product_name_snapshot ASC
      ),
      MIN(l.created_at),
      MIN(l.adjustment_amount)
    INTO v_existing_items, v_existing_created_at, v_existing_amount
    FROM public.price_adjustment_logs l
    WHERE l.adjustment_batch_id = p_idempotency_key
      AND l.store_id = v_admin_store;

    IF v_existing_items IS NOT NULL AND jsonb_array_length(v_existing_items) > 0 THEN
      RETURN jsonb_build_object(
        'updated_count', jsonb_array_length(v_existing_items),
        'adjustment_batch_id', p_idempotency_key,
        'adjustment_amount', v_existing_amount,
        'created_at', v_existing_created_at,
        'items', v_existing_items
      );
    END IF;
  END IF;

  -- Lock all target products belonging to this admin's store
  SELECT count(*)
  INTO v_found_count
  FROM public.products
  WHERE id = ANY(v_unique_ids)
    AND store_id = v_admin_store;

  IF v_found_count <> array_length(v_unique_ids, 1) THEN
    RAISE EXCEPTION 'INVALID_SELECTION: One or more selected products do not belong to your store.';
  END IF;

  FOR v_prod IN
    SELECT id, name, selling_price
    FROM public.products
    WHERE id = ANY(v_unique_ids)
      AND store_id = v_admin_store
    ORDER BY name ASC
    FOR UPDATE
  LOOP
    v_prev_price := round(v_prod.selling_price::numeric, 2);
    v_new_price := round((v_prev_price + v_amount)::numeric, 2);

    IF v_new_price < 0 THEN
      RAISE EXCEPTION 'INVALID_PRICE: Decreasing "%" by % would result in a negative price.', v_prod.name, abs(v_amount);
    END IF;

    UPDATE public.products
    SET selling_price = v_new_price,
        updated_at = v_now
    WHERE id = v_prod.id
      AND store_id = v_admin_store;

    INSERT INTO public.price_adjustment_logs (
      store_id,
      admin_user_id,
      adjustment_batch_id,
      product_id,
      product_name_snapshot,
      previous_price,
      new_price,
      adjustment_amount,
      created_at
    ) VALUES (
      v_admin_store,
      v_admin_uid,
      v_batch_id,
      v_prod.id,
      v_prod.name,
      v_prev_price,
      v_new_price,
      v_amount,
      v_now
    );

    v_items := v_items || jsonb_build_object(
      'product_id', v_prod.id,
      'product_name', v_prod.name,
      'previous_price', v_prev_price,
      'new_price', v_new_price,
      'adjustment_amount', v_amount
    );
  END LOOP;

  RETURN jsonb_build_object(
    'updated_count', jsonb_array_length(v_items),
    'adjustment_batch_id', v_batch_id,
    'adjustment_amount', v_amount,
    'created_at', v_now,
    'items', v_items
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_bulk_adjust_product_prices(uuid[], numeric, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
