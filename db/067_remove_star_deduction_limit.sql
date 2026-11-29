BEGIN;

-- Remove artificial daily / per-action star deduction quantity caps while
-- preserving non-overdraft wallet balance checks (insufficient_stars) and
-- 5-second double-tap protection (peer_penalty_recent).

ALTER TABLE public.star_rule_versions
  DROP CONSTRAINT IF EXISTS star_rule_versions_deduction_limit_check;
ALTER TABLE public.star_rule_versions
  ALTER COLUMN deduction_limit SET DEFAULT 0;
ALTER TABLE public.star_rule_versions
  ADD CONSTRAINT star_rule_versions_deduction_limit_check CHECK (deduction_limit >= 0);

ALTER TABLE public.star_adjustments
  DROP CONSTRAINT IF EXISTS star_adjustments_amount_check;
ALTER TABLE public.star_adjustments
  ADD CONSTRAINT star_adjustments_amount_check CHECK (amount <> 0 AND abs(amount) <= 10000);

ALTER TABLE public.penalty_rule_versions
  DROP CONSTRAINT IF EXISTS penalty_rule_versions_stars_check;
ALTER TABLE public.penalty_rule_versions
  ADD CONSTRAINT penalty_rule_versions_stars_check CHECK (stars BETWEEN 1 AND 10000);

