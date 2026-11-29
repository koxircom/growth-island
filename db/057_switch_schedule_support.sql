BEGIN;

-- 1) Switch schedule enforcement + parent_free cooldown fix on device_time_* / device_save
CREATE OR REPLACE FUNCTION private.family_mutate_before_test_hold(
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
  f uuid; c uuid; d uuid; n integer; total integer; bal bigint; seq bigint; obj uuid;
  h text; en boolean; console text; bid uuid; wait_until timestamptz; initial_sequence bigint; identity_change boolean;
  zone text; cutoff timestamptz; at_now timestamptz; rem_secs integer;
  b private.switch_binding%rowtype; s private.switch_sessions%rowtype;
  r public.rewards%rowtype; device public.family_devices%rowtype;
  prior private.mutation_requests%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>12000 THEN RAISE EXCEPTION 'invalid_request'; END IF;
  SELECT id, timezone INTO f, zone FROM public.families WHERE owner_id=auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  h:=encode(extensions.digest(((p_payload-'pin') || CASE WHEN p_payload?'pin' THEN '{"pin_change":true}'::jsonb ELSE '{}'::jsonb END)::text,'sha256'),'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action<>p_action OR prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN public.get_dashboard();
  END IF;
  SELECT * INTO b FROM private.switch_binding WHERE singleton FOR UPDATE;

  IF p_action='device_save' AND lower(p_payload->>'id') IS NOT DISTINCT FROM b.device_id::text
     AND jsonb_typeof(p_payload->'active')='boolean' AND p_payload->'active'='false'::jsonb
     AND private.parent_valid(f,p_parent_token) THEN
    IF EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.family_id=f AND NOT o.resolved AND o.command IS NOT NULL) THEN
      RAISE EXCEPTION 'switch_operation_pending';
    END IF;
    IF EXISTS(SELECT 1 FROM private.switch_sessions WHERE family_id=f AND device_id=b.device_id AND state='active') THEN
      RAISE EXCEPTION 'device_time_already_running';
    END IF;
  END IF;

  IF p_action='switch_bind' THEN
    IF NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
    IF jsonb_typeof(p_payload->'device_id') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_payload->'console_id') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_payload->'binding_id') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'invalid_request'; END IF;
    d:=(p_payload->>'device_id')::uuid; bid:=(p_payload->>'binding_id')::uuid; console:=lower(trim(p_payload->>'console_id'));
    IF console !~ '^[0-9a-f]{8}$' THEN RAISE EXCEPTION 'invalid_console_id'; END IF;
    en:=coalesce((p_payload->>'enabled')::boolean,true);
    initial_sequence:=0;
    IF p_payload?'initial_sequence' THEN
      IF jsonb_typeof(p_payload->'initial_sequence') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
      IF (p_payload->>'initial_sequence')::numeric<>trunc((p_payload->>'initial_sequence')::numeric)
         OR (p_payload->>'initial_sequence')::numeric NOT BETWEEN 0 AND 9007199254740991 THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
      initial_sequence:=(p_payload->>'initial_sequence')::bigint;
    END IF;
    IF b.family_id IS NOT NULL AND b.family_id<>f THEN RAISE EXCEPTION 'switch_already_bound'; END IF;
    identity_change:=b.binding_id IS NULL OR b.binding_id IS DISTINCT FROM bid OR b.device_id IS DISTINCT FROM d OR b.console_id IS DISTINCT FROM console OR b.family_id IS DISTINCT FROM f;
    IF identity_change AND EXISTS(SELECT 1 FROM private.switch_binding WHERE singleton IS NULL AND family_id=f) THEN RAISE EXCEPTION 'switch_secondary_bound'; END IF;
    IF EXISTS(SELECT 1 FROM private.switch_sessions WHERE state<>'ended') THEN RAISE EXCEPTION 'switch_busy'; END IF;
    IF identity_change AND EXISTS(SELECT 1 FROM private.switch_operations WHERE NOT resolved) THEN RAISE EXCEPTION 'switch_busy'; END IF;
    SELECT * INTO device FROM public.family_devices WHERE id=d AND family_id=f AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'device_not_found'; END IF;
    IF EXISTS(SELECT 1 FROM private.tv_binding WHERE device_id=d) THEN RAISE EXCEPTION 'switch_already_bound'; END IF;
    IF EXISTS(SELECT 1 FROM public.device_usage_sessions WHERE device_id=d AND status='running') THEN RAISE EXCEPTION 'device_time_already_running'; END IF;
    INSERT INTO private.switch_binding(singleton,family_id,device_id,console_id,binding_id,enabled,next_sequence,status_snapshot,status_checked_at)
    VALUES(true,f,d,console,bid,en,CASE WHEN identity_change THEN greatest(coalesce(b.next_sequence,0),initial_sequence) ELSE coalesce(b.next_sequence,0) END,NULL,NULL)
    ON CONFLICT(singleton) DO UPDATE SET family_id=excluded.family_id,device_id=excluded.device_id,console_id=excluded.console_id,
      binding_id=excluded.binding_id,enabled=excluded.enabled,next_sequence=excluded.next_sequence,status_snapshot=NULL,status_checked_at=NULL;
    INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,p_action,h);
    INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),p_action,d);
    RETURN public.get_dashboard();
  END IF;

  IF p_action='redeem' THEN
    c:=(p_payload->>'child_id')::uuid;
    SELECT * INTO r FROM public.rewards WHERE id=(p_payload->>'reward_id')::uuid AND family_id=f AND active AND (child_id IS NULL OR child_id=c);
    IF r.id IS NULL THEN RETURN private.family_mutate_before_switch(p_action,p_payload,p_request_id,p_parent_token); END IF;
    IF r.kind<>'device_time' THEN RETURN private.family_mutate_before_switch(p_action,p_payload,p_request_id,p_parent_token); END IF;
    IF b.family_id IS DISTINCT FROM f OR b.device_id IS DISTINCT FROM r.device_id THEN
      RETURN private.family_mutate_before_switch(p_action,p_payload,p_request_id,p_parent_token);
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.children WHERE id=c AND family_id=f) THEN RAISE EXCEPTION 'child_not_found'; END IF;
    SELECT * INTO device FROM public.family_devices WHERE id=r.device_id AND family_id=f AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;
    SELECT coalesce(sum(amount),0) INTO bal FROM public.star_ledger WHERE family_id=f AND child_id=c;
    IF bal<r.cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;
    INSERT INTO public.redemptions(family_id,child_id,reward_id,reward_name,cost,kind,device_id,device_name,duration_seconds,status,reviewed_at,request_id)
      VALUES(f,c,r.id,r.name,r.cost,r.kind,r.device_id,device.name,r.duration_seconds,'approved',clock_timestamp(),p_request_id) RETURNING id INTO obj;
    INSERT INTO public.star_ledger(family_id,child_id,amount,source_type,source_id) VALUES(f,c,-r.cost,'redemption',obj);
    INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(f,c,r.device_id,r.duration_seconds,'grant',obj);
    INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,p_action,h);
    INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'switch_redemption_auto_credit',obj);
    RETURN public.get_dashboard();
  END IF;

  IF p_action NOT IN ('device_time_start','device_time_extend','device_time_stop') THEN
    RETURN private.family_mutate_before_switch(p_action,p_payload,p_request_id,p_parent_token);
  END IF;

  IF p_action='device_time_start' THEN
    d:=(p_payload->>'device_id')::uuid;
  ELSE
    SELECT * INTO s FROM private.switch_sessions WHERE id=(p_payload->>'id')::uuid AND family_id=f FOR UPDATE;
    IF FOUND THEN d:=s.device_id; END IF;
  END IF;
  IF b.family_id IS NULL OR b.family_id<>f OR d IS DISTINCT FROM b.device_id THEN
    RETURN private.family_mutate_before_switch(p_action,p_payload,p_request_id,p_parent_token);
  END IF;
  IF p_action='device_time_start' THEN
    IF p_payload ? 'binding_id' THEN
      IF jsonb_typeof(p_payload->'binding_id') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
      SELECT * INTO b FROM private.switch_binding WHERE binding_id=(p_payload->>'binding_id')::uuid AND family_id=f AND device_id=d AND enabled FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
    ELSIF (SELECT count(*) FROM private.switch_binding WHERE family_id=f AND device_id=d AND enabled)>1 THEN
      RAISE EXCEPTION 'switch_selection_required';
    END IF;
  ELSE
    SELECT * INTO b FROM private.switch_binding WHERE binding_id=s.binding_id AND family_id=f AND device_id=d AND enabled FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
  END IF;
  IF p_action<>'device_time_stop' THEN
    IF jsonb_typeof(p_payload->'seconds') IS DISTINCT FROM 'number'
       OR (p_payload->>'seconds')::numeric<>trunc((p_payload->>'seconds')::numeric)
       OR (p_payload->>'seconds')::numeric NOT BETWEEN 1 AND 10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
    n:=(p_payload->>'seconds')::integer;
  END IF;

  IF p_action='device_time_start' THEN
    c:=(p_payload->>'child_id')::uuid;
    IF NOT EXISTS(SELECT 1 FROM public.children WHERE id=c AND family_id=f) THEN RAISE EXCEPTION 'child_not_found'; END IF;
    SELECT * INTO device FROM public.family_devices WHERE id=d AND family_id=f AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;
    IF coalesce(device.schedule_enabled,false) THEN
      at_now:=clock_timestamp();
      cutoff:=private.device_window_end(device.schedules,zone,at_now);
      IF cutoff IS NULL THEN RAISE EXCEPTION 'device_outside_allowed_time'; END IF;
      IF at_now+n*interval '1 second'>cutoff THEN RAISE EXCEPTION 'device_time_exceeds_window'; END IF;
    END IF;
    PERFORM private.switch_assert_ready(f,b.binding_id);
    SELECT max(ended_at+device.cooldown_seconds*interval '1 second') INTO wait_until
    FROM private.switch_sessions
    WHERE binding_id=b.binding_id AND state='ended' AND NOT coalesce(parent_free,false);
    IF wait_until>clock_timestamp() THEN RAISE EXCEPTION 'device_time_cooldown'; END IF;
    IF EXISTS(SELECT 1 FROM private.switch_sessions WHERE binding_id=b.binding_id AND state<>'ended') THEN RAISE EXCEPTION 'switch_busy'; END IF;
    SELECT coalesce(sum(seconds_delta),0) INTO bal FROM public.device_time_ledger WHERE family_id=f AND child_id=c AND device_id=d;
    IF bal<n THEN RAISE EXCEPTION 'insufficient_device_time'; END IF;
    UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
    INSERT INTO private.switch_sessions(id,family_id,child_id,device_id,binding_id,state) VALUES(gen_random_uuid(),f,c,d,b.binding_id,'pending') RETURNING id INTO obj;
    INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
      VALUES(p_request_id,obj,f,'start',n,n,seq,b.console_id,b.binding_id,p_payload);
    INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(f,c,d,-n,'reserve',p_request_id);
  ELSIF p_action='device_time_extend' THEN
    IF s.id IS NULL OR s.state<>'active' THEN RAISE EXCEPTION 'switch_not_active'; END IF;
    IF EXISTS(SELECT 1 FROM private.switch_operations WHERE usage_id=s.id AND NOT resolved) THEN RAISE EXCEPTION 'switch_operation_pending'; END IF;
    SELECT * INTO device FROM public.family_devices WHERE id=s.device_id AND family_id=f AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;
    IF coalesce(device.schedule_enabled,false) THEN
      at_now:=clock_timestamp();
      cutoff:=private.device_window_end(device.schedules,zone,at_now);
      IF cutoff IS NULL THEN RAISE EXCEPTION 'device_outside_allowed_time'; END IF;
      rem_secs:=greatest(0,s.granted_seconds-coalesce(s.consumed_seconds,0));
      IF s.remote IS NOT NULL AND (s.remote->>'remaining_seconds') ~ '^[0-9]+$' THEN
        rem_secs:=greatest(0,least(10800,(s.remote->>'remaining_seconds')::integer));
      END IF;
      IF at_now+(rem_secs+n)*interval '1 second'>cutoff THEN RAISE EXCEPTION 'device_time_exceeds_window'; END IF;
    END IF;
    PERFORM private.switch_assert_ready(f,b.binding_id);
    total:=s.granted_seconds+n;
    IF total>10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
    SELECT coalesce(sum(seconds_delta),0) INTO bal FROM public.device_time_ledger WHERE family_id=f AND child_id=s.child_id AND device_id=s.device_id;
    IF bal<n THEN RAISE EXCEPTION 'insufficient_device_time'; END IF;
    UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
    INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
      VALUES(p_request_id,s.id,f,'extend',n,total,seq,b.console_id,b.binding_id,p_payload);
    INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(f,s.child_id,s.device_id,-n,'reserve',p_request_id);
  ELSIF p_action='device_time_stop' THEN
    IF s.id IS NULL OR s.state<>'active' THEN RAISE EXCEPTION 'switch_not_active'; END IF;
    IF EXISTS(SELECT 1 FROM private.switch_operations WHERE usage_id=s.id AND NOT resolved) THEN RAISE EXCEPTION 'switch_operation_pending'; END IF;
    UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
    INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
      VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,p_payload);
  END IF;
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,p_action,h);
  INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),p_action,coalesce(obj,s.id));
  RETURN public.get_dashboard();
