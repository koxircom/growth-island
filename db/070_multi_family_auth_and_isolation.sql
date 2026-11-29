-- v1.8.0 Phase 1: Multi-family invite-only isolation, per-user login settings, child cap 4, hardware owner isolation

-- 1. Family isolation flags
ALTER TABLE public.families ADD COLUMN IF NOT EXISTS hardware_owner boolean NOT NULL DEFAULT false;
ALTER TABLE public.families ADD COLUMN IF NOT EXISTS allow_social boolean NOT NULL DEFAULT true;

UPDATE public.families
SET hardware_owner = (owner_id = (SELECT user_id FROM auth.household_login WHERE singleton LIMIT 1));

CREATE OR REPLACE FUNCTION private.assert_hardware_owner(p_family uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_family IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.families WHERE id = p_family AND hardware_owner = true
  ) THEN
    RAISE EXCEPTION 'hardware_not_enabled';
  END IF;
END $function$;
REVOKE ALL ON FUNCTION private.assert_hardware_owner(uuid) FROM PUBLIC, anon, authenticated;

-- 2. Per-user login lockout settings
CREATE TABLE IF NOT EXISTS auth.user_login_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  login_lockout_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON auth.user_login_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON auth.user_login_settings TO growth_app;

INSERT INTO auth.user_login_settings (user_id, login_lockout_enabled)
SELECT
  u.id,
  CASE
    WHEN h.user_id IS NOT NULL THEN COALESCE(h.login_lockout_enabled, false)
    ELSE true
  END
FROM auth.users u
LEFT JOIN auth.household_login h ON h.user_id = u.id AND h.singleton
ON CONFLICT (user_id) DO NOTHING;

-- 3. Invite codes (SHA-256 hashed, revocable, expiring, bounded uses)
CREATE TABLE IF NOT EXISTS auth.family_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  code_hint text NOT NULL,
  note text NOT NULL DEFAULT '',
  max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses BETWEEN 1 AND 50),
  used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON auth.family_invites FROM PUBLIC, anon, authenticated, growth_app;

-- 4. Update auth functions: remove auth.household_login singleton lock-in
CREATE OR REPLACE FUNCTION auth.issue_password_parent(p_session text, p_expected_hash text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE u uuid; f uuid; t text;
BEGIN
  SELECT s.user_id INTO u
  FROM auth.sessions s
  JOIN auth.users a ON a.id = s.user_id
  WHERE s.token_hash = p_session
    AND s.expires_at > now()
    AND a.password_hash = p_expected_hash
  FOR UPDATE OF s;
  IF u IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id INTO f FROM public.families WHERE owner_id = u ORDER BY created_at, id LIMIT 1;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  t := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO private.parent_sessions(token_hash, family_id, user_id, expires_at, auth_session_hash)
  VALUES(encode(extensions.digest(t, 'sha256'), 'hex'), f, u, now() + interval '30 minutes', p_session);
  RETURN t;
END $function$;

CREATE OR REPLACE FUNCTION auth.replace_household_password(p_user uuid, p_hash text, p_token text, p_expected text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended((SELECT email FROM auth.users WHERE id = p_user), 1));
  IF NOT EXISTS (SELECT 1 FROM public.families WHERE owner_id = p_user) THEN
    RAISE EXCEPTION 'family_not_found';
  END IF;
  IF p_hash !~ '^scrypt[$][a-f0-9]{32}[$][a-f0-9]{128}$' THEN RAISE EXCEPTION 'invalid_hash'; END IF;
  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id = p_user AND password_hash = p_expected)
     OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE token_hash = p_token AND user_id = p_user AND expires_at > now()) THEN
    RAISE EXCEPTION 'stale_credentials';
  END IF;
  UPDATE auth.users SET password_hash = p_hash WHERE id = p_user;
  DELETE FROM auth.sessions WHERE user_id = p_user AND token_hash <> p_token;
  DELETE FROM private.parent_sessions WHERE user_id = p_user;
END $function$;