CREATE OR REPLACE FUNCTION private.family_mutate_before_tv(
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
  fam public.families%rowtype;
  f uuid;
  c uuid;
  obj uuid;
  today date;
  tz text;
  hash text;
  previous private.mutation_requests%rowtype;
  rule public.star_rule_versions%rowtype;
  original public.star_adjustments%rowtype;
  amount integer;
  bal bigint;
  ids uuid[];
  why text;
  h uuid;
  epoch uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' THEN RAISE EXCEPTION 'invalid_request'; END IF;
  IF octet_length(p_payload::text)>12000 THEN RAISE EXCEPTION 'payload_too_large'; END IF;
  SELECT * INTO fam FROM public.families WHERE owner_id=auth.uid() FOR UPDATE;
  f:=fam.id;IF f IS NULL THEN RAISE EXCEPTION 'family_not_found';END IF;
  IF p_action='undo_checkin' THEN
    IF EXISTS(SELECT 1 FROM public.checkins ci WHERE ci.id=nullif(p_payload->>'id','')::uuid AND ci.family_id=f AND ci.status='approved'
     AND ci.stars>(SELECT coalesce(sum(l.amount),0) FROM public.star_ledger l WHERE l.child_id=ci.child_id)
     AND NOT EXISTS(SELECT 1 FROM private.mutation_requests mr WHERE mr.family_id=f AND mr.request_id=p_request_id)) THEN
      RAISE EXCEPTION 'insufficient_stars';
    END IF;
  END IF;
  IF p_action='family_save' AND p_payload?'timezone' AND p_payload->>'timezone'<>fam.timezone
    AND NOT EXISTS(SELECT 1 FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id) THEN
    IF NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
    IF EXISTS(SELECT 1 FROM public.star_rule_versions WHERE family_id=f) AND p_payload->'confirm_star_timezone' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'star_timezone_confirmation_required';END IF;
    PERFORM private.family_mutate_before_star_rules(p_action,p_payload,p_request_id,p_parent_token);
    PERFORM private.move_star_timezone(f,p_payload->>'timezone');
    RETURN public.get_dashboard();
  END IF;
  IF p_action NOT IN ('star_rules_save','star_deduct','star_reverse') THEN
    RETURN private.family_mutate_before_star_rules(p_action,p_payload,p_request_id,p_parent_token);
  END IF;
  IF NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  hash:=encode(extensions.digest(p_payload::text,'sha256'),'hex');
  SELECT * INTO previous FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
  IF FOUND THEN
    IF previous.action<>p_action OR previous.payload_hash<>hash THEN RAISE EXCEPTION 'idempotency_conflict';END IF;
    RETURN public.get_dashboard();
  END IF;
  c:=nullif(p_payload->>'child_id','')::uuid;
  IF p_action='star_reverse' THEN
    SELECT * INTO original FROM public.star_adjustments WHERE id=(p_payload->>'id')::uuid AND family_id=f;
    IF original.id IS NULL OR original.kind='reversal' THEN RAISE EXCEPTION 'star_adjustment_not_found';END IF;
    c:=original.child_id;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.children WHERE id=c AND family_id=f) THEN RAISE EXCEPTION 'child_not_found';END IF;
  SELECT * INTO rule FROM public.star_rule_versions WHERE child_id=c ORDER BY revision DESC LIMIT 1;
  tz:=coalesce(rule.timezone,fam.timezone);today:=(clock_timestamp() AT TIME ZONE tz)::date;
  CASE p_action
  WHEN 'star_rules_save' THEN
    IF (p_payload?'deduction_limit' AND p_payload->'deduction_limit' IS DISTINCT FROM 'null'::jsonb
      AND (jsonb_typeof(p_payload->'deduction_limit') IS DISTINCT FROM 'number'
        OR (p_payload->>'deduction_limit')::numeric<>trunc((p_payload->>'deduction_limit')::numeric)
        OR (p_payload->>'deduction_limit')::numeric NOT BETWEEN 0 AND 10000))
      OR jsonb_typeof(p_payload->'streak_enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_payload->'savings_enabled') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(p_payload->'habit_ids') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_star_rules';END IF;
    SELECT coalesce(array_agg(DISTINCT value::uuid ORDER BY value::uuid),'{}') INTO ids FROM jsonb_array_elements_text(p_payload->'habit_ids');
    IF cardinality(ids)>30 OR ((p_payload->>'streak_enabled')::boolean AND cardinality(ids)=0) THEN RAISE EXCEPTION 'invalid_star_rules';END IF;
    FOREACH h IN ARRAY ids LOOP
      IF NOT EXISTS(SELECT 1 FROM public.habits WHERE id=h AND child_id=c AND family_id=f AND active AND archived_at IS NULL) THEN RAISE EXCEPTION 'habit_not_active';END IF;
    END LOOP;
    epoch:=coalesce(rule.epoch_id,gen_random_uuid());
    INSERT INTO public.star_rule_versions(family_id,child_id,epoch_id,timezone,effective_day,effective_week,deduction_limit,streak_enabled,savings_enabled,habit_ids)
     VALUES(f,c,epoch,tz,greatest(today+1,coalesce((SELECT last_day+1 FROM private.star_settlement_cursor WHERE id=epoch AND last_day>=today),today+1)),greatest(today+(8-extract(isodow FROM today)::integer),coalesce((SELECT last_week+7 FROM private.star_settlement_cursor WHERE id=epoch AND last_week>=today),today)),coalesce((p_payload->>'deduction_limit')::integer,0),
      (p_payload->>'streak_enabled')::boolean,(p_payload->>'savings_enabled')::boolean,ids) RETURNING id INTO obj;
    INSERT INTO private.star_settlement_cursor(id,child_id,family_id,timezone,last_day,last_week)
     VALUES(epoch,c,f,tz,today,today+(1-extract(isodow FROM today)::integer)) ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM private.star_balance_samples WHERE child_id=c) THEN
      INSERT INTO private.star_balance_samples(family_id,child_id,balance) SELECT f,c,coalesce(sum(l.amount),0) FROM public.star_ledger l WHERE child_id=c;
    END IF;
  WHEN 'star_deduct' THEN
    IF jsonb_typeof(p_payload->'amount') IS DISTINCT FROM 'number' OR (p_payload->>'amount')::numeric<>trunc((p_payload->>'amount')::numeric)
      OR (p_payload->>'amount')::numeric NOT BETWEEN 1 AND 10000 OR jsonb_typeof(p_payload->'reason') IS DISTINCT FROM 'string'
      OR length(trim(coalesce(p_payload->>'reason',''))) NOT BETWEEN 1 AND 300 OR p_payload->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'invalid_star_adjustment';END IF;
    amount:=(p_payload->>'amount')::integer;why:=trim(p_payload->>'reason');
    SELECT coalesce(sum(l.amount),0) INTO bal FROM public.star_ledger l WHERE child_id=c;
    IF bal<amount THEN RAISE EXCEPTION 'insufficient_stars';END IF;
    obj:=private.star_post(f,c,'deduction',-amount,why,rule.id,today,tz);
  WHEN 'star_reverse' THEN
    IF jsonb_typeof(p_payload->'reason') IS DISTINCT FROM 'string' OR length(trim(coalesce(p_payload->>'reason',''))) NOT BETWEEN 1 AND 300
      OR p_payload->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'invalid_star_adjustment';END IF;
    IF EXISTS(SELECT 1 FROM public.star_adjustments WHERE related_id=original.id) THEN RAISE EXCEPTION 'star_already_reversed';END IF;
    SELECT coalesce(sum(l.amount),0) INTO bal FROM public.star_ledger l WHERE child_id=c;
    IF bal-original.amount<0 THEN RAISE EXCEPTION 'insufficient_stars';END IF;
    INSERT INTO public.star_adjustments(family_id,child_id,kind,amount,reason,related_id,rule_id,period_day,timezone)
     VALUES(f,c,'reversal',-original.amount,trim(p_payload->>'reason'),original.id,original.rule_id,today,tz) RETURNING id INTO obj;
    INSERT INTO public.star_ledger(family_id,child_id,amount,source_type,source_id) VALUES(f,c,-original.amount,'star_adjustment',obj);
  END CASE;
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,p_action,hash);
  IF p_action<>'star_deduct' THEN INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),p_action,obj); END IF;
  RETURN public.get_dashboard();