END $function$;

-- 2) Play agreement mutations: schedule checks + play_switch_extend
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
  sw_cutoff timestamptz;
  sw_s private.switch_sessions%rowtype;
  sw_total integer;
  sw_rem integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id, timezone INTO f, tz FROM public.families WHERE owner_id = auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_action NOT IN ('play_timer_start','play_timer_finish_batch','play_rates_save','time_backfill_submit','time_backfill_withdraw','time_backfill_review','play_switch_extend')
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
        IF coalesce(dev.schedule_enabled, false) THEN
          sw_cutoff := private.device_window_end(dev.schedules, tz, action_now);
          IF sw_cutoff IS NULL THEN RAISE EXCEPTION 'device_outside_allowed_time'; END IF;
          IF action_now + req_secs * interval '1 second' > sw_cutoff THEN RAISE EXCEPTION 'device_time_exceeds_window'; END IF;
        END IF;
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
        IF rate.device_id IS NOT NULL THEN
          SELECT * INTO dev FROM public.family_devices WHERE id = rate.device_id AND family_id = f;
          IF FOUND AND coalesce(dev.schedule_enabled, false)
             AND NOT EXISTS (SELECT 1 FROM private.tv_binding WHERE family_id = f AND device_id = dev.id) THEN
            sw_cutoff := private.device_window_end(dev.schedules, tz, action_now);
            IF sw_cutoff IS NULL THEN RAISE EXCEPTION 'device_outside_allowed_time'; END IF;
            IF action_now + req_secs * interval '1 second' > sw_cutoff THEN RAISE EXCEPTION 'device_time_exceeds_window'; END IF;
          END IF;
        END IF;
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

  ELSIF p_action = 'play_switch_extend' THEN
    IF nullif(p_payload->>'id', '') IS NULL OR nullif(p_payload->>'child_id', '') IS NULL THEN
      RAISE EXCEPTION 'invalid_request';
    END IF;
    sw_session_id := (p_payload->>'id')::uuid;
    cid := (p_payload->>'child_id')::uuid;
    PERFORM private.child_spending_guard(f, cid, p_parent_token);
    SELECT * INTO sw_s FROM private.switch_sessions WHERE id = sw_session_id AND family_id = f FOR UPDATE;
    IF NOT FOUND OR sw_s.state <> 'active' THEN RAISE EXCEPTION 'switch_not_active'; END IF;
    IF coalesce(sw_s.parent_free, false) OR sw_s.child_id IS DISTINCT FROM cid THEN RAISE EXCEPTION 'switch_busy'; END IF;
    IF EXISTS (SELECT 1 FROM private.switch_operations WHERE usage_id = sw_s.id AND NOT resolved) THEN
      RAISE EXCEPTION 'switch_operation_pending';
    END IF;
    SELECT * INTO sw_b FROM private.switch_binding WHERE binding_id = sw_s.binding_id AND family_id = f AND enabled FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
    SELECT * INTO dev FROM public.family_devices WHERE id = sw_s.device_id AND family_id = f AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;

    SELECT * INTO rate FROM public.play_agreement_rates WHERE family_id = f AND activity_type = 'switch';
    denom := rate.unit_minutes::bigint * 60;
    req_secs := (p_payload->>'target_seconds')::integer;
    IF req_secs IS NULL OR req_secs < 60 OR req_secs > 10800 THEN RAISE EXCEPTION 'invalid_play_duration'; END IF;
    sw_total := sw_s.granted_seconds + req_secs;
    IF sw_total > 10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;

    IF coalesce(dev.schedule_enabled, false) THEN
      sw_cutoff := private.device_window_end(dev.schedules, tz, action_now);
      IF sw_cutoff IS NULL THEN RAISE EXCEPTION 'device_outside_allowed_time'; END IF;
      sw_rem := greatest(0, sw_s.granted_seconds - coalesce(sw_s.consumed_seconds, 0));
      IF sw_s.remote IS NOT NULL AND (sw_s.remote->>'remaining_seconds') ~ '^[0-9]+$' THEN
        sw_rem := greatest(0, least(10800, (sw_s.remote->>'remaining_seconds')::integer));
      END IF;
      IF action_now + (sw_rem + req_secs) * interval '1 second' > sw_cutoff THEN RAISE EXCEPTION 'device_time_exceeds_window'; END IF;
    END IF;

    PERFORM private.switch_assert_ready(f, sw_b.binding_id);

    SELECT greatest(0, coalesce(sum(seconds_delta), 0))::integer INTO avail_secs
    FROM public.device_time_ledger
    WHERE family_id = f AND child_id = cid AND device_id = sw_s.device_id;
    inv_used := least(avail_secs, req_secs);
    shortfall := req_secs - inv_used;
    stars_cost := CASE WHEN shortfall > 0 THEN ((shortfall::bigint * rate.stars_per_unit + denom - 1) / denom)::integer ELSE 0 END;

    IF shortfall > 0 THEN
      SELECT coalesce(sum(amount), 0) INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = cid;
      IF bal < stars_cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;
      INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
      VALUES (f, cid, -stars_cost, 'timer_spend', p_request_id);
      INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
      VALUES (f, cid, sw_s.device_id, shortfall, 'grant', p_request_id);
    END IF;
    INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
    VALUES (f, cid, sw_s.device_id, -req_secs, 'reserve', p_request_id);

    UPDATE private.switch_binding SET next_sequence = next_sequence + 1 WHERE binding_id = sw_b.binding_id RETURNING next_sequence INTO sw_seq;
    INSERT INTO private.switch_operations (request_id, usage_id, family_id, action, seconds_delta, total_seconds, sequence, console_id, binding_id, payload)
    VALUES (
      p_request_id, sw_s.id, f, 'extend', req_secs, sw_total, sw_seq, sw_b.console_id, sw_b.binding_id,
      jsonb_build_object(
        'child_id', cid,
        'device_id', sw_s.device_id,
        'binding_id', sw_b.binding_id,
        'seconds', req_secs,
        'from_play_agreement', true,
        'stars_charged', stars_cost,
        'inventory_seconds_used', inv_used
      )
    );
    INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
    VALUES (f, auth.uid(), 'device_time_extend', sw_s.id);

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