CREATE OR REPLACE FUNCTION public.set_parent_lockout(p_enabled boolean, p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE f uuid; u_email text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL OR NOT private.parent_valid(f, p_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  INSERT INTO auth.user_login_settings (user_id, login_lockout_enabled, updated_at)
  VALUES (auth.uid(), p_enabled, now())
  ON CONFLICT (user_id) DO UPDATE
    SET login_lockout_enabled = EXCLUDED.login_lockout_enabled,
        updated_at = now();
  UPDATE auth.household_login SET login_lockout_enabled = p_enabled WHERE singleton AND user_id = auth.uid();
  SELECT email INTO u_email FROM auth.users WHERE id = auth.uid();
  IF u_email IS NOT NULL THEN
    DELETE FROM auth.login_attempts
    WHERE key_hash = encode(extensions.digest('account:' || u_email, 'sha256'), 'hex');
  END IF;
  RETURN public.get_dashboard();
END $function$;

-- 5. Invite management & registration RPCs
CREATE OR REPLACE FUNCTION public.parent_list_family_invites(p_parent_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE f uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL OR NOT private.parent_valid(f, p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  PERFORM private.assert_hardware_owner(f);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', i.id,
      'code_hint', i.code_hint,
      'note', i.note,
      'max_uses', i.max_uses,
      'used_count', i.used_count,
      'expires_at', i.expires_at,
      'revoked_at', i.revoked_at,
      'created_at', i.created_at
    ) ORDER BY i.created_at DESC, i.id DESC)
    FROM auth.family_invites i
    WHERE i.created_by = auth.uid()
  ), '[]'::jsonb);
