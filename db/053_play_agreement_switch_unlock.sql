BEGIN;

-- 1. Fix Switch cooldown scope in public.family_mutate (per-binding and ignore parent_free sessions).
DO $$
DECLARE
  fn_def text;
  old_s text := $s$SELECT max(ended_at+device.cooldown_seconds*interval '1 second') INTO wait_until FROM private.switch_sessions WHERE device_id=d AND state='ended';$s$;
  new_s text := $s$SELECT max(ended_at+device.cooldown_seconds*interval '1 second') INTO wait_until FROM private.switch_sessions WHERE binding_id=b.binding_id AND state='ended' AND NOT coalesce(parent_free,false);$s$;
BEGIN
  SELECT pg_get_functiondef('public.family_mutate(text,jsonb,uuid,text)'::regprocedure) INTO fn_def;
  IF fn_def IS NOT NULL AND position(old_s IN fn_def) > 0 THEN
    fn_def := replace(fn_def, old_s, new_s);
    EXECUTE fn_def;
  END IF;
END $$;

-- 2. Enhance public.play_agreement_mutate so play_timer_start with activity_type='switch' and switch_binding_id unlocks Switch 1 / Switch 2.
CREATE OR REPLACE FUNCTION public.play_agreement_mutate(
  p_action text,
  p_payload jsonb,
  p_request_id uuid,
  p_parent_token text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  tz text;
  today date;
  action_now timestamptz;
  prior private.mutation_requests%rowtype;
  hash text;
  is_parent boolean := false;
  req_kind text;
  req_secs integer;
  act_type text;
  rate public.play_agreement_rates%rowtype;
  cids uuid[];
  cid uuid;
  seen_cids uuid[] := '{}';
  sync_gid uuid;
  avail_secs integer;
  inv_used integer;
  shortfall integer;
  stars_cost integer;
  denom bigint;
  bal bigint;
  tm public.timers%rowtype;
  obj uuid;
  tids uuid[];
  tid uuid;
  seen_tids uuid[] := '{}';
  is_kept boolean;
  elapsed integer;
  elem jsonb;
  r_act text;
  r_label text;
  r_stars integer;
  r_unit integer;
  r_def integer;
  r_dev uuid;
  dev public.family_devices%rowtype;
  bf public.time_backfill_requests%rowtype;
  note text;
  approve_now boolean;
  approve_flag boolean;
  bf_label text;
  bf_dev uuid;
  bf_stars integer;
  bf_unit integer;
  bf_id uuid;
  b_ids uuid[];
  sw_binding_text text;
  sw_binding_id uuid;
  sw_b private.switch_binding%rowtype;
  sw_wait timestamptz;
  sw_seq bigint;
  sw_session_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id, timezone INTO f, tz FROM public.families WHERE owner_id = auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_action NOT IN ('play_timer_start','play_timer_finish_batch','play_rates_save','time_backfill_submit','time_backfill_withdraw','time_backfill_review')
     OR p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_request';
  END IF;
  IF octet_length(p_payload::text) > 16000 THEN RAISE EXCEPTION 'payload_too_large'; END IF;

  hash := encode(extensions.digest(p_payload::text, 'sha256'), 'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id = f AND request_id = p_request_id;
  IF FOUND THEN
    IF prior.action <> p_action OR prior.payload_hash <> hash THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN public.get_dashboard();
  END IF;

  PERFORM private.ensure_play_agreement_rates(f);
  is_parent := private.parent_valid(f, p_parent_token);
  action_now := clock_timestamp();
  today := (action_now AT TIME ZONE tz)::date;

  IF p_action = 'play_timer_start' THEN
    req_kind := coalesce(p_payload->>'kind', '');
    IF req_kind NOT IN ('focus','game') THEN RAISE EXCEPTION 'invalid_timer_kind'; END IF;

    IF p_payload ? 'child_ids' AND jsonb_typeof(p_payload->'child_ids') = 'array' THEN
      SELECT array_agg(v::uuid) INTO cids FROM jsonb_array_elements_text(p_payload->'child_ids') v;
    ELSIF p_payload ? 'child_id' THEN
      cids := ARRAY[(p_payload->>'child_id')::uuid];
    ELSE
      RAISE EXCEPTION 'invalid_request';
    END IF;
    IF cids IS NULL OR array_length(cids, 1) NOT BETWEEN 1 AND 2 THEN RAISE EXCEPTION 'invalid_request'; END IF;
    FOREACH cid IN ARRAY cids LOOP
      IF cid IS NULL OR cid = ANY(seen_cids) THEN RAISE EXCEPTION 'invalid_request'; END IF;
      seen_cids := array_append(seen_cids, cid);
      PERFORM private.child_spending_guard(f, cid, p_parent_token);
    END LOOP;

    IF req_kind = 'focus' THEN
      req_secs := coalesce((p_payload->>'target_seconds')::integer, 300);
      IF req_secs < 60 OR req_secs > 7200 THEN RAISE EXCEPTION 'invalid_focus_duration'; END IF;
      sync_gid := CASE WHEN array_length(cids, 1) > 1 THEN extensions.gen_random_uuid() ELSE NULL END;
      FOREACH cid IN ARRAY cids LOOP
        IF EXISTS (SELECT 1 FROM public.timers WHERE child_id = cid AND status IN ('running','paused')) THEN
          RAISE EXCEPTION 'timer_already_running';
        END IF;
        INSERT INTO public.timers (family_id, child_id, kind, target_seconds, day, started_at, sync_group_id)
        VALUES (f, cid, 'focus', req_secs, today, action_now, sync_gid);
      END LOOP;
    ELSE
      act_type := coalesce(nullif(p_payload->>'activity_type', ''), 'game');
      IF act_type NOT IN ('game','tablet','switch','tv') THEN RAISE EXCEPTION 'invalid_play_activity'; END IF;
      SELECT * INTO rate FROM public.play_agreement_rates WHERE family_id = f AND activity_type = act_type;
      req_secs := coalesce((p_payload->>'target_seconds')::integer, rate.default_minutes * 60);
      IF req_secs < 60 OR req_secs > 10800 THEN RAISE EXCEPTION 'invalid_play_duration'; END IF;
      denom := rate.unit_minutes::bigint * 60;
      sw_binding_text := nullif(trim(coalesce(p_payload->>'switch_binding_id', '')), '');

      IF act_type = 'switch' AND sw_binding_text IS NOT NULL THEN
        IF array_length(cids, 1) <> 1 THEN RAISE EXCEPTION 'switch_single_child_required'; END IF;
        IF sw_binding_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          RAISE EXCEPTION 'invalid_switch_binding';
        END IF;
        sw_binding_id := sw_binding_text::uuid;
        cid := cids[1];
        SELECT * INTO sw_b
        FROM private.switch_binding
        WHERE binding_id = sw_binding_id
          AND family_id = f
          AND (rate.device_id IS NULL OR device_id = rate.device_id)
          AND enabled
        FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
        SELECT * INTO dev FROM public.family_devices WHERE id = sw_b.device_id AND family_id = f AND active;
        IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;
        IF coalesce(dev.schedule_enabled, false) THEN RAISE EXCEPTION 'switch_schedule_unsupported'; END IF;
        PERFORM private.switch_assert_ready(f, sw_b.binding_id);

        SELECT max(ended_at + dev.cooldown_seconds * interval '1 second') INTO sw_wait
        FROM private.switch_sessions
        WHERE binding_id = sw_b.binding_id AND state = 'ended' AND NOT coalesce(parent_free, false);
        IF sw_wait > action_now THEN RAISE EXCEPTION 'device_time_cooldown'; END IF;
        IF EXISTS (SELECT 1 FROM private.switch_sessions WHERE binding_id = sw_b.binding_id AND state <> 'ended') THEN
          RAISE EXCEPTION 'switch_busy';
        END IF;

        SELECT greatest(0, coalesce(sum(seconds_delta), 0))::integer INTO avail_secs
        FROM public.device_time_ledger
        WHERE family_id = f AND child_id = cid AND device_id = sw_b.device_id;
        inv_used := least(avail_secs, req_secs);
        shortfall := req_secs - inv_used;
        stars_cost := CASE WHEN shortfall > 0 THEN ((shortfall::bigint * rate.stars_per_unit + denom - 1) / denom)::integer ELSE 0 END;

        sw_session_id := extensions.gen_random_uuid();
        IF shortfall > 0 THEN
          SELECT coalesce(sum(amount), 0) INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = cid;
          IF bal < stars_cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;
          INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
          VALUES (f, cid, -stars_cost, 'timer_spend', sw_session_id);
          INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
          VALUES (f, cid, sw_b.device_id, shortfall, 'grant', sw_session_id);
        END IF;
        INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
        VALUES (f, cid, sw_b.device_id, -req_secs, 'reserve', p_request_id);

        UPDATE private.switch_binding SET next_sequence = next_sequence + 1 WHERE binding_id = sw_b.binding_id RETURNING next_sequence INTO sw_seq;
        INSERT INTO private.switch_sessions (id, family_id, child_id, device_id, binding_id, state, parent_free)
        VALUES (sw_session_id, f, cid, sw_b.device_id, sw_b.binding_id, 'pending', false);
        INSERT INTO private.switch_operations (request_id, usage_id, family_id, action, seconds_delta, total_seconds, sequence, console_id, binding_id, payload)
        VALUES (
          p_request_id, sw_session_id, f, 'start', req_secs, req_secs, sw_seq, sw_b.console_id, sw_b.binding_id,
          jsonb_build_object(
            'child_id', cid,
            'device_id', sw_b.device_id,
            'binding_id', sw_b.binding_id,
            'seconds', req_secs,
            'from_play_agreement', true,
            'stars_charged', stars_cost,
            'inventory_seconds_used', inv_used
          )
        );
        INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
        VALUES (f, auth.uid(), 'device_time_start', sw_session_id);
      ELSE
        sync_gid := CASE WHEN array_length(cids, 1) > 1 THEN extensions.gen_random_uuid() ELSE NULL END;
        FOREACH cid IN ARRAY cids LOOP
          IF EXISTS (SELECT 1 FROM public.timers WHERE child_id = cid AND status IN ('running','paused')) THEN
            RAISE EXCEPTION 'timer_already_running';
          END IF;
          avail_secs := 0;
          IF rate.device_id IS NOT NULL THEN
            SELECT greatest(0, coalesce(sum(seconds_delta), 0))::integer INTO avail_secs
            FROM public.device_time_ledger
            WHERE family_id = f AND child_id = cid AND device_id = rate.device_id;
          END IF;
          inv_used := least(avail_secs, req_secs);
          shortfall := req_secs - inv_used;
          stars_cost := CASE WHEN shortfall > 0 THEN ((shortfall::bigint * rate.stars_per_unit + denom - 1) / denom)::integer ELSE 0 END;

          SELECT coalesce(sum(amount), 0) INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = cid;
          IF bal < stars_cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;

          INSERT INTO public.timers (
            family_id, child_id, kind, target_seconds, day, started_at,
            activity_type, activity_label, device_id, inventory_seconds_used, stars_charged, sync_group_id
          ) VALUES (
            f, cid, 'game', req_secs, today, action_now,
            rate.activity_type, rate.label, rate.device_id, inv_used, stars_cost, sync_gid
          ) RETURNING id INTO obj;

          IF inv_used > 0 THEN
            INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
            VALUES (f, cid, rate.device_id, -inv_used, 'reserve', obj);
          END IF;
          IF stars_cost > 0 THEN
            INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
            VALUES (f, cid, -stars_cost, 'timer_spend', obj);
          END IF;
        END LOOP;
      END IF;
    END IF;

  ELSIF p_action = 'play_timer_finish_batch' THEN
    IF jsonb_typeof(p_payload->'ids') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_request'; END IF;
    SELECT array_agg(v::uuid) INTO tids FROM jsonb_array_elements_text(p_payload->'ids') v;
    IF tids IS NULL OR array_length(tids, 1) NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'invalid_request'; END IF;
    is_kept := coalesce((p_payload->>'kept_agreement')::boolean, true);
    FOREACH tid IN ARRAY tids LOOP
      IF tid IS NULL OR tid = ANY(seen_tids) THEN RAISE EXCEPTION 'invalid_request'; END IF;
      seen_tids := array_append(seen_tids, tid);
      SELECT * INTO tm FROM public.timers WHERE id = tid AND family_id = f FOR UPDATE;
      IF tm.id IS NULL THEN RAISE EXCEPTION 'timer_not_found'; END IF;
      IF tm.status IN ('running','paused') THEN
        elapsed := greatest(0, floor(extract(epoch FROM coalesce(tm.paused_at, action_now) - tm.started_at) - tm.paused_seconds))::integer;
        UPDATE public.timers
        SET ended_at = action_now,
            actual_seconds = elapsed,
            status = CASE
              WHEN tm.kind = 'focus' AND elapsed >= tm.target_seconds THEN 'completed'
              WHEN tm.kind = 'game' AND is_kept AND elapsed <= tm.target_seconds + 60 THEN 'completed'
              ELSE 'stopped'
            END,
            kept_agreement = CASE
              WHEN tm.kind = 'game' THEN is_kept AND elapsed <= tm.target_seconds + 60
              ELSE NULL
            END
        WHERE id = tm.id;
      END IF;
    END LOOP;

  ELSIF p_action = 'play_rates_save' THEN
    IF NOT is_parent THEN RAISE EXCEPTION 'parent_required'; END IF;
    IF jsonb_typeof(p_payload->'rates') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'rates') NOT BETWEEN 1 AND 4 THEN
      RAISE EXCEPTION 'invalid_play_rate';
    END IF;
    FOR elem IN SELECT value FROM jsonb_array_elements(p_payload->'rates') LOOP
      r_act := coalesce(elem->>'activity_type', '');
      r_label := trim(coalesce(elem->>'label', ''));
      r_stars := (elem->>'stars_per_unit')::integer;
      r_unit := (elem->>'unit_minutes')::integer;
      r_def := (elem->>'default_minutes')::integer;
      r_dev := CASE WHEN nullif(elem->>'device_id', '') IS NOT NULL THEN (elem->>'device_id')::uuid ELSE NULL END;
      IF r_act NOT IN ('game','tablet','switch','tv')
         OR char_length(r_label) NOT BETWEEN 1 AND 24
         OR r_stars IS NULL OR r_stars NOT BETWEEN 1 AND 100
         OR r_unit IS NULL OR r_unit NOT BETWEEN 1 AND 180
         OR r_def IS NULL OR r_def NOT BETWEEN 1 AND 180 THEN
        RAISE EXCEPTION 'invalid_play_rate';
      END IF;
      IF r_dev IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.family_devices WHERE id = r_dev AND family_id = f) THEN
        RAISE EXCEPTION 'device_not_found';
      END IF;
      UPDATE public.play_agreement_rates
      SET label = r_label,
          stars_per_unit = r_stars,
          unit_minutes = r_unit,
          default_minutes = r_def,
          device_id = r_dev,
          updated_at = now()
      WHERE family_id = f AND activity_type = r_act;
    END LOOP;

  ELSIF p_action = 'time_backfill_submit' THEN
    IF p_payload ? 'child_ids' AND jsonb_typeof(p_payload->'child_ids') = 'array' THEN
      SELECT array_agg(v::uuid) INTO cids FROM jsonb_array_elements_text(p_payload->'child_ids') v;
    ELSIF p_payload ? 'child_id' THEN
      cids := ARRAY[(p_payload->>'child_id')::uuid];
    ELSE
      RAISE EXCEPTION 'invalid_request';
    END IF;
    IF cids IS NULL OR array_length(cids, 1) NOT BETWEEN 1 AND 2 THEN RAISE EXCEPTION 'invalid_request'; END IF;
    FOREACH cid IN ARRAY cids LOOP
      IF cid IS NULL OR cid = ANY(seen_cids) THEN RAISE EXCEPTION 'invalid_request'; END IF;
      seen_cids := array_append(seen_cids, cid);
      PERFORM private.child_spending_guard(f, cid, p_parent_token);
    END LOOP;

    req_secs := (p_payload->>'minutes')::integer * 60;
    IF req_secs IS NULL OR req_secs < 60 OR req_secs > 10800 THEN RAISE EXCEPTION 'invalid_play_duration'; END IF;
    note := trim(coalesce(p_payload->>'reason', ''));
    IF char_length(note) > 300 THEN RAISE EXCEPTION 'invalid_request'; END IF;

    act_type := coalesce(nullif(p_payload->>'activity_type', ''), 'tablet');
    IF act_type NOT IN ('game','tablet','switch','tv') THEN RAISE EXCEPTION 'invalid_play_activity'; END IF;
    SELECT * INTO rate FROM public.play_agreement_rates WHERE family_id = f AND activity_type = act_type;
    bf_label := rate.label;
    bf_dev := rate.device_id;
    bf_stars := rate.stars_per_unit;
    bf_unit := rate.unit_minutes;

    IF nullif(p_payload->>'device_id', '') IS NOT NULL THEN
      SELECT * INTO dev FROM public.family_devices WHERE id = (p_payload->>'device_id')::uuid AND family_id = f;
      IF dev.id IS NULL THEN RAISE EXCEPTION 'device_not_found'; END IF;
      bf_dev := dev.id;
      bf_label := dev.name;
      SELECT * INTO rate FROM public.play_agreement_rates WHERE family_id = f AND device_id = dev.id ORDER BY sort_order LIMIT 1;
      IF FOUND THEN
        act_type := rate.activity_type;
        bf_stars := rate.stars_per_unit;
        bf_unit := rate.unit_minutes;
      END IF;
    END IF;

    approve_now := coalesce((p_payload->>'approve_now')::boolean, false) AND is_parent;
    FOREACH cid IN ARRAY cids LOOP
      INSERT INTO public.time_backfill_requests (
        family_id, child_id, activity_type, activity_label, device_id,
        duration_seconds, stars_per_unit, unit_minutes, reason
      ) VALUES (
        f, cid, act_type, bf_label, bf_dev,
        req_secs, bf_stars, bf_unit, note
      ) RETURNING id INTO bf_id;
      IF approve_now THEN
        PERFORM private.approve_time_backfill_row(f, bf_id);
      END IF;
    END LOOP;

  ELSIF p_action = 'time_backfill_withdraw' THEN
    bf_id := (p_payload->>'id')::uuid;
    SELECT * INTO bf FROM public.time_backfill_requests WHERE id = bf_id AND family_id = f FOR UPDATE;
    IF bf.id IS NULL THEN RAISE EXCEPTION 'backfill_not_found'; END IF;
    IF bf.status <> 'pending' THEN RAISE EXCEPTION 'backfill_not_pending'; END IF;
    UPDATE public.time_backfill_requests SET status = 'withdrawn', reviewed_at = now() WHERE id = bf.id;

  ELSE -- time_backfill_review
    IF NOT is_parent THEN RAISE EXCEPTION 'parent_required'; END IF;
    IF jsonb_typeof(p_payload->'approve') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'invalid_request'; END IF;
    approve_flag := (p_payload->>'approve')::boolean;
    IF p_payload ? 'ids' AND jsonb_typeof(p_payload->'ids') = 'array' THEN
      SELECT array_agg(v::uuid) INTO b_ids FROM jsonb_array_elements_text(p_payload->'ids') v;
    ELSIF p_payload ? 'id' THEN
      b_ids := ARRAY[(p_payload->>'id')::uuid];
    ELSE
      RAISE EXCEPTION 'invalid_request';
    END IF;
    IF b_ids IS NULL OR array_length(b_ids, 1) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'invalid_request'; END IF;
    FOREACH bf_id IN ARRAY b_ids LOOP
      IF bf_id IS NULL OR bf_id = ANY(seen_tids) THEN RAISE EXCEPTION 'invalid_request'; END IF;
      seen_tids := array_append(seen_tids, bf_id);
      IF approve_flag THEN
        PERFORM private.approve_time_backfill_row(f, bf_id);
      ELSE
        SELECT * INTO bf FROM public.time_backfill_requests WHERE id = bf_id AND family_id = f FOR UPDATE;
        IF bf.id IS NULL THEN RAISE EXCEPTION 'backfill_not_found'; END IF;
        IF bf.status <> 'pending' THEN RAISE EXCEPTION 'backfill_not_pending'; END IF;
        UPDATE public.time_backfill_requests SET status = 'rejected', reviewed_at = now() WHERE id = bf.id;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO private.mutation_requests (family_id, request_id, action, payload_hash)
  VALUES (f, p_request_id, p_action, hash);
  RETURN public.get_dashboard();
END $function$;

REVOKE ALL ON FUNCTION public.play_agreement_mutate(text, jsonb, uuid, text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.play_agreement_mutate(text, jsonb, uuid, text) TO authenticated;

COMMIT;
