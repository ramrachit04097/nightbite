-- ============================================================================
-- 018_animated_messages.sql
-- Persist store-level animated_messages (alert_messages array) inside store_status
-- ============================================================================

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
  v_close_at timestamptz;
  v_default_loc text;
  v_alert_message text;
  v_alert_messages jsonb;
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

  SELECT * INTO v_row
  FROM public.app_settings
  WHERE store_id = p_store_id AND key = 'store_status';

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'is_open', true,
      'closed_message', '',
      'pickup_location', v_default_loc,
      'reopen_at', null,
      'close_at', null,
      'alert_message', '',
      'updated_at', v_now
    );
  END IF;

  v_is_open := COALESCE((v_row.value->>'is_open')::boolean, true);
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

  IF v_is_open AND v_close_at IS NOT NULL AND v_close_at <= v_now THEN
    v_is_open := false;
    v_payload := jsonb_build_object(
      'is_open', false,
      'closed_message', COALESCE(NULLIF(v_row.value->>'closed_message', ''), 'Store has closed as scheduled.'),
      'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
      'reopen_at', v_reopen_at,
      'close_at', null,
      'alert_message', v_alert_message
    );
    IF v_alert_messages IS NOT NULL THEN
      v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
    END IF;
    UPDATE public.app_settings
    SET value = v_payload, updated_at = v_now
    WHERE store_id = p_store_id AND key = 'store_status';
  ELSIF NOT v_is_open AND v_reopen_at IS NOT NULL AND v_reopen_at <= v_now THEN
    v_is_open := true;
    v_payload := jsonb_build_object(
      'is_open', true,
      'closed_message', '',
      'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
      'reopen_at', null,
      'close_at', null,
      'alert_message', v_alert_message
    );
    IF v_alert_messages IS NOT NULL THEN
      v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
    END IF;
    UPDATE public.app_settings
    SET value = v_payload, updated_at = v_now
    WHERE store_id = p_store_id AND key = 'store_status';
  END IF;

  v_payload := jsonb_build_object(
    'is_open', v_is_open,
    'closed_message', COALESCE(v_row.value->>'closed_message', ''),
    'pickup_location', COALESCE(NULLIF(trim(v_row.value->>'pickup_location'), ''), v_default_loc),
    'reopen_at', v_reopen_at,
    'close_at', v_close_at,
    'alert_message', v_alert_message,
    'updated_at', v_row.updated_at
  );

  IF v_alert_messages IS NOT NULL THEN
    v_payload := v_payload || jsonb_build_object('alert_messages', v_alert_messages);
  END IF;

  RETURN v_payload;
END;
$$;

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
  v_loc text;
  v_default_loc text;
  v_alert_message text;
  v_alert_messages jsonb;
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
  v_alert_message := COALESCE(v_existing->>'alert_message', '');
  v_alert_messages := CASE
    WHEN jsonb_typeof(v_existing->'alert_messages') = 'array' THEN v_existing->'alert_messages'
    ELSE NULL
  END;

  IF p_is_open THEN
    v_msg := '';
  END IF;

  v_payload := jsonb_build_object(
    'is_open', p_is_open,
    'closed_message', v_msg,
    'pickup_location', v_loc,
    'reopen_at', CASE WHEN p_is_open THEN NULL ELSE p_reopen_at END,
    'close_at', CASE WHEN p_is_open THEN p_close_at ELSE NULL END,
    'alert_message', v_alert_message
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

  v_payload := jsonb_build_object(
    'is_open', COALESCE((v_existing->>'is_open')::boolean, true),
    'closed_message', COALESCE(v_existing->>'closed_message', ''),
    'pickup_location', COALESCE(NULLIF(trim(v_existing->>'pickup_location'), ''), v_default_loc),
    'reopen_at', v_existing->'reopen_at',
    'close_at', v_existing->'close_at',
    'alert_message', v_first,
    'alert_messages', v_clean_messages
  );

  INSERT INTO public.app_settings (store_id, key, value, updated_at)
  VALUES (v_admin_store, 'store_status', v_payload, v_now)
  ON CONFLICT (store_id, key)
  DO UPDATE SET value = v_payload, updated_at = v_now;

  RETURN v_payload || jsonb_build_object('updated_at', v_now);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_store_status(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_store_status(boolean, text, text, timestamptz, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_alert_messages(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
