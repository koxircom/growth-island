BEGIN;

-- 1) Unified automatic star -> device-time exchange helper (zero rounding loss: any surplus
-- above shortfall stays in the child's device_time_ledger balance).
CREATE OR REPLACE FUNCTION private.auto_exchange_device_time(
  p_family_id uuid,
  p_child_id uuid,
  p_device_id uuid,
  p_needed_seconds integer,
  p_source_id uuid
)
RETURNS TABLE(stars_charged integer, grant_seconds integer, inventory_used integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  avail_secs integer;
  shortfall integer;
  v_stars_per_unit integer;
  v_unit_secs bigint;
  v_stars integer;
  v_grant integer;
  star_bal bigint;
BEGIN
  IF p_needed_seconds IS NULL OR p_needed_seconds < 1 OR p_needed_seconds > 10800 THEN
    RAISE EXCEPTION 'invalid_device_duration';
  END IF;

  SELECT greatest(0, coalesce(sum(seconds_delta), 0))::integer INTO avail_secs
  FROM public.device_time_ledger
  WHERE family_id = p_family_id AND child_id = p_child_id AND device_id = p_device_id;

  IF avail_secs >= p_needed_seconds THEN
    stars_charged := 0;
    grant_seconds := 0;
    inventory_used := p_needed_seconds;
    RETURN NEXT;
    RETURN;
  END IF;

  shortfall := p_needed_seconds - avail_secs;
  PERFORM private.ensure_play_agreement_rates(p_family_id);

  -- 1. Match play_agreement_rates directly linked to device_id
  SELECT r.stars_per_unit, r.unit_minutes::bigint * 60
  INTO v_stars_per_unit, v_unit_secs
  FROM public.play_agreement_rates r
  WHERE r.family_id = p_family_id AND r.device_id = p_device_id
  ORDER BY r.sort_order
  LIMIT 1;

  -- 2. Fallback to active device_time reward for this device/child
  IF v_stars_per_unit IS NULL OR v_unit_secs IS NULL THEN
    SELECT rw.cost, rw.duration_seconds::bigint
    INTO v_stars_per_unit, v_unit_secs
    FROM public.rewards rw
    WHERE rw.family_id = p_family_id
      AND rw.active
      AND rw.kind = 'device_time'
      AND rw.device_id = p_device_id
      AND (rw.child_id IS NULL OR rw.child_id = p_child_id)
    ORDER BY (rw.child_id IS NULL), rw.duration_seconds ASC, rw.cost ASC
    LIMIT 1;
  END IF;

  -- 3. Fallback by hardware binding role
  IF v_stars_per_unit IS NULL OR v_unit_secs IS NULL THEN
    IF EXISTS (SELECT 1 FROM private.switch_binding sb WHERE sb.family_id = p_family_id AND sb.device_id = p_device_id) THEN
      SELECT r.stars_per_unit, r.unit_minutes::bigint * 60
      INTO v_stars_per_unit, v_unit_secs
      FROM public.play_agreement_rates r
      WHERE r.family_id = p_family_id AND r.activity_type = 'switch'
      LIMIT 1;
    ELSIF EXISTS (SELECT 1 FROM private.tv_binding tb WHERE tb.family_id = p_family_id AND tb.device_id = p_device_id) THEN
      SELECT r.stars_per_unit, r.unit_minutes::bigint * 60
      INTO v_stars_per_unit, v_unit_secs
      FROM public.play_agreement_rates r
      WHERE r.family_id = p_family_id AND r.activity_type = 'tv'
      LIMIT 1;
    END IF;
  END IF;

  IF v_stars_per_unit IS NULL OR v_stars_per_unit <= 0 OR v_unit_secs IS NULL OR v_unit_secs <= 0 THEN
    RAISE EXCEPTION 'insufficient_device_time';
  END IF;

  v_stars := ((shortfall::bigint * v_stars_per_unit + v_unit_secs - 1) / v_unit_secs)::integer;
  v_grant := greatest(shortfall, ((v_stars::bigint * v_unit_secs) / v_stars_per_unit)::integer);

  SELECT coalesce(sum(l.amount), 0) INTO star_bal
  FROM public.star_ledger l
  WHERE l.family_id = p_family_id AND l.child_id = p_child_id;

  IF star_bal < v_stars THEN
    RAISE EXCEPTION 'insufficient_stars';
  END IF;

  INSERT INTO public.star_ledger(family_id, child_id, amount, source_type, source_id)
  VALUES (p_family_id, p_child_id, -v_stars, 'timer_spend', p_source_id);

  INSERT INTO public.device_time_ledger(family_id, child_id, device_id, seconds_delta, source_type, source_id)
  VALUES (p_family_id, p_child_id, p_device_id, v_grant, 'grant', p_source_id);

  stars_charged := v_stars;
  grant_seconds := v_grant;
  inventory_used := avail_secs;
  RETURN NEXT;
END
$function$;

REVOKE ALL ON FUNCTION private.auto_exchange_device_time(uuid,uuid,uuid,integer,uuid) FROM PUBLIC, anon, authenticated, growth_app;

-- 2) Wire auto-exchange into Switch device_time_start & device_time_extend
CREATE OR REPLACE FUNCTION private.family_mutate_before_test_hold(p_action text, p_payload jsonb, p_request_id uuid, p_parent_token text DEFAULT NULL::text)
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
    WHERE binding_id=b.binding_id
      AND state='ended'
      AND NOT coalesce(parent_free,false)
      AND granted_seconds>0
      AND coalesce(remote->>'phase','') NOT IN ('rejected','expired','cancelled_unsent');
    IF wait_until>clock_timestamp() THEN RAISE EXCEPTION 'device_time_cooldown'; END IF;
    IF EXISTS(SELECT 1 FROM private.switch_sessions WHERE binding_id=b.binding_id AND state<>'ended') THEN RAISE EXCEPTION 'switch_busy'; END IF;
    SELECT coalesce(sum(seconds_delta),0) INTO bal FROM public.device_time_ledger WHERE family_id=f AND child_id=c AND device_id=d;
    IF bal<n THEN
      PERFORM private.auto_exchange_device_time(f,c,d,n,p_request_id);
      SELECT coalesce(sum(seconds_delta),0) INTO bal FROM public.device_time_ledger WHERE family_id=f AND child_id=c AND device_id=d;
      IF bal<n THEN RAISE EXCEPTION 'insufficient_device_time'; END IF;
    END IF;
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
    IF bal<n THEN
      PERFORM private.auto_exchange_device_time(f,s.child_id,s.device_id,n,p_request_id);
      SELECT coalesce(sum(seconds_delta),0) INTO bal FROM public.device_time_ledger WHERE family_id=f AND child_id=s.child_id AND device_id=s.device_id;
      IF bal<n THEN RAISE EXCEPTION 'insufficient_device_time'; END IF;
    END IF;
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

-- 3) Wire auto-exchange into TV device_time_start & device_time_extend
CREATE OR REPLACE FUNCTION private.family_mutate_before_wallet_policy(p_action text, p_payload jsonb, p_request_id uuid, p_parent_token text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f uuid; b private.tv_binding%rowtype;s private.tv_sessions%rowtype;o private.tv_operations%rowtype;d uuid;c uuid;n integer;u uuid;bal bigint;hash text;prev private.mutation_requests%rowtype;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
 SELECT id INTO f FROM public.families WHERE owner_id=auth.uid() FOR UPDATE;
 IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
 IF p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>12000 THEN RAISE EXCEPTION 'invalid_request'; END IF;
 hash:=encode(extensions.digest(((p_payload-'pin') || CASE WHEN p_payload?'pin' THEN '{"pin_change":true}'::jsonb ELSE '{}'::jsonb END)::text,'sha256'),'hex');
 SELECT * INTO prev FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
 IF FOUND THEN
  IF prev.action<>p_action OR prev.payload_hash<>hash THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN public.get_dashboard();
 END IF;
 SELECT * INTO b FROM private.tv_binding WHERE singleton FOR UPDATE;
 IF p_action='tv_bind' THEN
  IF NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  IF EXISTS(SELECT 1 FROM private.tv_sessions WHERE state<>'ended') THEN RAISE EXCEPTION 'tv_busy'; END IF;
  IF b.family_id IS NOT NULL AND b.family_id<>f THEN RAISE EXCEPTION 'tv_already_bound'; END IF;
  d:=(p_payload->>'device_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.family_devices WHERE id=d AND family_id=f AND active) THEN RAISE EXCEPTION 'device_not_found'; END IF;
  IF EXISTS(SELECT 1 FROM public.device_usage_sessions WHERE device_id=d AND status='running') THEN RAISE EXCEPTION 'device_time_already_running'; END IF;
  INSERT INTO private.tv_binding(singleton,family_id,device_id) VALUES(true,f,d) ON CONFLICT(singleton) DO UPDATE SET device_id=excluded.device_id;
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,p_action,hash);
  INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),p_action,d);
  RETURN public.get_dashboard();
 END IF;
 IF p_action='tv_config_save' THEN
  IF NOT private.parent_valid(f,p_parent_token) OR b.family_id IS DISTINCT FROM f THEN RAISE EXCEPTION 'parent_required'; END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_payload->'config') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_request'; END IF;
  IF b.config IS NULL THEN RAISE EXCEPTION 'tv_config_not_loaded'; END IF;
  IF jsonb_typeof(p_payload#>'{config,manual_block}') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(p_payload#>'{config,schedules}') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_payload#>'{config,workday}') IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_payload#>'{config,weekend}') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_tv_config'; END IF;
  SELECT * INTO o FROM private.tv_operations WHERE request_id=p_request_id;
  IF FOUND THEN
   IF o.family_id<>f OR o.action<>'config' OR o.payload->'config' IS DISTINCT FROM p_payload->'config' THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
   RETURN public.get_dashboard();
  END IF;
  IF EXISTS(SELECT 1 FROM private.tv_operations WHERE action='config' AND NOT resolved) THEN RAISE EXCEPTION 'tv_config_pending'; END IF;
  IF (p_payload->>'revision')::bigint IS DISTINCT FROM b.revision THEN RAISE EXCEPTION 'tv_revision_conflict'; END IF;
  n:=b.revision;
  INSERT INTO private.tv_operations(request_id,family_id,action,payload) VALUES(p_request_id,f,'config',jsonb_build_object('request_id',p_request_id,'revision',n,'config',p_payload->'config'));
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,p_action,hash);
  INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),p_action,b.device_id);
  RETURN public.get_dashboard();
 END IF;
 IF p_action='device_time_start' THEN d:=(p_payload->>'device_id')::uuid;
 ELSIF p_action IN ('device_time_extend','device_time_stop') THEN
  SELECT * INTO s FROM private.tv_sessions WHERE id=(p_payload->>'id')::uuid AND family_id=f FOR UPDATE; d:=s.device_id;
 END IF;
 IF d IS NULL OR d IS DISTINCT FROM b.device_id OR b.family_id<>f OR p_action NOT IN ('device_time_start','device_time_extend','device_time_stop') THEN
  RETURN private.family_mutate_before_tv(p_action,p_payload,p_request_id,p_parent_token);
 END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'invalid_request'; END IF;
 SELECT * INTO o FROM private.tv_operations WHERE request_id=p_request_id;
 IF FOUND THEN
  IF o.family_id<>f OR o.payload IS DISTINCT FROM p_payload OR o.action<>replace(p_action,'device_time_','') THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN public.get_dashboard();
 END IF;
 IF p_action<>'device_time_stop' THEN
  IF jsonb_typeof(p_payload->'seconds') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
  IF (p_payload->>'seconds')::numeric<>trunc((p_payload->>'seconds')::numeric) OR (p_payload->>'seconds')::numeric NOT BETWEEN 1 AND 10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
 END IF;
 n:=CASE WHEN p_action='device_time_stop' THEN 0 ELSE (p_payload->>'seconds')::numeric::integer END;
 IF n IS NULL OR (p_action<>'device_time_stop' AND n NOT BETWEEN 1 AND 10800) THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
 IF p_action='device_time_start' THEN
  c:=(p_payload->>'child_id')::uuid;u:=gen_random_uuid();
  IF NOT EXISTS(SELECT 1 FROM public.children WHERE id=c AND family_id=f) THEN RAISE EXCEPTION 'child_not_found'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.family_devices WHERE id=d AND family_id=f AND active) THEN RAISE EXCEPTION 'device_not_found'; END IF;
  INSERT INTO private.tv_sessions(id,family_id,child_id,device_id,state) VALUES(u,f,c,d,'pending');
 ELSE
  IF s.state<>'active' THEN RAISE EXCEPTION 'tv_not_active'; END IF;
  IF p_action='device_time_extend' AND NOT EXISTS(SELECT 1 FROM public.family_devices WHERE id=s.device_id AND family_id=f AND active) THEN RAISE EXCEPTION 'device_inactive'; END IF;
  c:=s.child_id;u:=s.id;
 END IF;
 SELECT coalesce(sum(seconds_delta),0) INTO bal FROM public.device_time_ledger WHERE family_id=f AND child_id=c AND device_id=d;
 IF n>0 AND bal<n THEN
  PERFORM private.auto_exchange_device_time(f,c,d,n,p_request_id);
  SELECT coalesce(sum(seconds_delta),0) INTO bal FROM public.device_time_ledger WHERE family_id=f AND child_id=c AND device_id=d;
  IF bal<n THEN RAISE EXCEPTION 'insufficient_device_time'; END IF;
 END IF;
 INSERT INTO private.tv_operations(request_id,usage_id,family_id,action,payload,reserved_seconds) VALUES(p_request_id,u,f,replace(p_action,'device_time_',''),p_payload,n);
 IF n>0 THEN INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(f,c,d,-n,'reserve',p_request_id); END IF;
 INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,p_action,hash);
 INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),p_action,u);
 RETURN public.get_dashboard();