-- 3) Parent free-pass open bypasses child schedule
CREATE OR REPLACE FUNCTION public.parent_switch_open(
  p_parent_token text,
  p_binding_id uuid,
  p_seconds integer,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid; h text; seq bigint; obj uuid;
  prior private.mutation_requests%rowtype;
  b private.switch_binding%rowtype;
  device public.family_devices%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f:=private.owned_family();
  IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'invalid_request_id'; END IF;
  IF p_seconds IS NULL OR p_seconds < 60 OR p_seconds > 10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
  PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
  h:=encode(extensions.digest(jsonb_build_object('binding_id',p_binding_id,'seconds',p_seconds)::text,'sha256'),'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action<>'parent_switch_open' OR prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN public.get_switch_operations(p_parent_token);
  END IF;
  SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding_id AND family_id=f FOR UPDATE;
  IF NOT FOUND OR NOT b.enabled THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
  SELECT * INTO device FROM public.family_devices WHERE id=b.device_id AND family_id=f AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;
  PERFORM private.switch_assert_ready(f,b.binding_id);
  IF b.status_checked_at IS NOT NULL AND b.status_checked_at >= clock_timestamp()-interval '15 seconds' THEN
    IF coalesce(b.status_snapshot->>'native_verified','false') IS DISTINCT FROM 'true'
       OR coalesce(b.status_snapshot->>'session_state','unknown') IN ('unknown','sleeping') THEN
      RAISE EXCEPTION 'switch_native_unverified';
    END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM private.switch_sessions WHERE binding_id=b.binding_id AND state<>'ended') THEN RAISE EXCEPTION 'switch_busy'; END IF;
  UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
  INSERT INTO private.switch_sessions(id,family_id,child_id,device_id,binding_id,state,parent_free)
    VALUES(gen_random_uuid(),f,NULL,b.device_id,b.binding_id,'pending',true) RETURNING id INTO obj;
  INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,obj,f,'start',p_seconds,p_seconds,seq,b.console_id,b.binding_id,jsonb_build_object('parent_free',true,'binding_id',b.binding_id,'seconds',p_seconds));
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_open',h);
  INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_open',obj);
  RETURN public.get_switch_operations(p_parent_token);
