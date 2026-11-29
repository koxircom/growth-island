BEGIN;

-- Auto check in "到时间主动结束游戏" when keeping a game agreement, and auto-deduct
-- 1 star via "未按约定结束游戏" when breaking a game agreement (or overtime > 60s).

-- 1) Seed enabled 1-star penalty rule "未按约定结束游戏" for existing families with children.
INSERT INTO public.penalty_rule_versions (family_id, rule_id, revision, name, description, stars, enabled)
SELECT f.id, gen_random_uuid(), 1, '未按约定结束游戏', '到时间未按约定主动结束游戏，自动扣 1 颗星', 1, true
FROM public.families f
WHERE EXISTS (SELECT 1 FROM public.children c WHERE c.family_id = f.id)
  AND NOT EXISTS (
    SELECT 1 FROM public.penalty_rule_versions prv
    WHERE prv.family_id = f.id AND trim(prv.name) = '未按约定结束游戏'
  );

-- 2) Guarantee at most one auto deduction per timer_id.
CREATE UNIQUE INDEX IF NOT EXISTS star_timer_penalty_once
  ON public.star_adjustments (family_id, (detail->>'timer_id'))
  WHERE kind = 'deduction' AND detail ? 'timer_id';

-- 3) Apply post-finish outcome for game agreement timers without blocking timer completion.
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
  day_start timestamptz;
  cap integer;
  used integer;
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
  day_start := pen_today::timestamp AT TIME ZONE tz;
  cap := coalesce(rule.deduction_limit, 3);

  SELECT coalesce(sum(-a.amount), 0) INTO used
  FROM public.star_adjustments a
  WHERE a.child_id = p_timer.child_id
    AND a.family_id = p_family_id
    AND a.kind = 'deduction'
    AND (a.created_at >= day_start OR a.created_at > clock_timestamp() - interval '24 hours');

  IF used + deduct_amount > cap THEN
    RETURN;
  END IF;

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

REVOKE ALL ON FUNCTION private.apply_game_agreement_outcome(uuid, public.timers, boolean, date, text) FROM PUBLIC, anon, authenticated, growth_app;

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
 if bal<secs then raise exception 'insufficient_device_time'; end if;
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
 if bal<secs then raise exception 'insufficient_device_time'; end if;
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

REVOKE ALL ON FUNCTION private.family_mutate_before_star_rules(text, jsonb, uuid, text) FROM PUBLIC, anon, authenticated, growth_app;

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

REVOKE ALL ON FUNCTION public.play_agreement_mutate(text, jsonb, uuid, text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.play_agreement_mutate(text, jsonb, uuid, text) TO authenticated;

COMMIT;