END $function$;
REVOKE ALL ON FUNCTION public.parent_list_family_invites(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parent_list_family_invites(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.parent_create_family_invite(
  p_parent_token text,
  p_note text DEFAULT '',
  p_max_uses integer DEFAULT 1,
  p_expires_days integer DEFAULT 7
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  raw_bytes bytea;
  i integer;
  part1 text := '';
  part2 text := '';
  full_code text;
  code_hint text;
  clean_note text;
  exp_at timestamptz;
  inv auth.family_invites%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL OR NOT private.parent_valid(f, p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  PERFORM private.assert_hardware_owner(f);
  IF p_max_uses IS NULL OR p_max_uses < 1 OR p_max_uses > 50 THEN RAISE EXCEPTION 'invalid_request'; END IF;
  IF p_expires_days IS NULL OR p_expires_days < 1 OR p_expires_days > 90 THEN RAISE EXCEPTION 'invalid_request'; END IF;
  clean_note := left(trim(COALESCE(p_note, '')), 60);
  raw_bytes := extensions.gen_random_bytes(8);
  FOR i IN 0..3 LOOP
    part1 := part1 || substr(alphabet, (get_byte(raw_bytes, i) % 32) + 1, 1);
    part2 := part2 || substr(alphabet, (get_byte(raw_bytes, i + 4) % 32) + 1, 1);
  END LOOP;
  full_code := 'ISLAND-' || part1 || '-' || part2;
  code_hint := 'ISLAND-****-' || part2;
  exp_at := clock_timestamp() + make_interval(days => p_expires_days);
  INSERT INTO auth.family_invites(code_hash, code_hint, note, max_uses, expires_at, created_by)
  VALUES (
    encode(extensions.digest(full_code, 'sha256'), 'hex'),
    code_hint,
    clean_note,
    p_max_uses,
    exp_at,
    auth.uid()
  )
  RETURNING * INTO inv;
  INSERT INTO private.audit_log(family_id, actor_id, action, object_id)
  VALUES (f, auth.uid(), 'family_invite_create', inv.id);
  RETURN jsonb_build_object(
    'id', inv.id,
    'code', full_code,
    'code_hint', inv.code_hint,
    'note', inv.note,
    'max_uses', inv.max_uses,
    'used_count', inv.used_count,
    'expires_at', inv.expires_at,
    'revoked_at', inv.revoked_at,
    'created_at', inv.created_at
  );
END $function$;
REVOKE ALL ON FUNCTION public.parent_create_family_invite(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parent_create_family_invite(text, text, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.parent_revoke_family_invite(p_parent_token text, p_invite_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE f uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL OR NOT private.parent_valid(f, p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  PERFORM private.assert_hardware_owner(f);
  IF p_invite_id IS NULL THEN RAISE EXCEPTION 'invalid_request'; END IF;
  UPDATE auth.family_invites
  SET revoked_at = COALESCE(revoked_at, clock_timestamp())
  WHERE id = p_invite_id AND created_by = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_request'; END IF;
  INSERT INTO private.audit_log(family_id, actor_id, action, object_id)
  VALUES (f, auth.uid(), 'family_invite_revoke', p_invite_id);
  RETURN public.parent_list_family_invites(p_parent_token);
END $function$;
REVOKE ALL ON FUNCTION public.parent_revoke_family_invite(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parent_revoke_family_invite(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION auth.register_family_with_invite(
  p_invite_code text,
  p_email text,
  p_password_hash text,
  p_family_name text,
  p_child_nickname text DEFAULT '小探险家',
  p_timezone text DEFAULT 'Asia/Shanghai'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  norm_code text;
  norm_email text;
  clean_family text;
  clean_child text;
  inv auth.family_invites%rowtype;
  u uuid;
  f uuid;
  c uuid;
  dev_tablet uuid;
  dev_tv uuid;
  dev_game uuid;
  names text[] := ARRAY['主动开始写作业','完成一段专注学习','整理书包','整理玩具或书桌','自主阅读','按时睡觉'];
  icons text[] := ARRAY['pencil','timer','backpack','sparkles','book','moon'];
  j integer;
BEGIN
  norm_code := upper(trim(COALESCE(p_invite_code, '')));
  norm_email := lower(trim(COALESCE(p_email, '')));
  clean_family := trim(COALESCE(p_family_name, ''));
  clean_child := trim(COALESCE(p_child_nickname, ''));
  IF length(norm_code) < 6 THEN RAISE EXCEPTION 'invalid_invite_code'; END IF;
  IF length(norm_email) < 3 OR length(norm_email) > 254 OR norm_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
    RAISE EXCEPTION 'invalid_account';
  END IF;
  IF p_password_hash IS NULL OR p_password_hash !~ '^scrypt[$][a-f0-9]{32}[$][a-f0-9]{128}$' THEN
    RAISE EXCEPTION 'invalid_hash';
  END IF;
  IF length(clean_family) < 1 OR length(clean_family) > 40 THEN
    RAISE EXCEPTION 'invalid_family_name';
  END IF;
  IF length(clean_child) < 1 OR length(clean_child) > 20 THEN
    RAISE EXCEPTION 'invalid_child_name';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN
    RAISE EXCEPTION 'invalid_timezone';
  END IF;

  SELECT * INTO inv
  FROM auth.family_invites
  WHERE code_hash = encode(extensions.digest(norm_code, 'sha256'), 'hex')
  FOR UPDATE;
  IF NOT FOUND OR inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_invite_code';
  END IF;
  IF inv.expires_at IS NOT NULL AND inv.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'invite_expired';
  END IF;
  IF inv.used_count >= inv.max_uses THEN
    RAISE EXCEPTION 'invite_exhausted';
  END IF;

  IF EXISTS (SELECT 1 FROM auth.users WHERE email = norm_email) THEN
    RAISE EXCEPTION 'account_already_exists';
  END IF;

  INSERT INTO auth.users(email, password_hash)
  VALUES (norm_email, p_password_hash)
  RETURNING id INTO u;

  INSERT INTO auth.user_login_settings(user_id, login_lockout_enabled)
  VALUES (u, true);

  INSERT INTO public.families(owner_id, name, timezone, hardware_owner, allow_social)
  VALUES (u, clean_family, p_timezone, false, true)
  RETURNING id INTO f;

  INSERT INTO private.parent_security(family_id, pin_hash)
  VALUES (f, extensions.crypt(encode(extensions.gen_random_bytes(16), 'hex'), extensions.gen_salt('bf', 10)));

  INSERT INTO public.children(family_id, nickname, avatar, color)
  VALUES (f, clean_child, 'fox', '#40A99A')
  RETURNING id INTO c;

  FOR j IN 1..6 LOOP
    INSERT INTO public.habits(family_id, child_id, name, icon, stars, target_minutes, requires_approval)
    VALUES (
      f, c, names[j], icons[j],
      CASE WHEN j IN (1, 2) THEN 2 ELSE 1 END,
      CASE WHEN j = 2 THEN 15 WHEN j = 5 THEN 10 ELSE 0 END,
      j = 6
    );
  END LOOP;

  INSERT INTO public.rewards(family_id, name, cost, icon)
  VALUES (f, '一起搭积木', 12, 'blocks'), (f, '选择周末亲子活动', 25, 'sun'), (f, '一起读一本新故事', 8, 'book');

  INSERT INTO public.family_devices(family_id, name, active) VALUES (f, '平板', true) RETURNING id INTO dev_tablet;
  INSERT INTO public.family_devices(family_id, name, active) VALUES (f, '电视', true) RETURNING id INTO dev_tv;
  INSERT INTO public.family_devices(family_id, name, active) VALUES (f, '游戏时间', true) RETURNING id INTO dev_game;

  INSERT INTO public.play_agreement_rates(family_id, activity_type, label, stars_per_unit, unit_minutes, default_minutes, device_id, sort_order)
  VALUES
    (f, 'tablet', '平板', 10, 45, 45, dev_tablet, 1),
    (f, 'tv', '电视', 6, 45, 45, dev_tv, 2),
    (f, 'switch', '游戏时间', 10, 60, 60, dev_game, 3);

  UPDATE auth.family_invites SET used_count = used_count + 1 WHERE id = inv.id;

  RETURN jsonb_build_object('user_id', u, 'email', norm_email, 'family_id', f);
END $function$;
REVOKE ALL ON FUNCTION auth.register_family_with_invite(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.register_family_with_invite(text, text, text, text, text, text) TO growth_app;

-- 6. Child limit 2 -> 4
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
 if (select count(*) from public.children where family_id=f)>=4 then raise exception 'four_children_maximum'; end if;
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
end $function$
;

-- 7. Hardware isolation in family_mutate and parent switch/test RPCs
CREATE OR REPLACE FUNCTION public.family_mutate(p_action text, p_payload jsonb, p_request_id uuid, p_parent_token text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f uuid; c uuid;
BEGIN
 f:=private.owned_family();
 PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
  IF f IS NOT NULL AND p_action IN ('switch_bind','tv_bind','tv_config_save') THEN PERFORM private.assert_hardware_owner(f); END IF;
 IF f IS NOT NULL AND p_action IN ('habit_save','habit_delete') AND NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
 IF p_action IN ('redeem','device_time_start','redeem_undo','device_time_extend','device_time_stop') THEN
  IF p_action IN ('redeem','device_time_start') THEN c:=(p_payload->>'child_id')::uuid;
  ELSIF p_action='redeem_undo' THEN SELECT child_id INTO c FROM public.redemptions WHERE id=(p_payload->>'id')::uuid AND family_id=f;

  ELSE
   SELECT child_id INTO c FROM private.switch_sessions WHERE id=(p_payload->>'id')::uuid AND family_id=f;
   IF c IS NULL THEN SELECT child_id INTO c FROM private.tv_sessions WHERE id=(p_payload->>'id')::uuid AND family_id=f; END IF;
   IF c IS NULL THEN SELECT child_id INTO c FROM public.device_usage_sessions WHERE id=(p_payload->>'id')::uuid AND family_id=f; END IF;
  END IF;
  PERFORM private.child_spending_guard(f,c,p_parent_token);
 END IF;
 RETURN private.family_mutate_before_child_password(p_action,p_payload,p_request_id,p_parent_token);
END $function$
;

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
  PERFORM private.assert_hardware_owner(f);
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
END $function$
;

CREATE OR REPLACE FUNCTION public.get_switch_test_status(p_parent_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f uuid; g private.switch_test_authorization; h private.switch_test_hold;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
 f:=private.owned_family();
 IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  PERFORM private.assert_hardware_owner(f);
 SELECT * INTO g FROM private.switch_test_authorization WHERE singleton AND owner_id=auth.uid() AND family_id=f;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO h FROM private.switch_test_hold WHERE request_id=g.request_id AND family_id=f;
 RETURN jsonb_build_object('operationId',g.request_id,'seconds',600,
 'status',CASE WHEN h.request_id IS NOT NULL THEN h.phase WHEN g.revoked THEN 'revoked'
 WHEN clock_timestamp()<g.not_before OR clock_timestamp()>=g.expires_at THEN 'expired' ELSE 'ready' END);
END $function$
;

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
  PERFORM private.assert_hardware_owner(f);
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
END $function$
;

CREATE OR REPLACE FUNCTION public.parent_switch_extend(p_parent_token text, p_binding_id uuid, p_seconds integer, p_request_id uuid)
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
  PERFORM private.assert_hardware_owner(f);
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
END $function$
;

CREATE OR REPLACE FUNCTION public.parent_switch_open(p_parent_token text, p_binding_id uuid, p_seconds integer, p_request_id uuid)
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
  PERFORM private.assert_hardware_owner(f);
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
END $function$
;

CREATE OR REPLACE FUNCTION public.request_switch_test(p_parent_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE g private.switch_test_authorization; b private.switch_binding; f uuid; h jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required';END IF;
 f:=private.owned_family();
 IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required';END IF;
  PERFORM private.assert_hardware_owner(f);
 -- Global lock order shared with dispatch and terminal reconciliation.
 PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
 SELECT * INTO b FROM private.switch_binding WHERE singleton FOR UPDATE;
 SELECT * INTO g FROM private.switch_test_authorization WHERE singleton FOR UPDATE;
 IF NOT FOUND OR g.owner_id<>auth.uid() OR g.family_id<>f OR g.revoked THEN RAISE EXCEPTION 'test_not_authorized';END IF;
 -- Replays are read-only, including after deadline. Never mint another request ID.
 SELECT to_jsonb(x) INTO h FROM private.switch_test_hold x WHERE request_id=g.request_id;
 IF h IS NULL THEN
  IF clock_timestamp()<g.not_before OR clock_timestamp()>=g.expires_at THEN RAISE EXCEPTION 'test_authorization_expired';END IF;
  IF b.family_id IS DISTINCT FROM g.family_id OR b.binding_id IS DISTINCT FROM g.binding_id
   OR b.device_id IS DISTINCT FROM g.device_id OR b.console_id IS DISTINCT FROM g.console_id THEN RAISE EXCEPTION 'test_binding_changed';END IF;
  h:=private.switch_test_admit(g.request_id,g.family_id,g.binding_id,g.expires_at);
 END IF;
 IF (h->>'family_id')::uuid IS DISTINCT FROM g.family_id OR (h->>'binding_id')::uuid IS DISTINCT FROM g.binding_id
 OR (h->>'device_id')::uuid IS DISTINCT FROM g.device_id OR h->>'console_id' IS DISTINCT FROM g.console_id
 OR (h->>'seconds')::int IS DISTINCT FROM 600 THEN RAISE EXCEPTION 'test_scope_conflict';END IF;
 -- No child identifiers, wallet data, raw signed packets, keys or transport details.
 RETURN jsonb_build_object('operationId',g.request_id,'seconds',600,'status',h->>'phase');
END $function$
;

-- 8. Dashboard enrichment & non-owner hardware scrubbing
DO $$
BEGIN
  IF to_regprocedure('private.get_dashboard_before_v180()') IS NULL THEN
    ALTER FUNCTION public.get_dashboard() RENAME TO get_dashboard_before_v180;
    ALTER FUNCTION public.get_dashboard_before_v180() SET SCHEMA private;
    REVOKE ALL ON FUNCTION private.get_dashboard_before_v180() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  result jsonb;
  f uuid;
  hw boolean := false;
  soc boolean := true;
  lockout boolean := false;
  acct text := '';
BEGIN
  result := private.get_dashboard_before_v180();
  f := private.owned_family();
  IF f IS NULL OR result IS NULL OR result->'family' IS NULL THEN
    RETURN result;
  END IF;
  SELECT
    fam.hardware_owner,
    fam.allow_social,
    COALESCE(s.login_lockout_enabled, COALESCE(h.login_lockout_enabled, true)),
    COALESCE(u.email, '')
  INTO hw, soc, lockout, acct
  FROM public.families fam
  LEFT JOIN auth.users u ON u.id = fam.owner_id
  LEFT JOIN auth.user_login_settings s ON s.user_id = fam.owner_id
  LEFT JOIN auth.household_login h ON h.user_id = fam.owner_id AND h.singleton
  WHERE fam.id = f;

  result := jsonb_set(result, '{family,hardware_owner}', to_jsonb(COALESCE(hw, false)), true);
  result := jsonb_set(result, '{family,allow_social}', to_jsonb(COALESCE(soc, true)), true);
  result := jsonb_set(result, '{family,login_lockout_enabled}', to_jsonb(COALESCE(lockout, false)), true);
  result := jsonb_set(result, '{family,account}', to_jsonb(COALESCE(acct, '')), true);

  IF NOT COALESCE(hw, false) THEN
    result := result || jsonb_build_object(
      'tv_settings', NULL,
      'tv_status', NULL,
      'tv_sessions', '[]'::jsonb,
      'switch_settings', NULL,
      'switch_status', NULL,
      'switch_consoles', '[]'::jsonb,
      'switch_sessions', '[]'::jsonb
    );
  END IF;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.get_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard() TO authenticated;