END $function$;

-- 4) Wire auto-exchange into ordinary devices (e.g. tablet) while preserving db/065 timer_finish hook
CREATE OR REPLACE FUNCTION private.family_mutate_before_star_rules(p_action text, p_payload jsonb, p_request_id uuid, p_parent_token text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare f uuid; fam public.families%rowtype; child public.children%rowtype; h public.habits%rowtype; ci public.checkins%rowtype;
 tm public.timers%rowtype; rw public.rewards%rowtype; rd public.redemptions%rowtype; hv public.habit_versions%rowtype;
 device public.family_devices%rowtype; usage public.device_usage_sessions%rowtype; grant_row public.manual_star_grants%rowtype; secs integer; reward_kind text; device_uuid uuid;
 action_now timestamptz; obj uuid; cid uuid; d date; today date; is_parent boolean; elapsed integer; total integer; budget integer; bal bigint; hash text; previous private.mutation_requests%rowtype;
begin
 if auth.uid() is null then raise exception 'authentication_required'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'invalid_request'; end if;
 if octet_length(p_payload::text)>12000 then raise exception 'payload_too_large'; end if;
 select * into fam from public.families where owner_id=auth.uid() for update;
 f:=fam.id; if f is null then raise exception 'family_not_found'; end if;
 perform private.settle_device_family(f);
 action_now:=clock_timestamp();
 today:=(action_now at time zone fam.timezone)::date;
 is_parent:=private.parent_valid(f,p_parent_token);
 -- Never put a fast unsalted hash of the low-entropy PIN into request logs.
 hash:=encode(extensions.digest(((p_payload-'pin') || case when p_payload?'pin' then '{"pin_change":true}'::jsonb else '{}'::jsonb end)::text,'sha256'),'hex');
 if p_action in ('habit_save','habit_delete') and not is_parent then raise exception 'parent_required'; end if;
 select * into previous from private.mutation_requests where family_id=f and request_id=p_request_id;
 if found then
 if previous.action<>p_action or previous.payload_hash<>hash then raise exception 'idempotency_conflict'; end if;
 return public.get_dashboard();
 end if;
 if p_action in ('child_save','habit_save','habit_delete','reward_save','reward_delete','family_save','rest_save','checkin_review','redemption_review','timer_review','device_save','manual_star_grant') and not is_parent then raise exception 'parent_required'; end if;
 obj:=nullif(p_payload->>'id','')::uuid;
 case p_action
 when 'child_save' then
 if obj is null then
 if (select count(*) from public.children where family_id=f)>=2 then raise exception 'two_children_maximum'; end if;
 insert into public.children(family_id,nickname,avatar,color,weekday_minutes,weekend_minutes) values(f,trim(p_payload->>'nickname'),coalesce(p_payload->>'avatar','fox'),coalesce(p_payload->>'color','#40A99A'),coalesce((p_payload->>'weekday_minutes')::integer,20),coalesce((p_payload->>'weekend_minutes')::integer,30)) returning id into obj;
 else
 update public.children set nickname=coalesce(trim(p_payload->>'nickname'),nickname),avatar=coalesce(p_payload->>'avatar',avatar),color=coalesce(p_payload->>'color',color),weekday_minutes=coalesce((p_payload->>'weekday_minutes')::integer,weekday_minutes),weekend_minutes=coalesce((p_payload->>'weekend_minutes')::integer,weekend_minutes) where id=obj and family_id=f;
 if not found then raise exception 'child_not_found'; end if;
 end if;
 when 'habit_save' then
 if p_payload?'category' and (jsonb_typeof(p_payload->'category') is distinct from 'string' or p_payload->>'category' not in ('routine','occasional')) then raise exception 'invalid_request'; end if;
 cid:=(p_payload->>'child_id')::uuid;
 if not exists(select 1 from public.children where id=cid and family_id=f) then raise exception 'child_not_found'; end if;
 if obj is null then
 insert into public.habits(family_id,child_id,name,icon,color,weekdays,target_count,target_minutes,stars,requires_approval,active,category)
 values(f,cid,trim(p_payload->>'name'),coalesce(p_payload->>'icon','star'),coalesce(p_payload->>'color','#40A99A'),case when p_payload?'weekdays' then array(select jsonb_array_elements_text(p_payload->'weekdays')::integer) else array[1,2,3,4,5,6,7] end,coalesce((p_payload->>'target_count')::integer,1),coalesce((p_payload->>'target_minutes')::integer,0),coalesce((p_payload->>'stars')::integer,1),coalesce((p_payload->>'requires_approval')::boolean,true),coalesce((p_payload->>'active')::boolean,true),coalesce(p_payload->>'category','routine')) returning id into obj;
 else
 update public.habits set name=coalesce(trim(p_payload->>'name'),name),icon=coalesce(p_payload->>'icon',icon),color=coalesce(p_payload->>'color',color),weekdays=case when p_payload?'weekdays' then array(select jsonb_array_elements_text(p_payload->'weekdays')::integer) else weekdays end,target_count=coalesce((p_payload->>'target_count')::integer,target_count),target_minutes=coalesce((p_payload->>'target_minutes')::integer,target_minutes),stars=coalesce((p_payload->>'stars')::integer,stars),requires_approval=coalesce((p_payload->>'requires_approval')::boolean,requires_approval),active=coalesce((p_payload->>'active')::boolean,active),category=case when p_payload?'category' then p_payload->>'category' else category end,updated_at=now() where id=obj and child_id=cid and family_id=f and archived_at is null;
 if not found then raise exception 'habit_not_found'; end if;
 end if;
 when 'habit_delete' then
 update public.habits set active=false,archived_at=now(),updated_at=now() where id=obj and family_id=f;
 if not found then raise exception 'habit_not_found'; end if;
 when 'reward_save' then
 reward_kind:=coalesce(p_payload->>'kind',(select kind from public.rewards where id=obj and family_id=f),'activity');
 if reward_kind not in ('activity','device_time') then raise exception 'invalid_reward_kind'; end if;
 device_uuid:=null; secs:=null;
 if reward_kind='device_time' then
 device_uuid:=coalesce(nullif(p_payload->>'device_id','')::uuid,(select device_id from public.rewards where id=obj and family_id=f));
 secs:=coalesce((p_payload->>'duration_seconds')::integer,(select duration_seconds from public.rewards where id=obj and family_id=f));
 if device_uuid is null or not exists(select 1 from public.family_devices where id=device_uuid and family_id=f) then raise exception 'device_not_found'; end if;
 if secs is null or secs<60 or secs>10800 then raise exception 'invalid_device_duration'; end if;
 end if;
 cid:=nullif(p_payload->>'child_id','')::uuid;
 if cid is not null and not exists(select 1 from public.children where id=cid and family_id=f) then raise exception 'child_not_found'; end if;
 if obj is null then
 insert into public.rewards(family_id,child_id,name,cost,icon,active,kind,device_id,duration_seconds) values(f,cid,trim(p_payload->>'name'),(p_payload->>'cost')::integer,coalesce(p_payload->>'icon','gift'),coalesce((p_payload->>'active')::boolean,true),reward_kind,device_uuid,secs) returning id into obj;
 else
 update public.rewards set kind=reward_kind,device_id=device_uuid,duration_seconds=secs,child_id=cid,name=coalesce(trim(p_payload->>'name'),name),cost=coalesce((p_payload->>'cost')::integer,cost),icon=coalesce(p_payload->>'icon',icon),active=coalesce((p_payload->>'active')::boolean,active) where id=obj and family_id=f and archived_at is null;
 if not found then raise exception 'reward_not_found'; end if;
 end if;
 when 'reward_delete' then
 update public.rewards set active=false,archived_at=coalesce(archived_at,now()) where id=obj and family_id=f;
 if not found then raise exception 'reward_not_found'; end if;
 when 'family_save' then
 if p_payload?'timezone' and not exists(select 1 from pg_catalog.pg_timezone_names where name=p_payload->>'timezone') then raise exception 'invalid_timezone'; end if;
 update public.families set name=coalesce(trim(p_payload->>'name'),name),timezone=coalesce(p_payload->>'timezone',timezone) where id=f;
 if p_payload?'pin' then
 if p_payload->>'pin' !~ '^[0-9]{6,12}$' then raise exception 'pin_must_be_6_to_12_digits'; end if;
 update private.parent_security set pin_hash=extensions.crypt(p_payload->>'pin',extensions.gen_salt('bf',10)),failed_attempts=0,locked_until=null where family_id=f;
 delete from private.parent_sessions where family_id=f;
 end if;
 when 'rest_save' then
 cid:=(p_payload->>'child_id')::uuid; d:=(p_payload->>'day')::date;
 if d is null or d>today+366 then raise exception 'invalid_date'; end if;
 if not exists(select 1 from public.children where id=cid and family_id=f) then raise exception 'child_not_found'; end if;
 if coalesce((p_payload->>'is_rest')::boolean,true) then
 insert into public.rests(family_id,child_id,day,reason) values(f,cid,d,coalesce(p_payload->>'reason','')) on conflict(child_id,day) do update set reason=excluded.reason;
 else delete from public.rests where child_id=cid and day=d and family_id=f; end if;
 when 'checkin' then
 select * into h from public.habits where id=(p_payload->>'habit_id')::uuid and family_id=f;
 if h.id is null then raise exception 'habit_not_active'; end if;
 d:=coalesce((p_payload->>'day')::date,today);
 if d=today and (h.archived_at is not null or not h.active) then raise exception 'habit_not_active'; end if;
 if d>today or d<today-366 then raise exception 'invalid_date'; end if;
 if d<>today then
 select * into hv from public.habit_versions where habit_id=h.id and effective_day<=d order by effective_day desc limit 1;
 if hv.id is null then
 raise exception 'habit_not_active_on_date';
 else
 if not hv.active or hv.archived then raise exception 'habit_not_active_on_date'; end if;
 h.weekdays:=hv.weekdays; h.target_count:=hv.target_count; h.target_minutes:=hv.target_minutes; h.stars:=hv.stars; h.requires_approval:=hv.requires_approval; h.category:=hv.category;
 end if;
 end if;
 if not (extract(isodow from d)::integer=any(h.weekdays)) then raise exception 'not_scheduled_today'; end if;
 if exists(select 1 from public.rests where child_id=h.child_id and day=d) then raise exception 'rest_day'; end if;
 if (select count(*) from public.checkins where habit_id=h.id and day=d and status in ('pending','approved'))>=h.target_count then raise exception 'daily_goal_reached'; end if;
 insert into public.checkins(family_id,child_id,habit_id,day,status,stars,reason) values(f,h.child_id,h.id,d,case when h.requires_approval then 'pending' else 'approved' end,h.stars,coalesce(p_payload->>'reason','')) returning * into ci;
 obj:=ci.id;
 if ci.status='approved' then insert into public.star_ledger(family_id,child_id,amount,source_type,source_id) values(f,ci.child_id,ci.stars,'checkin',ci.id); end if;
 when 'undo_checkin' then
 select * into ci from public.checkins where id=obj and family_id=f for update;
 if ci.id is null then raise exception 'checkin_not_found'; end if;
 if ci.status='approved' then
 select coalesce(sum(amount),0) into bal from public.star_ledger where child_id=ci.child_id;
 if bal<ci.stars and not is_parent then raise exception 'spent_stars_requires_parent'; end if;
 insert into public.star_ledger(family_id,child_id,amount,source_type,source_id) values(f,ci.child_id,-ci.stars,'undo',ci.id) on conflict do nothing;
 end if;
 if ci.status in ('approved','pending') then update public.checkins set status='undone',reviewed_at=now() where id=ci.id; end if;
 when 'checkin_review' then
 select * into ci from public.checkins where id=obj and family_id=f for update;
 if ci.id is null then raise exception 'checkin_not_found'; end if;
 if ci.status<>'pending' then raise exception 'already_reviewed'; end if;
 update public.checkins set status=case when (p_payload->>'approve')::boolean then 'approved' else 'rejected' end,reviewed_at=now() where id=ci.id;
 if (p_payload->>'approve')::boolean then insert into public.star_ledger(family_id,child_id,amount,source_type,source_id) values(f,ci.child_id,ci.stars,'checkin',ci.id) on conflict do nothing; end if;
 when 'timer_start' then
 cid:=(p_payload->>'child_id')::uuid;
 select * into child from public.children where id=cid and family_id=f;
 if child.id is null then raise exception 'child_not_found'; end if;
 if exists(select 1 from public.timers where child_id=cid and status in ('running','paused')) then raise exception 'timer_already_running'; end if;
 if p_payload->>'kind'='game' then
 budget:=case when extract(isodow from today)>=6 then child.weekend_minutes else child.weekday_minutes end*60;
 select coalesce(sum(greatest(0,extract(epoch from least(ended_at,((today+1)::timestamp at time zone fam.timezone))-greatest(started_at,(today::timestamp at time zone fam.timezone))))),0)::integer into total from public.timers where child_id=cid and kind='game' and ended_at is not null and ended_at>(today::timestamp at time zone fam.timezone) and started_at<((today+1)::timestamp at time zone fam.timezone);
 budget:=budget-total; if budget<=0 then raise exception 'daily_game_time_used'; end if;
 elsif p_payload->>'kind'='focus' then
 budget:=coalesce((p_payload->>'target_seconds')::integer,300);
 if budget<60 or budget>7200 then raise exception 'invalid_focus_duration'; end if;
 else raise exception 'invalid_timer_kind'; end if;
 insert into public.timers(family_id,child_id,kind,target_seconds,day,started_at) values(f,cid,p_payload->>'kind',budget,today,action_now) returning id into obj;
 when 'timer_pause','timer_resume','timer_finish' then
 select * into tm from public.timers where id=obj and family_id=f for update;
 if tm.id is null then raise exception 'timer_not_found'; end if;
 if p_action='timer_pause' then
 if tm.kind='game' then raise exception 'game_timer_cannot_pause'; end if;
 if tm.status='running' then update public.timers set status='paused',paused_at=action_now where id=tm.id; end if;
 elsif p_action='timer_resume' then
 if tm.status='paused' then update public.timers set status='running',paused_seconds=paused_seconds+greatest(0,extract(epoch from action_now-paused_at)),paused_at=null where id=tm.id; end if;
 else
 if tm.status in ('running','paused') then
 elapsed:=greatest(0,floor(extract(epoch from coalesce(tm.paused_at,action_now)-tm.started_at)-tm.paused_seconds))::integer;
 update public.timers set ended_at=action_now,actual_seconds=elapsed,status=case when tm.kind='focus' and elapsed>=tm.target_seconds then 'completed' when tm.kind='game' and coalesce((p_payload->>'kept_agreement')::boolean,false) and elapsed<=tm.target_seconds+60 then 'completed' else 'stopped' end,
 kept_agreement=case when tm.kind='game' then coalesce((p_payload->>'kept_agreement')::boolean,false) and elapsed<=tm.target_seconds+60 else null end where id=tm.id;
 if tm.kind='game' then
  perform private.apply_game_agreement_outcome(f, tm, coalesce((p_payload->>'kept_agreement')::boolean,false) and elapsed<=tm.target_seconds+60, today, fam.timezone);
 end if;
 end if;
 end if;
 when 'timer_review' then
 update public.timers set kept_agreement=(p_payload->>'kept_agreement')::boolean,status=case when (p_payload->>'kept_agreement')::boolean then 'completed' else 'stopped' end,reason=coalesce(p_payload->>'reason','') where id=obj and family_id=f and kind='game' and ended_at is not null;
 if not found then raise exception 'timer_not_found'; end if;
 when 'redeem' then
 cid:=(p_payload->>'child_id')::uuid;
 if not exists(select 1 from public.children where id=cid and family_id=f) then raise exception 'child_not_found'; end if;
 select * into rw from public.rewards where id=(p_payload->>'reward_id')::uuid and family_id=f and active and (child_id is null or child_id=cid);
 if rw.id is null then raise exception 'reward_not_found'; end if;
 select coalesce(sum(amount),0) into bal from public.star_ledger where child_id=cid;
 if bal<rw.cost then raise exception 'insufficient_stars'; end if;
 if rw.kind='device_time' then
 select * into device from public.family_devices where id=rw.device_id and family_id=f and active;
 if device.id is null then raise exception 'device_inactive'; end if;
 end if;
 insert into public.redemptions(family_id,child_id,reward_id,reward_name,cost,kind,device_id,device_name,duration_seconds) values(f,cid,rw.id,rw.name,rw.cost,rw.kind,rw.device_id,case when rw.kind='device_time' then device.name else null end,rw.duration_seconds) returning * into rd;
 obj:=rd.id;
 insert into public.star_ledger(family_id,child_id,amount,source_type,source_id) values(f,cid,-rw.cost,'redemption',rd.id);
 when 'redemption_review' then
 select * into rd from public.redemptions where id=obj and family_id=f for update;
 if rd.id is null then raise exception 'redemption_not_found'; end if;
 if rd.status<>'pending' then raise exception 'already_reviewed'; end if;
 update public.redemptions set status=case when (p_payload->>'approve')::boolean then 'approved' else 'rejected' end,reviewed_at=now() where id=rd.id;
 if coalesce((p_payload->>'approve')::boolean,false) and rd.kind='device_time' then
 insert into public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) values(f,rd.child_id,rd.device_id,rd.duration_seconds,'grant',rd.id);
 end if;
 if not coalesce((p_payload->>'approve')::boolean,false) then insert into public.star_ledger(family_id,child_id,amount,source_type,source_id) values(f,rd.child_id,rd.cost,'refund',rd.id) on conflict do nothing; end if;
 when 'device_save' then
 if obj is null then
 insert into public.family_devices(family_id,name,active) values(f,trim(p_payload->>'name'),coalesce((p_payload->>'active')::boolean,true)) returning id into obj;
 else
 update public.family_devices set name=coalesce(trim(p_payload->>'name'),name),active=coalesce((p_payload->>'active')::boolean,active) where id=obj and family_id=f;
 if not found then raise exception 'device_not_found'; end if;
 end if;
 when 'manual_star_grant' then
 cid:=(p_payload->>'child_id')::uuid;
 if not exists(select 1 from public.children where id=cid and family_id=f) then raise exception 'child_not_found'; end if;
 -- Integer casts reject fractional strings; explicit JSON validation also rejects numeric 1.5.
 if coalesce(jsonb_typeof(p_payload->'amount'),'')<>'number' or (p_payload->>'amount')::numeric<>trunc((p_payload->>'amount')::numeric) or (p_payload->>'amount')::numeric not between 1 and 10000 or jsonb_typeof(p_payload->'reason') is distinct from 'string' or length(trim(coalesce(p_payload->>'reason',''))) not between 1 and 300 then raise exception 'invalid_star_grant'; end if;
 insert into public.manual_star_grants(family_id,child_id,amount,reason,actor_id,request_id,created_at) values(f,cid,(p_payload->>'amount')::integer,trim(p_payload->>'reason'),auth.uid(),p_request_id,action_now) returning * into grant_row;
 obj:=grant_row.id;
 insert into public.star_ledger(family_id,child_id,amount,source_type,source_id) values(f,cid,grant_row.amount,'manual_bonus',obj);
 when 'device_time_start' then
 cid:=(p_payload->>'child_id')::uuid; device_uuid:=(p_payload->>'device_id')::uuid;
 if not exists(select 1 from public.children where id=cid and family_id=f) then raise exception 'child_not_found'; end if;
 select * into device from public.family_devices where id=device_uuid and family_id=f and active;
 if device.id is null then raise exception 'device_inactive'; end if;
 if coalesce(jsonb_typeof(p_payload->'seconds'),'')<>'number' or (p_payload->>'seconds')::numeric<>trunc((p_payload->>'seconds')::numeric) or (p_payload->>'seconds')::numeric not between 1 and 10800 then raise exception 'invalid_device_duration'; end if;
 secs:=(p_payload->>'seconds')::integer;
 if exists(select 1 from public.device_usage_sessions where child_id=cid and status='running') then raise exception 'device_time_already_running'; end if;
 select coalesce(sum(seconds_delta),0) into bal from public.device_time_ledger where child_id=cid and device_id=device_uuid;
 if bal<secs then
  perform private.auto_exchange_device_time(f,cid,device_uuid,secs,p_request_id);
  select coalesce(sum(seconds_delta),0) into bal from public.device_time_ledger where child_id=cid and device_id=device_uuid;
  if bal<secs then raise exception 'insufficient_device_time'; end if;
 end if;
 insert into public.device_usage_sessions(family_id,child_id,device_id,device_name,reserved_seconds,started_at,deadline_at,request_id) values(f,cid,device_uuid,device.name,secs,action_now,action_now+secs*interval '1 second',p_request_id) returning id into obj;
 insert into public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) values(f,cid,device_uuid,-secs,'reserve',obj);
 when 'device_time_extend' then
 select * into usage from public.device_usage_sessions where id=obj and family_id=f for update;
 if usage.id is null then raise exception 'device_usage_not_found'; end if;
 if usage.status<>'running' or usage.deadline_at<=action_now then raise exception 'invalid_device_duration'; end if;
 if coalesce(jsonb_typeof(p_payload->'seconds'),'')<>'number' or (p_payload->>'seconds')::numeric<>trunc((p_payload->>'seconds')::numeric) or (p_payload->>'seconds')::numeric not between 1 and 10800 then raise exception 'invalid_device_duration'; end if;
 secs:=(p_payload->>'seconds')::integer;
 if usage.reserved_seconds+secs>10800 then raise exception 'invalid_device_duration'; end if;
 if not exists(select 1 from public.family_devices where id=usage.device_id and family_id=f and active) then raise exception 'device_inactive'; end if;
 select coalesce(sum(seconds_delta),0) into bal from public.device_time_ledger where child_id=usage.child_id and device_id=usage.device_id;
 if bal<secs then
  perform private.auto_exchange_device_time(f,usage.child_id,usage.device_id,secs,p_request_id);
  select coalesce(sum(seconds_delta),0) into bal from public.device_time_ledger where child_id=usage.child_id and device_id=usage.device_id;
  if bal<secs then raise exception 'insufficient_device_time'; end if;
 end if;
 insert into public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) values(f,usage.child_id,usage.device_id,-secs,'reserve',p_request_id);
 update public.device_usage_sessions set reserved_seconds=reserved_seconds+secs,deadline_at=deadline_at+secs*interval '1 second' where id=usage.id;
 when 'device_time_stop' then
 select * into usage from public.device_usage_sessions where id=obj and family_id=f for update;
 if usage.id is null then raise exception 'device_usage_not_found'; end if;
 if usage.status='running' then
 elapsed:=least(usage.reserved_seconds,greatest(0,floor(extract(epoch from action_now-usage.started_at))::integer));
 if usage.reserved_seconds>elapsed then
 insert into public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) values(f,usage.child_id,usage.device_id,usage.reserved_seconds-elapsed,'refund',usage.id);
 end if;
 update public.device_usage_sessions set status='stopped',ended_at=action_now,actual_seconds=elapsed where id=usage.id;
 end if;
 else raise exception 'unknown_action';
 end case;
 insert into private.mutation_requests(family_id,request_id,action,payload_hash) values(f,p_request_id,p_action,hash);
 insert into private.audit_log(family_id,actor_id,action,object_id) values(f,auth.uid(),p_action,obj);
 return public.get_dashboard();
