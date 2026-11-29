BEGIN;

ALTER TABLE public.timers
  ADD COLUMN IF NOT EXISTS alarm_acked_at timestamptz;

ALTER TABLE public.device_usage_sessions
  ADD COLUMN IF NOT EXISTS alarm_acked_at timestamptz;

CREATE OR REPLACE FUNCTION public.ack_countdown_alarm(
  p_items jsonb,
  p_child_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  elem jsonb;
  v_kind text;
  v_id uuid;
  v_count integer := 0;
  v_rows integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 20 THEN
    RAISE EXCEPTION 'invalid_request';
  END IF;

  FOR elem IN SELECT jsonb_array_elements(p_items) LOOP
    v_kind := elem->>'kind';
    BEGIN
      v_id := (elem->>'id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'invalid_request';
    END;

    IF v_kind = 'timer' THEN
      UPDATE public.timers
      SET alarm_acked_at = coalesce(alarm_acked_at, now())
      WHERE id = v_id AND family_id = f AND (p_child_id IS NULL OR child_id = p_child_id);
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_count := v_count + v_rows;
    ELSIF v_kind = 'device_usage' THEN
      UPDATE public.device_usage_sessions
      SET alarm_acked_at = coalesce(alarm_acked_at, now())
      WHERE id = v_id AND family_id = f AND (p_child_id IS NULL OR child_id = p_child_id);
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_count := v_count + v_rows;
    ELSE
      RAISE EXCEPTION 'invalid_request';
    END IF;
  END LOOP;

  RETURN v_count;
END $function$;

REVOKE ALL ON FUNCTION public.ack_countdown_alarm(jsonb, uuid) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.ack_countdown_alarm(jsonb, uuid) TO authenticated;

COMMIT;