END $function$;

REVOKE ALL ON FUNCTION public.parent_switch_open(text,uuid,integer,uuid) FROM PUBLIC,anon,growth_app;
GRANT EXECUTE ON FUNCTION public.parent_switch_open(text,uuid,integer,uuid) TO authenticated;

-- 4) Parent free-pass extend on an active parent_free session
CREATE OR REPLACE FUNCTION public.parent_switch_extend(
  p_parent_token text,
  p_binding_id uuid,
  p_seconds integer,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid; h text; seq bigint; total integer;
  prior private.mutation_requests%rowtype;
  b private.switch_binding%rowtype;
  s private.switch_sessions%rowtype;
  device public.family_devices%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f:=private.owned_family();
  IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'invalid_request_id'; END IF;
  IF p_seconds IS NULL OR p_seconds < 60 OR p_seconds > 10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
  PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
  h:=encode(extensions.digest(jsonb_build_object('binding_id',p_binding_id,'seconds',p_seconds)::text,'sha256'),'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action<>'parent_switch_extend' OR prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN public.get_switch_operations(p_parent_token);
  END IF;
  SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding_id AND family_id=f FOR UPDATE;
  IF NOT FOUND OR NOT b.enabled THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
  SELECT * INTO device FROM public.family_devices WHERE id=b.device_id AND family_id=f AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;
  SELECT * INTO s FROM private.switch_sessions WHERE binding_id=b.binding_id AND family_id=f AND state='active' ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'switch_not_active'; END IF;
  IF NOT coalesce(s.parent_free,false) THEN RAISE EXCEPTION 'switch_busy'; END IF;
  IF EXISTS(SELECT 1 FROM private.switch_operations WHERE usage_id=s.id AND NOT resolved) THEN RAISE EXCEPTION 'switch_operation_pending'; END IF;
  PERFORM private.switch_assert_ready(f,b.binding_id);
  IF b.status_checked_at IS NOT NULL AND b.status_checked_at >= clock_timestamp()-interval '15 seconds' THEN
    IF coalesce(b.status_snapshot->>'native_verified','false') IS DISTINCT FROM 'true'
       OR coalesce(b.status_snapshot->>'session_state','unknown') IN ('unknown','sleeping') THEN
      RAISE EXCEPTION 'switch_native_unverified';
    END IF;
  END IF;
  total := s.granted_seconds + p_seconds;
  IF total > 10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
  UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
  INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,s.id,f,'extend',p_seconds,total,seq,b.console_id,b.binding_id,jsonb_build_object('parent_free',true,'binding_id',b.binding_id,'seconds',p_seconds,'id',s.id));
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_extend',h);
  INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_extend',s.id);
  RETURN public.get_switch_operations(p_parent_token);
END $function$;

REVOKE ALL ON FUNCTION public.parent_switch_extend(text,uuid,integer,uuid) FROM PUBLIC,anon,growth_app;
GRANT EXECUTE ON FUNCTION public.parent_switch_extend(text,uuid,integer,uuid) TO authenticated;

-- 5) Allow worker dispatch when schedule_enabled=true
CREATE OR REPLACE FUNCTION private.switch_assert_send_ready(p_family uuid, p_binding uuid, p_console text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE b private.switch_binding%rowtype;
BEGIN
  IF EXISTS(SELECT 1 FROM private.switch_worker_binding WHERE login_role=session_user::name) THEN
    PERFORM private.switch_assert_worker_binding(p_binding);
  END IF;
  SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding;
  IF NOT FOUND OR b.family_id IS DISTINCT FROM p_family OR NOT b.enabled
     OR b.binding_id IS DISTINCT FROM p_binding OR b.console_id IS DISTINCT FROM p_console
     OR NOT EXISTS(SELECT 1 FROM public.family_devices device WHERE device.id=b.device_id AND device.family_id=b.family_id AND device.active)
     OR b.status_checked_at IS NULL OR b.status_checked_at < clock_timestamp()-interval '15 seconds'
     OR jsonb_typeof(b.status_snapshot) IS DISTINCT FROM 'object'
     OR b.status_snapshot->>'v' IS DISTINCT FROM '1'
     OR b.status_snapshot->>'console_id' IS DISTINCT FROM b.console_id
     OR b.status_snapshot->>'binding_id' IS DISTINCT FROM b.binding_id::text
     OR b.status_snapshot->>'clock_trusted' IS DISTINCT FROM 'true'
     OR b.status_snapshot->>'native_verified' IS DISTINCT FROM 'true'
     OR coalesce(b.status_snapshot->>'session_state','unknown')='unknown'
     OR coalesce(b.status_snapshot->>'session_state','unknown')='sleeping'
     OR coalesce(b.status_snapshot->>'source_enabled','true') IS DISTINCT FROM 'true'
     OR coalesce(b.status_snapshot->>'read_only','false') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'switch_not_ready';
  END IF;
END $function$;

-- 6) Enforce schedule window at dispatch time for child start/extend; keep stop and parent_free exempt
CREATE OR REPLACE FUNCTION private.switch_assert_command_ready(
  p_family uuid,
  p_binding uuid,
  p_console text,
  p_action text,
  p_usage_id uuid,
  p_sequence bigint,
  p_boot_id text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  b private.switch_binding%rowtype;
  s private.switch_sessions%rowtype;
  dev public.family_devices%rowtype;
  zone text;
  state text;
  session_id_text text;
  snapshot_sequence bigint;
BEGIN
  PERFORM private.switch_assert_worker_binding(p_binding);
  PERFORM private.switch_assert_send_ready(p_family,p_binding,p_console);
  SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding;
  IF NOT FOUND THEN RAISE EXCEPTION 'switch_binding_required'; END IF;
  SELECT * INTO s FROM private.switch_sessions current_session
  WHERE current_session.id=p_usage_id
    AND current_session.family_id=p_family
    AND current_session.binding_id=p_binding;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'switch_binding_required';
  END IF;
  IF p_action IN ('start','extend') AND NOT coalesce(s.parent_free,false) THEN
    SELECT * INTO dev FROM public.family_devices WHERE id=b.device_id AND family_id=p_family;
    IF coalesce(dev.schedule_enabled,false) THEN
      SELECT timezone INTO zone FROM public.families WHERE id=p_family;
      IF private.device_window_end(dev.schedules,zone,clock_timestamp()) IS NULL THEN
        RAISE EXCEPTION 'switch_not_ready';
      END IF;
    END IF;
  END IF;
  state:=b.status_snapshot->>'session_state';
  session_id_text:=coalesce(b.status_snapshot->>'session_id','');
  snapshot_sequence:=(b.status_snapshot->>'sequence')::bigint;
  IF b.status_snapshot->>'boot_id' IS DISTINCT FROM p_boot_id
     OR snapshot_sequence IS DISTINCT FROM p_sequence-1
     OR (p_action='start' AND NOT (
       (state='none' AND session_id_text='') OR
       (state IN ('ended','exhausted') AND EXISTS(SELECT 1 FROM private.switch_sessions previous
         WHERE previous.id::text=session_id_text AND previous.family_id=p_family
           AND previous.device_id=b.device_id AND previous.binding_id=p_binding AND previous.state='ended'))
       OR (state IN ('ended','exhausted') AND EXISTS(
         SELECT 1 FROM private.switch_test_hold t
         WHERE t.request_id::text=session_id_text AND t.family_id=p_family
           AND t.device_id=b.device_id AND t.binding_id=p_binding AND t.console_id=p_console
           AND t.phase='resolved' AND t.terminal_wire IS NOT NULL
           AND t.sequence<=snapshot_sequence
           AND t.terminal_state->>'session_state' IN ('ended','exhausted')
           AND t.terminal_state->>'session_id'=session_id_text
           AND t.terminal_state->>'boot_id'=p_boot_id
           AND (t.terminal_state->>'sample_sequence')::bigint <= (b.status_snapshot->>'sample_sequence')::bigint
       ))
     ))
     OR (p_action IN ('extend','stop') AND (
       state IS NULL OR state NOT IN ('playing','exhausted','ended')
       OR session_id_text IS DISTINCT FROM p_usage_id::text
     )) THEN
    RAISE EXCEPTION 'switch_not_ready';
  END IF;
END $function$;

-- 7) Fast receipt confirmation: retry claiming unresolved operations every 2s for first 6 attempts,
-- then fall back to 15s (preserving existing worker EXECUTE grants — do NOT REVOKE ALL).
CREATE OR REPLACE FUNCTION public.switch_claim_operation_for(p_binding_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE o private.switch_operations%rowtype;
BEGIN
  IF p_binding_id IS NULL THEN RAISE EXCEPTION 'switch_binding_required'; END IF;
  PERFORM private.switch_assert_worker_binding(p_binding_id);
  SELECT * INTO o FROM private.switch_operations
  WHERE binding_id=p_binding_id AND NOT resolved AND next_attempt_at<=clock_timestamp()
  ORDER BY next_attempt_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE private.switch_operations
  SET attempts=attempts+1,
      next_attempt_at=clock_timestamp()+CASE WHEN o.attempts<6 THEN interval '2 seconds' ELSE interval '15 seconds' END
  WHERE request_id=o.request_id AND binding_id=p_binding_id;
  RETURN jsonb_build_object(
    'request_id',o.request_id,
    'usage_id',o.usage_id,
    'action',o.action,
    'seconds',o.seconds_delta,
    'total_seconds',o.total_seconds,
    'sequence',o.sequence,
    'console_id',o.console_id,
    'binding_id',o.binding_id,
    'command',o.command,
    'command_hash',o.command_hash
  );
END $function$;

COMMIT;