end $function$;

-- 5) Fair rounding surplus credit in play_agreement_mutate + preserve db/065 outcome call
CREATE OR REPLACE FUNCTION public.play_agreement_mutate(p_action text, p_payload jsonb, p_request_id uuid, p_parent_token text DEFAULT NULL::text)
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
  grant_secs integer;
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
        WHERE binding_id = sw_b.binding_id
          AND state = 'ended'
          AND NOT coalesce(parent_free, false)
          AND granted_seconds > 0
          AND coalesce(remote->>'phase', '') NOT IN ('rejected', 'expired', 'cancelled_unsent');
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
        grant_secs := CASE WHEN shortfall > 0 THEN greatest(shortfall, ((stars_cost::bigint * denom) / rate.stars_per_unit)::integer) ELSE 0 END;

        sw_session_id := extensions.gen_random_uuid();
        IF shortfall > 0 THEN
          SELECT coalesce(sum(amount), 0) INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = cid;
          IF bal < stars_cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;
          INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
          VALUES (f, cid, -stars_cost, 'timer_spend', sw_session_id);
          INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
          VALUES (f, cid, sw_b.device_id, grant_secs, 'grant', sw_session_id);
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
          grant_secs := CASE WHEN shortfall > 0 THEN greatest(shortfall, ((stars_cost::bigint * denom) / rate.stars_per_unit)::integer) ELSE 0 END;

          SELECT coalesce(sum(amount), 0) INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = cid;
          IF bal < stars_cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;

          INSERT INTO public.timers (
            family_id, child_id, kind, target_seconds, day, started_at,
            activity_type, activity_label, device_id, inventory_seconds_used, stars_charged, sync_group_id
          ) VALUES (
            f, cid, 'game', req_secs, today, action_now,
            rate.activity_type, rate.label, rate.device_id, inv_used, stars_cost, sync_gid
          ) RETURNING id INTO obj;

          IF rate.device_id IS NOT NULL THEN
            IF shortfall > 0 THEN
              INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
              VALUES (f, cid, rate.device_id, grant_secs, 'grant', obj);
              INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
              VALUES (f, cid, rate.device_id, -req_secs, 'reserve', obj);
            ELSIF inv_used > 0 THEN
              INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
              VALUES (f, cid, rate.device_id, -inv_used, 'reserve', obj);
            END IF;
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
    grant_secs := CASE WHEN shortfall > 0 THEN greatest(shortfall, ((stars_cost::bigint * denom) / rate.stars_per_unit)::integer) ELSE 0 END;

    IF shortfall > 0 THEN
      SELECT coalesce(sum(amount), 0) INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = cid;
      IF bal < stars_cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;
      INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
      VALUES (f, cid, -stars_cost, 'timer_spend', p_request_id);
      INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
      VALUES (f, cid, sw_s.device_id, grant_secs, 'grant', p_request_id);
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
        IF tm.kind = 'game' THEN
          PERFORM private.apply_game_agreement_outcome(f, tm, is_kept AND elapsed <= tm.target_seconds + 60, today, tz);
        END IF;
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