END $function$;

CREATE OR REPLACE FUNCTION public.family_star_rules_save(
  p_payload jsonb,
  p_request_id uuid,
  p_parent_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  prior private.mutation_requests%rowtype;
  hash text;
  target jsonb;
  c uuid;
  latest uuid;
  seen uuid[]:='{}';
  n integer;
BEGIN
  SELECT id INTO f FROM public.families WHERE owner_id=auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  IF p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>16000 OR jsonb_typeof(p_payload->'targets') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_request'; END IF;
  hash:=encode(extensions.digest(p_payload::text,'sha256'),'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action<>'star_rules_family_save' OR prior.payload_hash<>hash THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN public.get_dashboard();
  END IF;
  SELECT count(*) INTO n FROM public.children WHERE family_id=f;
  IF n<1 OR jsonb_array_length(p_payload->'targets')<>n THEN RAISE EXCEPTION 'star_rules_conflict'; END IF;
  FOR target IN SELECT value FROM jsonb_array_elements(p_payload->'targets') LOOP
    c:=(target->>'child_id')::uuid;
    IF c IS NULL OR c=ANY(seen) OR NOT EXISTS(SELECT 1 FROM public.children WHERE id=c AND family_id=f) THEN RAISE EXCEPTION 'child_not_found'; END IF;
    seen:=array_append(seen,c);
    SELECT id INTO latest FROM public.star_rule_versions WHERE child_id=c AND family_id=f ORDER BY revision DESC LIMIT 1;
    IF NOT(target?'expected_rule_id') OR latest IS DISTINCT FROM nullif(target->>'expected_rule_id','')::uuid THEN RAISE EXCEPTION 'star_rules_conflict'; END IF;
  END LOOP;
  FOR target IN SELECT value FROM jsonb_array_elements(p_payload->'targets') LOOP
    PERFORM public.family_mutate(
      'star_rules_save',
      jsonb_build_object(
        'child_id',target->'child_id',
        'habit_ids',target->'habit_ids',
        'deduction_limit',coalesce(p_payload->'deduction_limit','0'::jsonb),
        'streak_enabled',p_payload->'streak_enabled',
        'savings_enabled',p_payload->'savings_enabled'
      ),
      md5('family-star:'||p_request_id::text||':'||(target->>'child_id'))::uuid,
      p_parent_token
    );
  END LOOP;
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'star_rules_family_save',hash);
  RETURN public.get_dashboard();
END $function$;

CREATE OR REPLACE FUNCTION public.peer_penalty_save(
  p_payload jsonb,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  fam public.families%rowtype;
  prior private.mutation_requests%rowtype;
  hash text;
  c uuid;
  rule public.star_rule_versions%rowtype;
  tz text;
  today date;
  bal bigint;
  obj uuid;
  actor uuid;
  bh text;
  penalty public.penalty_rule_versions%rowtype;
  deduction_amount integer;
BEGIN
  SELECT * INTO fam FROM public.families WHERE owner_id=auth.uid() FOR UPDATE;
  f:=fam.id;IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>1000 OR jsonb_typeof(p_payload->'rule_id') IS DISTINCT FROM 'string' OR jsonb_typeof(p_payload->'expected_revision') IS DISTINCT FROM 'number' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('child_id','rule_id','expected_revision')) THEN RAISE EXCEPTION 'invalid_request'; END IF;
  hash:=encode(extensions.digest(p_payload::text,'sha256'),'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action<>'peer_penalty' OR prior.payload_hash<>hash THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN public.get_dashboard();
  END IF;
  c:=(p_payload->>'child_id')::uuid;
  IF c IS NULL OR NOT EXISTS(SELECT 1 FROM public.children WHERE id=c AND family_id=f) THEN RAISE EXCEPTION 'child_not_found'; END IF;
  SELECT * INTO penalty FROM public.penalty_rule_versions WHERE family_id=f AND rule_id=(p_payload->>'rule_id')::uuid ORDER BY revision DESC LIMIT 1;
  IF penalty.id IS NULL OR NOT penalty.enabled OR penalty.revision::numeric<>(p_payload->>'expected_revision')::numeric THEN RAISE EXCEPTION 'penalty_rule_conflict'; END IF;
  deduction_amount:=penalty.stars;
  IF EXISTS(SELECT 1 FROM public.star_adjustments WHERE child_id=c AND family_id=f AND kind='deduction' AND detail->>'peer_rule_id'=penalty.rule_id::text AND created_at>clock_timestamp()-interval '5 seconds') THEN RAISE EXCEPTION 'peer_penalty_recent'; END IF;
  SELECT * INTO rule FROM public.star_rule_versions WHERE child_id=c AND family_id=f ORDER BY revision DESC LIMIT 1;
  tz:=coalesce(rule.timezone,fam.timezone);today:=(clock_timestamp() AT TIME ZONE tz)::date;
  SELECT coalesce(sum(l.amount),0) INTO bal FROM public.star_ledger l WHERE l.family_id=f AND l.child_id=c;
  IF bal<deduction_amount THEN RAISE EXCEPTION 'insufficient_stars'; END IF;
  bh:=current_setting('request.child_browser_hash',true);
  SELECT s.child_id INTO actor FROM private.child_access_sessions s JOIN private.child_credentials cr ON cr.child_id=s.child_id AND cr.family_id=s.family_id AND cr.version=s.credential_version WHERE s.family_id=f AND s.browser_hash=bh AND s.expires_at>clock_timestamp();
  obj:=private.star_post(f,c,'deduction',-deduction_amount,'未遵守事先约定：'||penalty.name,rule.id,today,tz);
  UPDATE public.star_adjustments SET detail=coalesce(detail,'{}')||jsonb_build_object('peer_rule_id',penalty.rule_id,'peer_rule_revision',penalty.revision,'peer_rule_name',penalty.name,'configured_stars',deduction_amount,'actor_mode',CASE WHEN actor IS NULL THEN 'household_shared' ELSE 'authenticated_child' END,'authenticated_child_id',actor) WHERE id=obj AND family_id=f;
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'peer_penalty',hash);
  RETURN public.get_dashboard();
END $function$;

CREATE OR REPLACE FUNCTION public.penalty_rule_save(
  p_payload jsonb,
  p_request_id uuid,
  p_parent_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  prior private.mutation_requests%rowtype;
  hash text;
  old public.penalty_rule_versions%rowtype;
  rid uuid;
  expected bigint;
BEGIN
  SELECT id INTO f FROM public.families WHERE owner_id=auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  IF p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>4000 OR jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string' OR length(trim(p_payload->>'name')) NOT BETWEEN 1 AND 100 OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string' OR length(p_payload->>'description')>500 OR jsonb_typeof(p_payload->'stars') IS DISTINCT FROM 'number' OR (p_payload->>'stars')::numeric<>trunc((p_payload->>'stars')::numeric) OR (p_payload->>'stars')::numeric NOT BETWEEN 1 AND 10000 OR jsonb_typeof(p_payload->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_payload->'expected_revision') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'invalid_request'; END IF;
  hash:=encode(extensions.digest(p_payload::text,'sha256'),'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
  IF FOUND THEN
    IF prior.action<>'penalty_rule_save' OR prior.payload_hash<>hash THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN public.penalty_rules_read();
  END IF;
  IF (p_payload->>'expected_revision')::numeric<>trunc((p_payload->>'expected_revision')::numeric) THEN RAISE EXCEPTION 'invalid_request'; END IF;
  expected:=(p_payload->>'expected_revision')::bigint;rid:=nullif(p_payload->>'rule_id','')::uuid;
  IF rid IS NULL THEN
    IF expected<>0 THEN RAISE EXCEPTION 'penalty_rule_conflict'; END IF;
    IF (SELECT count(DISTINCT rule_id) FROM public.penalty_rule_versions WHERE family_id=f)>=100 THEN RAISE EXCEPTION 'invalid_request'; END IF;
    rid:=gen_random_uuid();
  ELSE
    SELECT * INTO old FROM public.penalty_rule_versions WHERE family_id=f AND rule_id=rid ORDER BY revision DESC LIMIT 1;
    IF old.id IS NULL OR old.revision<>expected THEN RAISE EXCEPTION 'penalty_rule_conflict'; END IF;
  END IF;
  INSERT INTO public.penalty_rule_versions(family_id,rule_id,revision,name,description,stars,enabled) VALUES(f,rid,expected+1,trim(p_payload->>'name'),p_payload->>'description',(p_payload->>'stars')::integer,(p_payload->>'enabled')::boolean);
  INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'penalty_rule_save',hash);
  RETURN public.penalty_rules_read();
END $function$;

CREATE OR REPLACE FUNCTION private.apply_game_agreement_outcome(
  p_family_id uuid,
  p_timer public.timers,
  p_kept boolean,
  p_today date,
  p_timezone text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  h public.habits%rowtype;
  ci public.checkins%rowtype;
  pen_rule public.penalty_rule_versions%rowtype;
  rule public.star_rule_versions%rowtype;
  act_label text;
  deduct_amount integer;
  tz text;
  pen_today date;
  bal bigint;
  obj uuid;
  detail_json jsonb;
BEGIN
  IF p_timer.id IS NULL OR p_timer.kind <> 'game' THEN
    RETURN;
  END IF;
  act_label := coalesce(nullif(trim(p_timer.activity_label), ''), '游戏');

  IF coalesce(p_kept, false) THEN
    SELECT * INTO h
    FROM public.habits hb
    WHERE hb.family_id = p_family_id
      AND hb.child_id = p_timer.child_id
      AND hb.active
      AND hb.archived_at IS NULL
      AND (trim(hb.name) = '到时间主动结束游戏' OR hb.name LIKE '%主动结束游戏%')
    ORDER BY (trim(hb.name) = '到时间主动结束游戏') DESC, hb.created_at ASC
    LIMIT 1;

    IF FOUND
       AND extract(isodow FROM p_today)::integer = ANY(h.weekdays)
       AND NOT EXISTS (
         SELECT 1 FROM public.rests r
         WHERE r.family_id = p_family_id AND r.child_id = p_timer.child_id AND r.day = p_today
       )
       AND (
         SELECT count(*) FROM public.checkins c
         WHERE c.habit_id = h.id AND c.day = p_today AND c.status IN ('pending', 'approved')
       ) < h.target_count THEN
      INSERT INTO public.checkins (family_id, child_id, habit_id, day, status, stars, reason)
      VALUES (
        p_family_id,
        h.child_id,
        h.id,
        p_today,
        CASE WHEN h.requires_approval THEN 'pending' ELSE 'approved' END,
        h.stars,
        '按约定结束' || act_label || '（自动打卡）'
      )
      RETURNING * INTO ci;

      IF ci.status = 'approved' THEN
        INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
        VALUES (p_family_id, ci.child_id, ci.stars, 'checkin', ci.id);
      END IF;

      INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
      VALUES (p_family_id, auth.uid(), 'play_agreement_auto_checkin', ci.id);
    END IF;
    RETURN;
  END IF;

  SELECT * INTO pen_rule
  FROM public.penalty_rule_versions prv
  WHERE prv.family_id = p_family_id AND trim(prv.name) = '未按约定结束游戏'
  ORDER BY prv.revision DESC
  LIMIT 1;

  IF FOUND AND NOT pen_rule.enabled THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.star_adjustments sa
    WHERE sa.family_id = p_family_id
      AND sa.kind = 'deduction'
      AND sa.detail->>'timer_id' = p_timer.id::text
  ) THEN
    RETURN;
  END IF;

  deduct_amount := coalesce(pen_rule.stars, 1);
  SELECT * INTO rule
  FROM public.star_rule_versions srv
  WHERE srv.family_id = p_family_id AND srv.child_id = p_timer.child_id
  ORDER BY srv.revision DESC
  LIMIT 1;

  tz := coalesce(rule.timezone, p_timezone, 'Asia/Shanghai');
  pen_today := (clock_timestamp() AT TIME ZONE tz)::date;

  SELECT coalesce(sum(l.amount), 0) INTO bal
  FROM public.star_ledger l
  WHERE l.family_id = p_family_id AND l.child_id = p_timer.child_id;

  IF bal < deduct_amount THEN
    RETURN;
  END IF;

  detail_json := jsonb_build_object(
    'source', 'play_agreement_finish',
    'timer_id', p_timer.id,
    'activity_type', coalesce(p_timer.activity_type, 'game'),
    'activity_label', act_label,
    'configured_stars', deduct_amount
  );
  IF pen_rule.id IS NOT NULL THEN
    detail_json := detail_json || jsonb_build_object(
      'peer_rule_id', pen_rule.rule_id,
      'peer_rule_revision', pen_rule.revision,
      'peer_rule_name', pen_rule.name
    );
  END IF;

  obj := private.star_post(
    p_family_id,
    p_timer.child_id,
    'deduction',
    -deduct_amount,
    '未按约定结束' || act_label,
    rule.id,
    pen_today,
    tz,
    NULL,
    detail_json
  );
END $function$;

REVOKE ALL ON FUNCTION private.family_mutate_before_tv(text, jsonb, uuid, text) FROM PUBLIC, anon, authenticated, growth_app;
REVOKE ALL ON FUNCTION private.apply_game_agreement_outcome(uuid, public.timers, boolean, date, text) FROM PUBLIC, anon, authenticated, growth_app;
REVOKE ALL ON FUNCTION public.peer_penalty_save(jsonb, uuid) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.peer_penalty_save(jsonb, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.penalty_rule_save(jsonb, uuid, text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.penalty_rule_save(jsonb, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.family_star_rules_save(jsonb, uuid, text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.family_star_rules_save(jsonb, uuid, text) TO authenticated;

COMMIT;
