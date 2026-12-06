-- ============================================================================
-- 023_vacation_mode_and_suggestions.sql
-- Store-scoped Vacation Mode (Priority #1 override) & Customer Product Suggestions
-- ============================================================================

-- 1. Store Vacation Settings Table
CREATE TABLE IF NOT EXISTS public.store_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id text NOT NULL UNIQUE CHECK (public.is_valid_store(store_id)),
  vacation_mode_enabled boolean NOT NULL DEFAULT false,
  vacation_message text NOT NULL DEFAULT '',
  expected_return_date timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.store_settings (store_id, vacation_mode_enabled, vacation_message, expected_return_date)
VALUES
  ('ganga_b', false, '', NULL),
  ('vedavati', false, '', NULL)
ON CONFLICT (store_id) DO NOTHING;

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read store settings" ON public.store_settings;
CREATE POLICY "Public can read store settings"
  ON public.store_settings
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "Admins can update own store settings" ON public.store_settings;
CREATE POLICY "Admins can update own store settings"
  ON public.store_settings
  FOR UPDATE
  TO authenticated
  USING (store_id = public.admin_store_id())
  WITH CHECK (store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Admins can insert own store settings" ON public.store_settings;
CREATE POLICY "Admins can insert own store settings"
  ON public.store_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (store_id = public.admin_store_id());

-- 2. Customer Product Suggestions Table
CREATE TABLE IF NOT EXISTS public.product_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id text NOT NULL CHECK (public.is_valid_store(store_id)),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_name text NOT NULL CHECK (char_length(trim(product_name)) BETWEEN 1 AND 100),
  normalized_name text NOT NULL,
  category text NULL CHECK (
    category IS NULL OR category IN (
      'Chips',
      'Biscuits',
      'Chocolates',
      'Cold Drinks',
      'Instant Noodles',
      'Other'
    )
  ),
  additional_details text NULL CHECK (
    additional_details IS NULL OR char_length(additional_details) <= 300
  ),
  status text NOT NULL DEFAULT 'NEW' CHECK (
    status IN ('NEW', 'REVIEWED', 'APPROVED', 'REJECTED', 'ADDED_TO_INVENTORY')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_product_suggestions_store_created
  ON public.product_suggestions (store_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_product_suggestions_store_status
  ON public.product_suggestions (store_id, status);

CREATE INDEX IF NOT EXISTS idx_product_suggestions_store_norm
  ON public.product_suggestions (store_id, normalized_name);

CREATE INDEX IF NOT EXISTS idx_product_suggestions_user_store_created
  ON public.product_suggestions (user_id, store_id, created_at DESC);

ALTER TABLE public.product_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers can view own suggestions" ON public.product_suggestions;
CREATE POLICY "Customers can view own suggestions"
  ON public.product_suggestions
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Admins can view store suggestions" ON public.product_suggestions;
CREATE POLICY "Admins can view store suggestions"
  ON public.product_suggestions
  FOR SELECT
  TO authenticated
  USING (store_id = public.admin_store_id());

DROP POLICY IF EXISTS "Admins can update store suggestions" ON public.product_suggestions;
CREATE POLICY "Admins can update store suggestions"
  ON public.product_suggestions
  FOR UPDATE
  TO authenticated
  USING (store_id = public.admin_store_id())
  WITH CHECK (store_id = public.admin_store_id());

-- 3. Helper: Clean text safely (strip ASCII control chars except basic whitespace)
CREATE OR REPLACE FUNCTION public.clean_input_text(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT trim(
    regexp_replace(
      COALESCE(p_text, ''),
      E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]',
      '',
      'g'
    )
  );
$$;

-- 4. Update get_store_status to enforce Priority #1 Vacation Mode + merge vacation fields
CREATE OR REPLACE FUNCTION public.get_store_status(p_store_id text DEFAULT 'ganga_b')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.app_settings;
  v_vac public.store_settings;
  v_has_vac boolean := false;
  v_vac_enabled boolean := false;
  v_vac_message text := '';
  v_vac_return timestamptz := NULL;
  v_is_open boolean := true;
  v_closed_msg text := '';
  v_reopen_at timestamptz := NULL;
  v_close_at timestamptz := NULL;
  v_default_loc text;
  v_loc text;
  v_alert_message text := '';
  v_alert_messages jsonb := NULL;
  v_payload jsonb;
  v_now timestamptz := now();
BEGIN
  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  v_default_loc := CASE
    WHEN p_store_id = 'vedavati' THEN 'Vedavati Hostel Room'
    ELSE 'Hostel Room'
  END;

  SELECT * INTO v_vac
  FROM public.store_settings
  WHERE store_id = p_store_id;

  IF FOUND THEN
    v_has_vac := true;
    v_vac_enabled := COALESCE(v_vac.vacation_mode_enabled, false);
    v_vac_message := COALESCE(v_vac.vacation_message, '');
    v_vac_return := v_vac.expected_return_date;
  END IF;

  SELECT * INTO v_row
  FROM public.app_settings
  WHERE store_id = p_store_id AND key = 'store_status';

  IF NOT FOUND THEN
    v_loc := v_default_loc;
    RETURN jsonb_build_object(
      'is_open', v_is_open,
      'closed_message', '',
      'pickup_location', v_loc,
      'reopen_at', null,
      'close_at', null,
      'alert_message', '',
      'vacation_mode_enabled', v_vac_enabled,
      'vacation_message', v_vac_message,
      'expected_return_date', v_vac_return,
      'updated_at', COALESCE(v_vac.updated_at, v_now)
    );
  END IF;

  IF NOT v_has_vac THEN
    v_vac_enabled := COALESCE((v_row.value->>'vacation_mode_enabled')::boolean, false);
    v_vac_message := COALESCE(v_row.value->>'vacation_message', '');
    BEGIN
      v_vac_return := NULLIF(v_row.value->>'expected_return_date', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_vac_return := NULL;
    END;
  END IF;

  v_is_open := COALESCE((v_row.value->>'is_open')::boolean, true);
  v_closed_msg := COALESCE(v_row.value->>'closed_message', '');
  v_loc := COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc);
  v_alert_message := COALESCE(v_row.value->>'alert_message', '');
  v_alert_messages := CASE
    WHEN jsonb_typeof(v_row.value->'alert_messages') = 'array' THEN v_row.value->'alert_messages'
    ELSE NULL
  END;

  BEGIN
    v_reopen_at := NULLIF(v_row.value->>'reopen_at', '')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    v_reopen_at := NULL;
  END;

  BEGIN
    v_close_at := NULLIF(v_row.value->>'close_at', '')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    v_close_at := NULL;
  END;

  -- Evaluate scheduled transitions only when NOT overridden by Vacation Mode
  IF NOT v_vac_enabled THEN
    IF v_is_open AND v_close_at IS NOT NULL AND v_close_at <= v_now THEN
      IF v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
        v_is_open := true;
        v_closed_msg := '';
        v_reopen_at := NULL;
        v_close_at := NULL;
      ELSE
        v_is_open := false;
        v_close_at := NULL;
      END IF;

      v_payload := jsonb_build_object(
        'is_open', v_is_open,
        'closed_message', v_closed_msg,
        'pickup_location', v_loc,
        'reopen_at', v_reopen_at,
        'close_at', v_close_at,
        'alert_message', v_alert_message,
        'vacation_mode_enabled', false,
        'vacation_message', v_vac_message,
        'expected_return_date', v_vac_return
      );
      IF v_alert_messages IS NOT NULL THEN
        v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
      END IF;

      UPDATE public.app_settings
      SET value = v_payload, updated_at = v_now
      WHERE store_id = p_store_id AND key = 'store_status';
    ELSIF NOT v_is_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
      v_is_open := true;
      v_closed_msg := '';
      v_reopen_at := NULL;
      v_close_at := NULL;

      v_payload := jsonb_build_object(
        'is_open', true,
        'closed_message', '',
        'pickup_location', v_loc,
        'reopen_at', null,
        'close_at', null,
        'alert_message', v_alert_message,
        'vacation_mode_enabled', false,
        'vacation_message', v_vac_message,
        'expected_return_date', v_vac_return
      );
      IF v_alert_messages IS NOT NULL THEN
        v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
      END IF;

      UPDATE public.app_settings
      SET value = v_payload, updated_at = v_now
      WHERE store_id = p_store_id AND key = 'store_status';
    END IF;
  END IF;

  v_payload := jsonb_build_object(
    'is_open', v_is_open,
    'closed_message', v_closed_msg,
    'pickup_location', v_loc,
    'reopen_at', v_reopen_at,
    'close_at', v_close_at,
    'alert_message', v_alert_message,
    'vacation_mode_enabled', v_vac_enabled,
    'vacation_message', v_vac_message,
    'expected_return_date', v_vac_return,
    'updated_at', GREATEST(v_row.updated_at, COALESCE(v_vac.updated_at, v_row.updated_at))
  );

  IF v_alert_messages IS NOT NULL THEN
    v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
  END IF;

  RETURN v_payload;
END;
$$;

-- 5. Sync admin_set_store_status & admin_set_alert_messages so they preserve vacation fields
CREATE OR REPLACE FUNCTION public.admin_set_store_status(
  p_is_open boolean,
  p_closed_message text DEFAULT '',
  p_pickup_location text DEFAULT NULL,
  p_reopen_at timestamptz DEFAULT NULL,
  p_close_at timestamptz DEFAULT NULL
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
  v_vac public.store_settings;
  v_vac_enabled boolean := false;
  v_vac_message text := '';
  v_vac_return timestamptz := NULL;
  v_loc text;
  v_default_loc text;
  v_alert_message text;
  v_alert_messages jsonb;
  v_effective_open boolean := p_is_open;
  v_effective_reopen timestamptz := p_reopen_at;
  v_effective_close timestamptz := p_close_at;
  v_payload jsonb;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  IF p_close_at IS NOT NULL AND p_reopen_at IS NOT NULL AND p_reopen_at <= p_close_at THEN
    RAISE EXCEPTION 'INVALID_SCHEDULE: Open date & time must be after close date & time.';
  END IF;

  IF p_reopen_at IS NOT NULL AND p_reopen_at <= v_now THEN
    RAISE EXCEPTION 'INVALID_SCHEDULE: Open date & time must be in the future.';
  END IF;

  SELECT * INTO v_vac
  FROM public.store_settings
  WHERE store_id = v_admin_store;

  IF FOUND THEN
    v_vac_enabled := COALESCE(v_vac.vacation_mode_enabled, false);
    v_vac_message := COALESCE(v_vac.vacation_message, '');
    v_vac_return := v_vac.expected_return_date;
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
  v_alert_message := COALESCE(v_existing->>'alert_message', '');
  v_alert_messages := CASE
    WHEN jsonb_typeof(v_existing->'alert_messages') = 'array' THEN v_existing->'alert_messages'
    ELSE NULL
  END;

  IF v_effective_open AND v_effective_close IS NULL THEN
    v_msg := '';
    v_effective_reopen := NULL;
  ELSIF v_effective_open AND v_effective_close IS NOT NULL AND v_effective_close <= v_now THEN
    v_effective_open := false;
    v_effective_close := NULL;
  ELSIF NOT v_effective_open THEN
    v_effective_close := NULL;
  END IF;

  v_payload := jsonb_build_object(
    'is_open', v_effective_open,
    'closed_message', v_msg,
    'pickup_location', v_loc,
    'reopen_at', v_effective_reopen,
    'close_at', v_effective_close,
    'alert_message', v_alert_message,
    'vacation_mode_enabled', v_vac_enabled,
    'vacation_message', v_vac_message,
    'expected_return_date', v_vac_return
  );

  IF v_alert_messages IS NOT NULL THEN
    v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
  END IF;

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'store_status', v_payload, v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = EXCLUDED.value, updated_at = v_now;

  RETURN v_payload || jsonb_build_object('updated_at', v_now);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_alert_messages(
  p_alert_messages jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_now timestamptz := now();
  v_existing jsonb;
  v_vac public.store_settings;
  v_default_loc text;
  v_payload jsonb;
  v_clean_messages jsonb;
  v_first text;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  v_default_loc := CASE
    WHEN v_admin_store = 'vedavati' THEN 'Vedavati Hostel Room'
    ELSE 'Hostel Room'
  END;

  SELECT COALESCE(jsonb_agg(trim(elem)), '[]'::jsonb)
  INTO v_clean_messages
  FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(p_alert_messages) = 'array' THEN p_alert_messages ELSE '[]'::jsonb END
  ) AS elem
  WHERE length(trim(elem)) > 0;

  v_first := COALESCE(v_clean_messages->>0, '');

  SELECT value INTO v_existing
  FROM public.app_settings
  WHERE store_id = v_admin_store AND key = 'store_status';

  SELECT * INTO v_vac
  FROM public.store_settings
  WHERE store_id = v_admin_store;

  v_payload := jsonb_build_object(
    'is_open', COALESCE((v_existing->>'is_open')::boolean, true),
    'closed_message', COALESCE(v_existing->>'closed_message', ''),
    'pickup_location', COALESCE(NULLIF(trim(v_existing->>'pickup_location'), ''), v_default_loc),
    'reopen_at', v_existing->'reopen_at',
    'close_at', v_existing->'close_at',
    'alert_message', v_first,
    'alert_messages', v_clean_messages,
    'vacation_mode_enabled', COALESCE(v_vac.vacation_mode_enabled, COALESCE((v_existing->>'vacation_mode_enabled')::boolean, false)),
    'vacation_message', COALESCE(v_vac.vacation_message, COALESCE(v_existing->>'vacation_message', '')),
    'expected_return_date', COALESCE(v_vac.expected_return_date, NULLIF(v_existing->>'expected_return_date', '')::timestamptz)
  );

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'store_status', v_payload, v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = v_payload, updated_at = v_now;

  RETURN v_payload || jsonb_build_object('updated_at', v_now);
END;
$$;

-- 6. Admin RPC: Toggle Vacation Mode
CREATE OR REPLACE FUNCTION public.admin_set_vacation_mode(
  p_enabled boolean,
  p_message text DEFAULT '',
  p_expected_return_date timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_clean_msg text := left(public.clean_input_text(p_message), 300);
  v_return_date timestamptz := p_expected_return_date;
  v_existing jsonb;
  v_default_loc text;
  v_is_open boolean := true;
  v_closed_msg text := '';
  v_reopen_at timestamptz := NULL;
  v_close_at timestamptz := NULL;
  v_loc text;
  v_alert_message text := '';
  v_alert_messages jsonb := NULL;
  v_payload jsonb;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  INSERT INTO public.store_settings (
    store_id,
    vacation_mode_enabled,
    vacation_message,
    expected_return_date,
    updated_at,
    updated_by
  )
  VALUES (
    v_admin_store,
    COALESCE(p_enabled, false),
    v_clean_msg,
    v_return_date,
    v_now,
    v_uid
  )
  ON CONFLICT (store_id)
  DO UPDATE SET
    vacation_mode_enabled = COALESCE(p_enabled, false),
    vacation_message = v_clean_msg,
    expected_return_date = v_return_date,
    updated_at = v_now,
    updated_by = v_uid;

  v_default_loc := CASE
    WHEN v_admin_store = 'vedavati' THEN 'Vedavati Hostel Room'
    ELSE 'Hostel Room'
  END;

  SELECT value INTO v_existing
  FROM public.app_settings
  WHERE store_id = v_admin_store AND key = 'store_status';

  IF FOUND THEN
    v_is_open := COALESCE((v_existing->>'is_open')::boolean, true);
    v_closed_msg := COALESCE(v_existing->>'closed_message', '');
    v_loc := COALESCE(NULLIF(trim(v_existing->>'pickup_location'), ''), v_default_loc);
    v_alert_message := COALESCE(v_existing->>'alert_message', '');
    v_alert_messages := CASE
      WHEN jsonb_typeof(v_existing->'alert_messages') = 'array' THEN v_existing->'alert_messages'
      ELSE NULL
    END;

    BEGIN
      v_reopen_at := NULLIF(v_existing->>'reopen_at', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_reopen_at := NULL;
    END;

    BEGIN
      v_close_at := NULLIF(v_existing->>'close_at', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_close_at := NULL;
    END;
  ELSE
    v_loc := v_default_loc;
  END IF;

  -- When ending Vacation Mode, resume normal scheduled store state
  IF NOT COALESCE(p_enabled, false) THEN
    IF v_is_open AND v_close_at IS NOT NULL AND v_close_at <= v_now THEN
      IF v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
        v_is_open := true;
        v_closed_msg := '';
        v_reopen_at := NULL;
        v_close_at := NULL;
      ELSE
        v_is_open := false;
        v_close_at := NULL;
      END IF;
    ELSIF NOT v_is_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
      v_is_open := true;
      v_closed_msg := '';
      v_reopen_at := NULL;
      v_close_at := NULL;
    END IF;
  END IF;

  v_payload := jsonb_build_object(
    'is_open', v_is_open,
    'closed_message', v_closed_msg,
    'pickup_location', v_loc,
    'reopen_at', v_reopen_at,
    'close_at', v_close_at,
    'alert_message', v_alert_message,
    'vacation_mode_enabled', COALESCE(p_enabled, false),
    'vacation_message', v_clean_msg,
    'expected_return_date', v_return_date
  );

  IF v_alert_messages IS NOT NULL THEN
    v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
  END IF;

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'store_status', v_payload, v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = v_payload, updated_at = v_now;

  RETURN v_payload || jsonb_build_object('updated_at', v_now);
END;
$$;

-- 7. Enforce Vacation Mode inside upsert_cart_item (blocks cart additions while keeping existing cart intact)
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
  v_vac_enabled boolean := false;
  v_clamped integer;
  v_is_combo boolean := COALESCE(p_is_combo, false);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED';
  END IF;

  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  SELECT COALESCE(vacation_mode_enabled, false)
  INTO v_vac_enabled
  FROM public.store_settings
  WHERE store_id = p_store_id;

  IF p_quantity IS NOT NULL AND p_quantity > 0 AND COALESCE(v_vac_enabled, false) THEN
    RAISE EXCEPTION 'VACATION_MODE_ACTIVE: NightBite is currently on vacation and not accepting cart additions.';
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

-- 8. Enforce Vacation Mode Priority #1 inside place_order (atomic server-side check)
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
  v_order_epoch integer := 1;
  v_total numeric(10, 2) := 0;
  v_item record;
  v_product public.products;
  v_available integer;
  v_queued_need integer;
  v_all_available boolean := true;
  v_vac public.store_settings;
  v_store_setting jsonb;
  v_store_open boolean := true;
  v_closed_msg text := '';
  v_reopen_at timestamptz := NULL;
  v_close_at timestamptz := NULL;
  v_default_loc text;
  v_alert_message text := '';
  v_alert_messages jsonb := NULL;
  v_new_store_payload jsonb;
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

  -- Priority #1: Vacation Mode overrides everything
  SELECT * INTO v_vac
  FROM public.store_settings
  WHERE store_id = p_store_id;

  IF FOUND AND COALESCE(v_vac.vacation_mode_enabled, false) THEN
    RAISE EXCEPTION 'VACATION_MODE_ACTIVE: NightBite is currently on vacation and not taking orders right now.';
  END IF;

  v_default_loc := CASE
    WHEN p_store_id = 'vedavati' THEN 'Vedavati Hostel Room'
    ELSE 'Hostel Room'
  END;

  SELECT value INTO v_store_setting
  FROM public.app_settings
  WHERE store_id = p_store_id AND key = 'store_status';

  IF FOUND THEN
    IF COALESCE((v_store_setting->>'vacation_mode_enabled')::boolean, false) THEN
      RAISE EXCEPTION 'VACATION_MODE_ACTIVE: NightBite is currently on vacation and not taking orders right now.';
    END IF;

    v_store_open := COALESCE((v_store_setting->>'is_open')::boolean, true);
    v_closed_msg := COALESCE(v_store_setting->>'closed_message', '');
    v_alert_message := COALESCE(v_store_setting->>'alert_message', '');
    v_alert_messages := CASE
      WHEN jsonb_typeof(v_store_setting->'alert_messages') = 'array' THEN v_store_setting->'alert_messages'
      ELSE NULL
    END;

    BEGIN
      v_reopen_at := NULLIF(v_store_setting->>'reopen_at', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_reopen_at := NULL;
    END;

    BEGIN
      v_close_at := NULLIF(v_store_setting->>'close_at', '')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_close_at := NULL;
    END;

    IF v_store_open AND v_close_at IS NOT NULL AND v_close_at <= v_now THEN
      IF v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
        v_store_open := true;
        v_closed_msg := '';
        v_reopen_at := NULL;
        v_close_at := NULL;
      ELSE
        v_store_open := false;
        v_close_at := NULL;
      END IF;

      v_new_store_payload := jsonb_build_object(
        'is_open', v_store_open,
        'closed_message', v_closed_msg,
        'pickup_location', COALESCE(NULLIF(trim(v_store_setting->>'pickup_location'), ''), v_default_loc),
        'reopen_at', v_reopen_at,
        'close_at', v_close_at,
        'alert_message', v_alert_message,
        'vacation_mode_enabled', false
      );
      IF v_alert_messages IS NOT NULL THEN
        v_new_store_payload := v_new_store_payload || jsonb_build_object('alert_messages', v_alert_messages);
      END IF;
      UPDATE public.app_settings
      SET value = v_new_store_payload, updated_at = v_now
      WHERE store_id = p_store_id AND key = 'store_status';
    ELSIF NOT v_store_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
      v_store_open := true;
      v_closed_msg := '';
      v_new_store_payload := jsonb_build_object(
        'is_open', true,
        'closed_message', '',
        'pickup_location', COALESCE(NULLIF(trim(v_store_setting->>'pickup_location'), ''), v_default_loc),
        'reopen_at', null,
        'close_at', null,
        'alert_message', v_alert_message,
        'vacation_mode_enabled', false
      );
      IF v_alert_messages IS NOT NULL THEN
        v_new_store_payload := v_new_store_payload || jsonb_build_object('alert_messages', v_alert_messages);
      END IF;
      UPDATE public.app_settings
      SET value = v_new_store_payload, updated_at = v_now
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

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (p_store_id, 'order_number_epoch', jsonb_build_object('epoch', 1, 'reset_at', null), v_now)
  ON CONFLICT (store_id, key) DO NOTHING;

  SELECT GREATEST(1, COALESCE((value->>'epoch')::integer, 1))
  INTO v_order_epoch
  FROM public.app_settings
  WHERE store_id = p_store_id AND key = 'order_number_epoch'
  FOR SHARE;

  v_order_number := CASE
    WHEN p_store_id = 'vedavati' THEN nextval('public.vedavati_order_number_seq')::text
    ELSE nextval('public.order_number_seq')::text
  END;

  IF v_all_available THEN
    UPDATE public.products p
    SET reserved_stock = p.reserved_stock + t.quantity
    FROM tmp_requested_items t
    WHERE p.id = t.product_id AND p.store_id = p_store_id;

    INSERT INTO public.orders (
      user_id, store_id, order_number, order_reset_epoch, total_amount, status, accepted_at, collection_deadline
    )
    VALUES (
      v_uid, p_store_id, v_order_number, v_order_epoch, v_total, 'ACCEPTED', v_now, v_now + interval '15 minutes'
    )
    RETURNING * INTO v_order;
  ELSE
    INSERT INTO public.orders (user_id, store_id, order_number, order_reset_epoch, total_amount, status)
    VALUES (v_uid, p_store_id, v_order_number, v_order_epoch, v_total, 'PENDING')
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

-- 9. Customer RPC: Submit Product Suggestion (validation, sanitization, duplicate & rate-limit guards)
CREATE OR REPLACE FUNCTION public.submit_product_suggestion(
  p_store_id text,
  p_product_name text,
  p_category text DEFAULT NULL,
  p_additional_details text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_name text;
  v_norm text;
  v_category text;
  v_details text;
  v_last_created timestamptz;
  v_recent_count integer;
  v_row public.product_suggestions;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Please continue as a guest to send suggestions.';
  END IF;

  IF NOT public.is_valid_store(p_store_id) THEN
    RAISE EXCEPTION 'INVALID_STORE: Unknown store selected.';
  END IF;

  v_name := regexp_replace(public.clean_input_text(p_product_name), '\s+', ' ', 'g');
  IF char_length(v_name) = 0 THEN
    RAISE EXCEPTION 'INVALID_PRODUCT_NAME: Please enter the product name you want NightBite to stock.';
  END IF;

  IF char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'INVALID_PRODUCT_NAME: Product name must be 100 characters or fewer.';
  END IF;

  v_norm := lower(v_name);

  v_category := NULLIF(public.clean_input_text(p_category), '');
  IF v_category IS NOT NULL AND v_category NOT IN (
    'Chips',
    'Biscuits',
    'Chocolates',
    'Cold Drinks',
    'Instant Noodles',
    'Other'
  ) THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: Please select a valid product category.';
  END IF;

  v_details := NULLIF(public.clean_input_text(p_additional_details), '');
  IF v_details IS NOT NULL AND char_length(v_details) > 300 THEN
    RAISE EXCEPTION 'INVALID_DETAILS: Additional details must be 300 characters or fewer.';
  END IF;

  -- Ensure customer records exist for attribution
  INSERT INTO public.users (id)
  VALUES (v_uid)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.store_customers (user_id, store_id)
  VALUES (v_uid, p_store_id)
  ON CONFLICT (user_id, store_id) DO NOTHING;

  -- Cooldown guard (10s between submissions)
  SELECT MAX(created_at), COUNT(*)
  INTO v_last_created, v_recent_count
  FROM public.product_suggestions
  WHERE user_id = v_uid
    AND store_id = p_store_id
    AND created_at > (v_now - interval '1 hour');

  IF v_last_created IS NOT NULL AND v_last_created > (v_now - interval '10 seconds') THEN
    RAISE EXCEPTION 'RATE_LIMITED: Please wait a few seconds before sending another suggestion.';
  END IF;

  IF COALESCE(v_recent_count, 0) >= 15 THEN
    RAISE EXCEPTION 'RATE_LIMITED: You have reached the hourly suggestion limit. Please try again later.';
  END IF;

  -- Duplicate guard for same customer + same store + same normalized product
  IF EXISTS (
    SELECT 1
    FROM public.product_suggestions
    WHERE user_id = v_uid
      AND store_id = p_store_id
      AND normalized_name = v_norm
      AND (status IN ('NEW', 'REVIEWED') OR created_at > (v_now - interval '24 hours'))
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_SUGGESTION: You have already suggested "%" recently!', v_name;
  END IF;

  INSERT INTO public.product_suggestions (
    store_id,
    user_id,
    product_name,
    normalized_name,
    category,
    additional_details,
    status,
    created_at,
    updated_at
  )
  VALUES (
    p_store_id,
    v_uid,
    v_name,
    v_norm,
    v_category,
    v_details,
    'NEW',
    v_now,
    v_now
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

-- 10. Admin RPCs: View & Update Suggestions (strictly scoped to admin's assigned store)
DROP FUNCTION IF EXISTS public.admin_get_suggestions();

CREATE OR REPLACE FUNCTION public.admin_get_suggestions()
RETURNS TABLE (
  id uuid,
  store_id text,
  user_id uuid,
  customer_label text,
  product_name text,
  normalized_name text,
  category text,
  additional_details text,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  reviewed_by uuid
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
      ('User ' || ROW_NUMBER() OVER (ORDER BY sc.created_at ASC, sc.user_id ASC)::text) AS guest_name
    FROM public.store_customers sc
    WHERE sc.store_id = v_admin_store
  )
  SELECT
    ps.id,
    ps.store_id,
    ps.user_id,
    COALESCE(nc.guest_name, 'Guest User') AS customer_label,
    ps.product_name,
    ps.normalized_name,
    ps.category,
    ps.additional_details,
    ps.status,
    ps.created_at,
    ps.updated_at,
    ps.reviewed_by
  FROM public.product_suggestions ps
  LEFT JOIN numbered_customers nc
    ON nc.user_id = ps.user_id
  WHERE ps.store_id = v_admin_store
  ORDER BY ps.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_suggestion_status(
  p_suggestion_id uuid,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_store text := public.admin_store_id();
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_clean_status text := upper(trim(COALESCE(p_status, '')));
  v_row public.product_suggestions;
BEGIN
  IF v_admin_store IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Admin privileges required.';
  END IF;

  IF v_clean_status NOT IN ('NEW', 'REVIEWED', 'APPROVED', 'REJECTED', 'ADDED_TO_INVENTORY') THEN
    RAISE EXCEPTION 'INVALID_STATUS: Unsupported suggestion status.';
  END IF;

  UPDATE public.product_suggestions
  SET
    status = v_clean_status,
    updated_at = v_now,
    reviewed_by = v_uid
  WHERE id = p_suggestion_id
    AND store_id = v_admin_store
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Suggestion not found for your store.';
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

-- 11. Grants & Realtime Publication
GRANT EXECUTE ON FUNCTION public.get_store_status(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_store_status(boolean, text, text, timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_alert_messages(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_vacation_mode(boolean, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_cart_item(uuid, integer, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.place_order(jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_product_suggestion(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_suggestions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_suggestion_status(uuid, text) TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.store_settings; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.product_suggestions; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