REVOKE ALL ON FUNCTION public.play_agreement_mutate(text,jsonb,uuid,text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.play_agreement_mutate(text,jsonb,uuid,text) TO authenticated;

-- 6) Capture safe native diagnostics (temporary_override, native_enabled, native_restricted,
-- native_read_result) on Switch status_snapshot without revoking existing worker grants.
CREATE OR REPLACE FUNCTION public.switch_update_status(p_status jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 b private.switch_binding%rowtype;
 ended_session private.switch_sessions%rowtype;
 pending_op private.switch_operations%rowtype;
 fid uuid;
 bid uuid;
 sid uuid;
 seq bigint;
 sample bigint;
 g integer;
 consumed numeric;
 remaining numeric;
 observed numeric;
 state text;
 session_id_text text;
 source_enabled boolean;
 read_only boolean;
 snap_seq bigint;
 new_seq bigint;
 op_count integer;
 diag jsonb := '{}'::jsonb;
BEGIN
 IF jsonb_typeof(p_status) IS DISTINCT FROM 'object' OR octet_length(p_status::text)>65536 THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 IF p_status->>'binding_id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 bid:=(p_status->>'binding_id')::uuid;
 PERFORM private.switch_assert_worker_binding(bid);
 SELECT family_id INTO fid FROM private.switch_binding WHERE binding_id=bid;
 IF NOT FOUND THEN RAISE EXCEPTION 'switch_not_bound'; END IF;
 IF fid IS NOT NULL THEN PERFORM 1 FROM public.families WHERE id=fid FOR UPDATE; END IF;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=bid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'switch_not_bound'; END IF;
 IF p_status->>'v' IS DISTINCT FROM '1' OR lower(p_status->>'console_id') IS DISTINCT FROM b.console_id OR p_status->>'binding_id' IS DISTINCT FROM b.binding_id::text
  OR p_status->>'boot_id' !~ '^[0-9a-fA-F-]{36}$' OR jsonb_typeof(p_status->'sample_sequence') IS DISTINCT FROM 'number'
  OR jsonb_typeof(p_status->'observed_at') IS DISTINCT FROM 'number' OR jsonb_typeof(p_status->'granted_seconds') IS DISTINCT FROM 'number'
  OR jsonb_typeof(p_status->'clock_trusted') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_status->'native_verified') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(p_status->'consumed_ns') IS DISTINCT FROM 'string' OR jsonb_typeof(p_status->'remaining_ns') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 sample:=(p_status->>'sample_sequence')::bigint; observed:=(p_status->>'observed_at')::numeric; g:=(p_status->>'granted_seconds')::integer;
 IF sample<0 OR observed<extract(epoch FROM clock_timestamp())-60 OR observed>extract(epoch FROM clock_timestamp())+60 OR g<0 OR g>10800
  OR p_status->>'consumed_ns' !~ '^[0-9]+$' OR p_status->>'remaining_ns' !~ '^[0-9]+$' THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 consumed:=(p_status->>'consumed_ns')::numeric; remaining:=(p_status->>'remaining_ns')::numeric;
 IF consumed<0 OR remaining<0 OR consumed+remaining<>g::numeric*1000000000 THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 IF b.status_snapshot->>'boot_id'=p_status->>'boot_id'
  AND (b.status_snapshot->>'sample_sequence')::bigint=sample
  AND b.status_snapshot @> p_status THEN RETURN; END IF;
 IF b.status_snapshot->>'boot_id' IS NOT DISTINCT FROM p_status->>'boot_id'
  AND coalesce((b.status_snapshot->>'sample_sequence')::bigint,-1)>=sample THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 state:=p_status->>'session_state'; session_id_text:=coalesce(p_status->>'session_id','');
 IF state NOT IN ('none','playing','paused','exhausted','ended','unknown','sleeping')
  OR (session_id_text<>'' AND session_id_text !~ '^[0-9a-fA-F-]{36}$')
  OR (state='sleeping' AND (session_id_text<>'' OR g<>0 OR consumed<>0 OR remaining<>0)) THEN
  RAISE EXCEPTION 'invalid_switch_status';
 END IF;
 IF session_id_text<>'' THEN
  sid:=session_id_text::uuid;
  IF NOT EXISTS(SELECT 1 FROM private.switch_sessions WHERE id=sid AND family_id=b.family_id AND device_id=b.device_id AND binding_id=b.binding_id)
   AND NOT EXISTS(SELECT 1 FROM private.switch_test_hold t
    WHERE t.request_id=sid AND t.family_id=b.family_id AND t.device_id=b.device_id
    AND t.binding_id=b.binding_id AND t.console_id=b.console_id
    AND t.phase IN ('active','resolved')
    AND g = t.seconds
    AND coalesce((p_status->>'sequence')::bigint, 0) >= t.sequence)
   THEN RAISE EXCEPTION 'unknown_switch_session'; END IF;
 END IF;
 snap_seq:=coalesce((p_status->>'sequence')::bigint,0);
 source_enabled:=coalesce((p_status->>'source_enabled')::boolean,true); read_only:=coalesce((p_status->>'read_only')::boolean,false);
 IF jsonb_typeof(p_status->'native_temporary_override')='boolean' THEN
  diag:=diag||jsonb_build_object('native_temporary_override',(p_status->'native_temporary_override')::boolean);
 END IF;
 IF jsonb_typeof(p_status->'native_enabled')='boolean' THEN
  diag:=diag||jsonb_build_object('native_enabled',(p_status->'native_enabled')::boolean);
 END IF;
 IF jsonb_typeof(p_status->'native_restricted')='boolean' THEN
  diag:=diag||jsonb_build_object('native_restricted',(p_status->'native_restricted')::boolean);
 END IF;
 IF jsonb_typeof(p_status->'native_read_result')='number'
  AND (p_status->>'native_read_result')::numeric=trunc((p_status->>'native_read_result')::numeric) THEN
  diag:=diag||jsonb_build_object('native_read_result',(p_status->>'native_read_result')::bigint);
 END IF;
 UPDATE private.switch_binding SET status_snapshot=jsonb_build_object(
   'v',1,'console_id',b.console_id,'binding_id',b.binding_id,'boot_id',p_status->>'boot_id',
   'sample_sequence',sample,'observed_at',observed,'session_id',session_id_text,'session_state',state,
   'granted_seconds',g,'consumed_ns',p_status->>'consumed_ns','remaining_ns',p_status->>'remaining_ns',
   'consumed_seconds',ceil(consumed/1000000000.0)::integer,'remaining_seconds',ceil(remaining/1000000000.0)::integer,
   'clock_trusted',(p_status->>'clock_trusted')::boolean,'native_verified',(p_status->>'native_verified')::boolean,
   'sequence',snap_seq,'reason',coalesce(p_status->>'reason',''),'source_enabled',source_enabled,'read_only',read_only
  )||diag,
  status_checked_at=clock_timestamp()
 WHERE binding_id=b.binding_id;

 IF b.enabled AND b.family_id IS NOT NULL AND session_id_text<>'' AND (state='exhausted' OR (state='paused' AND remaining=0)) THEN
  SELECT * INTO ended_session FROM private.switch_sessions es
  WHERE es.id=sid AND es.family_id=b.family_id AND es.binding_id=b.binding_id AND es.state='ended'
  FOR UPDATE;
  IF FOUND AND NOT EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=ended_session.id AND NOT o.resolved) THEN
   SELECT count(*) INTO op_count FROM private.switch_operations o WHERE o.binding_id=b.binding_id AND NOT o.resolved;
   IF op_count=0 THEN
    new_seq:=greatest(b.next_sequence,snap_seq)+1;
    UPDATE private.switch_binding SET next_sequence=new_seq WHERE binding_id=b.binding_id;
    INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
     VALUES(extensions.gen_random_uuid(),ended_session.id,b.family_id,'stop',0,0,new_seq,b.console_id,b.binding_id,jsonb_build_object('auto_cleanup_ended_exhausted',true,'id',ended_session.id));
   ELSIF op_count=1 THEN
    SELECT * INTO pending_op FROM private.switch_operations o WHERE o.binding_id=b.binding_id AND NOT o.resolved FOR UPDATE;
    IF FOUND AND pending_op.action='start' AND pending_op.command IS NULL AND pending_op.sequence>snap_seq AND pending_op.sequence=b.next_sequence THEN
     seq:=pending_op.sequence;
     UPDATE private.switch_binding SET next_sequence=seq+1 WHERE binding_id=b.binding_id;
     UPDATE private.switch_operations o SET sequence=seq+1,next_attempt_at=clock_timestamp() WHERE o.request_id=pending_op.request_id AND o.binding_id=b.binding_id;
     INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
      VALUES(extensions.gen_random_uuid(),ended_session.id,b.family_id,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('auto_cleanup_ended_exhausted',true,'id',ended_session.id));
    END IF;
   END IF;
  END IF;
 END IF;
END $function$;

-- 7) Allow parent_switch_close to recover a faulted operation (phase='unknown' with fault receipt)
-- and surface pending_faulted in get_switch_operations.
CREATE OR REPLACE FUNCTION public.parent_switch_close(p_parent_token text, p_binding_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 f uuid; h text; seq bigint;
 console_already_ended boolean := false;
 rem_refund integer := 0;
 prior private.mutation_requests%rowtype;
 b private.switch_binding%rowtype;
 s private.switch_sessions%rowtype;
 pending_op private.switch_operations%rowtype;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
 f:=private.owned_family();
 IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'invalid_request_id'; END IF;
 PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
 h:=encode(extensions.digest(jsonb_build_object('binding_id',p_binding_id)::text,'sha256'),'hex');
 SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
 IF FOUND THEN
  IF prior.action<>'parent_switch_close' OR prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN public.get_switch_operations(p_parent_token);
 END IF;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding_id AND family_id=f FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
 SELECT * INTO s FROM private.switch_sessions WHERE binding_id=b.binding_id AND family_id=f AND state<>'ended' ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'switch_not_active'; END IF;
 console_already_ended := b.status_checked_at IS NOT NULL
  AND b.status_checked_at >= clock_timestamp()-interval '30 seconds'
  AND (
   coalesce(b.status_snapshot->>'session_id','') <> s.id::text
   OR coalesce(b.status_snapshot->>'session_state','') IN ('ended','none')
  );
 SELECT * INTO pending_op FROM private.switch_operations WHERE usage_id=s.id AND NOT resolved ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF pending_op.command IS NOT NULL THEN
   IF pending_op.phase='unknown'
      AND coalesce(pending_op.result->>'reason','') IN ('enforcement_failed','storage_failed','unknown') THEN
    UPDATE private.switch_operations
     SET resolved=true,phase='expired',
         result=coalesce(pending_op.result,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent','reason','parent_closed_faulted')
     WHERE request_id=pending_op.request_id AND binding_id=b.binding_id;
    IF pending_op.action IN ('start','extend') AND pending_op.seconds_delta > 0 AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
     INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id)
      VALUES(f,s.child_id,s.device_id,pending_op.seconds_delta,'refund',pending_op.request_id)
      ON CONFLICT(source_type,source_id) DO NOTHING;
    END IF;
    IF s.state='active' AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
     rem_refund:=greatest(0,coalesce(s.granted_seconds,0)-coalesce(s.consumed_seconds,0));
     IF rem_refund > 0 THEN
      INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id)
       VALUES(f,s.child_id,s.device_id,rem_refund,'refund',s.id)
       ON CONFLICT(source_type,source_id) DO NOTHING;
     END IF;
    END IF;
    UPDATE private.switch_sessions
     SET state='ended',ended_at=coalesce(ended_at,clock_timestamp()),
         remote=coalesce(remote,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent','reason','parent_closed_faulted')
     WHERE id=s.id AND binding_id=b.binding_id;
    INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_close',h);
    INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_close',s.id);
    RETURN public.get_switch_operations(p_parent_token);
   END IF;
   RAISE EXCEPTION 'switch_operation_pending';
  END IF;
  IF pending_op.action='stop' THEN
   INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_close',h);
   INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_close',s.id);
   RETURN public.get_switch_operations(p_parent_token);
  END IF;
  UPDATE private.switch_operations
   SET resolved=true,phase='expired',result=jsonb_build_object('cancelled_by','parent','reason','parent_cancelled_before_dispatch')
   WHERE request_id=pending_op.request_id AND binding_id=b.binding_id;
  IF pending_op.action IN ('start','extend') AND pending_op.seconds_delta > 0 AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
   INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id)
    VALUES(f,s.child_id,s.device_id,pending_op.seconds_delta,'refund',pending_op.request_id)
    ON CONFLICT(source_type,source_id) DO NOTHING;
  END IF;
  IF pending_op.action='start' OR s.state='pending' OR console_already_ended THEN
   UPDATE private.switch_sessions
    SET state='ended',ended_at=coalesce(ended_at,clock_timestamp()),
        remote=coalesce(remote,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent','reason',CASE WHEN console_already_ended THEN 'parent_closed_exhausted' ELSE 'parent_cancelled_before_dispatch' END)
    WHERE id=s.id AND binding_id=b.binding_id;
  ELSIF s.state='active' THEN
   UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
   INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('parent_close',true,'id',s.id));
  END IF;
 ELSE
  IF s.state<>'active' THEN RAISE EXCEPTION 'switch_not_active'; END IF;
  IF console_already_ended THEN
   UPDATE private.switch_sessions
    SET state='ended',ended_at=coalesce(ended_at,clock_timestamp()),
        remote=coalesce(remote,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent','reason','parent_closed_exhausted')
    WHERE id=s.id AND binding_id=b.binding_id;
  ELSE
   UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
   INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('parent_close',true,'id',s.id));
  END IF;
 END IF;
 INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_close',h);
 INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_close',s.id);
 RETURN public.get_switch_operations(p_parent_token);
END $function$;

REVOKE ALL ON FUNCTION public.parent_switch_close(text,uuid,uuid) FROM PUBLIC,anon,growth_app;
GRANT EXECUTE ON FUNCTION public.parent_switch_close(text,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_switch_operations(p_parent_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f uuid;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
 f:=private.owned_family();
 IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
 RETURN jsonb_build_object(
 'read_at',statement_timestamp(),
 'devices',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'active',d.active) ORDER BY d.created_at,d.id) FROM public.family_devices d WHERE d.family_id=f),'[]'::jsonb),
 'children',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'nickname',c.nickname)) FROM public.children c WHERE c.family_id=f),'[]'::jsonb),
 'balances',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT child_id,device_id,sum(seconds_delta) AS seconds FROM public.device_time_ledger WHERE family_id=f GROUP BY child_id,device_id)x),'[]'::jsonb),
 'consoles',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'binding_id',b.binding_id,
   'device_id',b.device_id,
   'console_id',b.console_id,
   'label',coalesce(b.display_name,'Switch'),
   'enabled',b.enabled,
   'online',coalesce(b.status_checked_at >= statement_timestamp()-interval '30 seconds',false),
   'status',jsonb_build_object('checked_at',b.status_checked_at,'snapshot',b.status_snapshot),
   'active_session',(SELECT jsonb_build_object(
     'id',s.id,'child_id',s.child_id,'device_id',s.device_id,'binding_id',s.binding_id,
     'parent_free',s.parent_free,'state',s.state,'granted_seconds',s.granted_seconds,
     'consumed_seconds',s.consumed_seconds,'remote',s.remote,'created_at',s.created_at,
     'pending',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved),
     'pending_unsent',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved AND o.command IS NULL),
     'pending_faulted',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved AND o.phase='unknown' AND coalesce(o.result->>'reason','') IN ('enforcement_failed','storage_failed','unknown')),
     'pending_action',(SELECT o.action FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved ORDER BY o.created_at DESC LIMIT 1),
     'last_result',(SELECT coalesce(o.result,s.remote) FROM private.switch_operations o WHERE o.usage_id=s.id ORDER BY o.created_at DESC LIMIT 1)
   ) FROM private.switch_sessions s WHERE s.family_id=f AND s.binding_id=b.binding_id AND s.state<>'ended' ORDER BY s.created_at DESC LIMIT 1),
   'latest_session',(SELECT jsonb_build_object(
     'id',s.id,'child_id',s.child_id,'device_id',s.device_id,'binding_id',s.binding_id,
     'parent_free',s.parent_free,'state',s.state,'granted_seconds',s.granted_seconds,
     'consumed_seconds',s.consumed_seconds,'remote',s.remote,'created_at',s.created_at,'ended_at',s.ended_at,
     'pending',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved),
     'last_result',(SELECT coalesce(o.result,s.remote) FROM private.switch_operations o WHERE o.usage_id=s.id ORDER BY o.created_at DESC LIMIT 1)
   ) FROM private.switch_sessions s WHERE s.family_id=f AND s.binding_id=b.binding_id ORDER BY s.created_at DESC LIMIT 1)
 ) ORDER BY b.binding_row_id) FROM private.switch_binding b WHERE b.family_id=f AND b.binding_id IS NOT NULL),'[]'::jsonb),
 'redemptions',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (
 SELECT r.id,r.child_id,r.device_id,r.device_name,r.reward_name,r.cost,r.duration_seconds,r.status,r.created_at,r.reviewed_at,
 (SELECT sum(l.seconds_delta) FROM public.device_time_ledger l WHERE l.family_id=f AND l.child_id=r.child_id AND l.device_id=r.device_id AND l.source_type='grant' AND l.source_id=r.id) AS credited_seconds
 FROM public.redemptions r WHERE r.family_id=f AND r.kind='device_time' ORDER BY r.created_at DESC,r.id LIMIT 200)x),'[]'::jsonb),
 'usage',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.started_at DESC,x.id) FROM (
 SELECT id,child_id,device_id,device_name,started_at,deadline_at,ended_at,reserved_seconds,actual_seconds,status
 FROM public.device_usage_sessions WHERE family_id=f ORDER BY started_at DESC,id LIMIT 200)x),'[]'::jsonb)
 );
END $function$;

REVOKE ALL ON FUNCTION public.get_switch_operations(text) FROM PUBLIC,anon,growth_app;
GRANT EXECUTE ON FUNCTION public.get_switch_operations(text) TO authenticated;

COMMIT;
