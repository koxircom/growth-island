BEGIN;

-- 1) Per-child idle/offline auto-fishing toggle (default ON) & start date boundary.
ALTER TABLE public.child_world_progress
  ADD COLUMN IF NOT EXISTS auto_fishing_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE public.child_world_progress
  ADD COLUMN IF NOT EXISTS auto_fishing_since date NOT NULL DEFAULT date '2026-11-29';

-- 2) Track catch provenance ('manual' | 'idle_auto' | 'offline_auto').
ALTER TABLE public.child_fishing_catches
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';

ALTER TABLE public.child_fishing_catches
  DROP CONSTRAINT IF EXISTS child_fishing_catches_source_check;

ALTER TABLE public.child_fishing_catches
  ADD CONSTRAINT child_fishing_catches_source_check
  CHECK (source IN ('manual', 'idle_auto', 'offline_auto'));

-- 3) Internal shared fishing execution helper (handles manual, idle_auto, and offline_auto).
CREATE OR REPLACE FUNCTION private.perform_fishing_cast(
  p_family_id uuid,
  p_child_id uuid,
  p_day date,
  p_do_reward boolean,
  p_source text,
  p_request_id uuid DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS public.child_fishing_catches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  bal integer;
  existing_row public.child_fishing_catches%rowtype;
  rnd bytea;
  r_tier integer;
  r_pick integer;
  r_size integer;
  t_common integer;
  t_uncommon integer;
  t_rare integer;
  t_epic integer;
  t_super integer;
  tier integer;
  bal_boost integer;
  min_cm integer; max_cm integer;
  min_g integer; max_g integer;
  size_pct numeric;
  v_fish_id text;
  v_fish_name text;
  v_rarity text;
  v_stars integer;
  v_cm integer;
  v_g integer;
  v_id uuid;
  v_actor uuid;
  v_do_reward boolean := coalesce(p_do_reward, false);
BEGIN
  IF v_do_reward THEN
    SELECT * INTO existing_row
    FROM public.child_fishing_catches
    WHERE child_id = p_child_id AND day = p_day AND is_rewarded
    LIMIT 1;
    IF FOUND THEN
      RETURN existing_row;
    END IF;
  END IF;

  SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO bal
  FROM public.star_ledger
  WHERE family_id = p_family_id AND child_id = p_child_id;

  rnd := extensions.gen_random_bytes(8);
  r_tier := (get_byte(rnd, 0) * 256 + get_byte(rnd, 1)) % 100;
  r_pick := get_byte(rnd, 2) % 2;
  r_size := (get_byte(rnd, 4) * 256 + get_byte(rnd, 5)) % 101;

  -- Higher in-hand balance increases probabilities for rewarded star fish and giant specimens.
  IF bal >= 200 THEN
    t_common := 15; t_uncommon := 33; t_rare := 58; t_epic := 80; t_super := 92;
  ELSIF bal >= 120 THEN
    t_common := 22; t_uncommon := 44; t_rare := 70; t_epic := 88; t_super := 96;
  ELSIF bal >= 80 THEN
    t_common := 30; t_uncommon := 56; t_rare := 80; t_epic := 93; t_super := 98;
  ELSIF bal >= 60 THEN
    t_common := 40; t_uncommon := 70; t_rare := 90; t_epic := 98; t_super := 100;
  ELSIF bal >= 40 THEN
    t_common := 52; t_uncommon := 82; t_rare := 96; t_epic := 100; t_super := 100;
  ELSIF bal >= 20 THEN
    t_common := 65; t_uncommon := 93; t_rare := 100; t_epic := 100; t_super := 100;
  ELSE
    t_common := 82; t_uncommon := 98; t_rare := 100; t_epic := 100; t_super := 100;
  END IF;

  IF r_tier < t_common THEN
    tier := 0;
  ELSIF r_tier < t_uncommon THEN
    tier := 1;
  ELSIF r_tier < t_rare THEN
    tier := 2;
  ELSIF r_tier < t_epic THEN
    tier := 3;
  ELSIF r_tier < t_super THEN
    tier := 4;
  ELSE
    tier := 5;
  END IF;

  IF tier = 0 THEN
    v_rarity := 'common'; v_stars := 0;
    CASE (get_byte(rnd, 3) % 4)
      WHEN 0 THEN v_fish_id := 'sardine'; v_fish_name := '海风小沙丁'; min_cm := 14; max_cm := 26; min_g := 80; max_g := 220;
      WHEN 1 THEN v_fish_id := 'clownfish'; v_fish_name := '珊瑚小丑鱼'; min_cm := 12; max_cm := 22; min_g := 90; max_g := 240;
      WHEN 2 THEN v_fish_id := 'puffer'; v_fish_name := '彩虹泡泡鱼'; min_cm := 18; max_cm := 34; min_g := 220; max_g := 580;
      ELSE v_fish_id := 'star_shell'; v_fish_name := '星纹海螺'; min_cm := 10; max_cm := 20; min_g := 110; max_g := 320;
    END CASE;
  ELSIF tier = 1 THEN
    v_rarity := 'uncommon'; v_stars := 1;
    IF r_pick = 0 THEN
      v_fish_id := 'silver_crucian'; v_fish_name := '银星鲫鱼'; min_cm := 26; max_cm := 44; min_g := 450; max_g := 1150;
    ELSE
      v_fish_id := 'amber_lantern'; v_fish_name := '琥珀灯笼鱼'; min_cm := 28; max_cm := 48; min_g := 520; max_g := 1350;
    END IF;
  ELSIF tier = 2 THEN
    v_rarity := 'rare'; v_stars := 2;
    IF r_pick = 0 THEN
      v_fish_id := 'moon_koi'; v_fish_name := '月光锦鲤'; min_cm := 45; max_cm := 76; min_g := 1600; max_g := 3800;
    ELSE
      v_fish_id := 'jade_grouper'; v_fish_name := '翡翠石斑鱼'; min_cm := 52; max_cm := 88; min_g := 2200; max_g := 5200;
    END IF;
  ELSIF tier = 3 THEN
    v_rarity := 'epic'; v_stars := 3;
    IF r_pick = 0 THEN
      v_fish_id := 'gold_bream'; v_fish_name := '黄金皇冠鲷'; min_cm := 78; max_cm := 128; min_g := 4800; max_g := 10800;
    ELSE
      v_fish_id := 'sapphire_marlin'; v_fish_name := '蓝宝石剑鱼'; min_cm := 105; max_cm := 168; min_g := 8500; max_g := 18500;
    END IF;
  ELSIF tier = 4 THEN
    v_rarity := 'legendary'; v_stars := 4;
    v_fish_id := 'star_whale'; v_fish_name := '星辉幼鲸'; min_cm := 165; max_cm := 255; min_g := 24000; max_g := 48000;
  ELSE
    v_rarity := 'legendary'; v_stars := 5;
    v_fish_id := 'dragon_arowana'; v_fish_name := '深海星辰龙鱼'; min_cm := 220; max_cm := 330; min_g := 36000; max_g := 72000;
  END IF;

  bal_boost := least(25, bal / 10);
  size_pct := least(1.0, (r_size::numeric + bal_boost::numeric) / 125.0);
  v_cm := round(min_cm + (max_cm - min_cm) * size_pct)::integer;
  v_g := round(min_g + (max_g - min_g) * size_pct)::integer;

  IF NOT v_do_reward THEN
    v_stars := 0;
  END IF;

  INSERT INTO public.child_fishing_catches (
    family_id, child_id, request_id, day, is_rewarded, source,
    fish_id, fish_name, rarity, size_cm, weight_g, stars_awarded, balance_at_cast
  ) VALUES (
    p_family_id, p_child_id, p_request_id, p_day, v_do_reward, coalesce(p_source, 'manual'),
    v_fish_id, v_fish_name, v_rarity, v_cm, v_g, v_stars, bal
  )
  RETURNING id INTO v_id;

  IF v_do_reward AND v_stars > 0 THEN
    INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
    VALUES (p_family_id, p_child_id, v_stars, 'star_fishing', v_id);
  END IF;

  v_actor := coalesce(p_actor_id, (SELECT owner_id FROM public.families WHERE id = p_family_id));
  IF v_actor IS NOT NULL THEN
    INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
    VALUES (p_family_id, v_actor, 'world_fishing_cast', v_id);
  END IF;

  SELECT * INTO existing_row FROM public.child_fishing_catches WHERE id = v_id;
  RETURN existing_row;
END $function$;

REVOKE ALL ON FUNCTION private.perform_fishing_cast(uuid, uuid, date, boolean, text, uuid, uuid) FROM PUBLIC, anon, authenticated, growth_app;

-- 4) Replace public.world_fishing_cast to accept p_source ('manual' | 'idle_auto').
DROP FUNCTION IF EXISTS public.world_fishing_cast(uuid, boolean, uuid);

CREATE OR REPLACE FUNCTION public.world_fishing_cast(
  p_child_id uuid,
  p_practice boolean DEFAULT false,
  p_request_id uuid DEFAULT NULL,
  p_source text DEFAULT 'manual'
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
  bal integer;
  new_bal integer;
  already_rewarded boolean;
  do_reward boolean;
  v_source text := coalesce(nullif(trim(p_source), ''), 'manual');
  v_auto_enabled boolean := true;
  existing_row public.child_fishing_catches%rowtype;
  prior private.mutation_requests%rowtype;
  h text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF v_source NOT IN ('manual', 'idle_auto') THEN RAISE EXCEPTION 'invalid_request'; END IF;

  SELECT id, timezone INTO f, tz FROM public.families WHERE owner_id = auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_child_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.children WHERE id = p_child_id AND family_id = f) THEN
    RAISE EXCEPTION 'child_not_found';
  END IF;

  IF v_source = 'idle_auto' THEN
    SELECT coalesce(auto_fishing_enabled, true) INTO v_auto_enabled
    FROM public.child_world_progress
    WHERE child_id = p_child_id;
    IF NOT coalesce(v_auto_enabled, true) THEN
      RAISE EXCEPTION 'auto_fishing_disabled';
    END IF;
  END IF;

  IF p_request_id IS NOT NULL THEN
    h := encode(
      extensions.digest(
        jsonb_build_object('child_id', p_child_id, 'practice', coalesce(p_practice, false), 'source', v_source)::text,
        'sha256'
      ),
      'hex'
    );
    SELECT * INTO prior FROM private.mutation_requests WHERE family_id = f AND request_id = p_request_id;
    IF FOUND THEN
      IF prior.action <> 'world_fishing_cast' OR prior.payload_hash <> h THEN
        RAISE EXCEPTION 'idempotency_conflict';
      END IF;
      SELECT * INTO existing_row FROM public.child_fishing_catches WHERE child_id = p_child_id AND request_id = p_request_id;
      IF FOUND THEN
        SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO bal
        FROM public.star_ledger
        WHERE family_id = f AND child_id = p_child_id;
        RETURN jsonb_build_object('catch', to_jsonb(existing_row), 'balance', bal);
      END IF;
    END IF;
  END IF;

  today := (clock_timestamp() AT TIME ZONE tz)::date;
  already_rewarded := EXISTS(SELECT 1 FROM public.child_fishing_catches WHERE child_id = p_child_id AND day = today AND is_rewarded);
  do_reward := NOT coalesce(p_practice, false) AND NOT already_rewarded;

  existing_row := private.perform_fishing_cast(f, p_child_id, today, do_reward, v_source, p_request_id, auth.uid());

  IF p_request_id IS NOT NULL THEN
    INSERT INTO private.mutation_requests (family_id, request_id, action, payload_hash)
    VALUES (f, p_request_id, 'world_fishing_cast', h)
    ON CONFLICT DO NOTHING;
  END IF;

  SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO new_bal
  FROM public.star_ledger
  WHERE family_id = f AND child_id = p_child_id;

  RETURN jsonb_build_object('catch', to_jsonb(existing_row), 'balance', new_bal);
END $function$;

REVOKE ALL ON FUNCTION public.world_fishing_cast(uuid, boolean, uuid, text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.world_fishing_cast(uuid, boolean, uuid, text) TO authenticated;

-- 5) Per-child toggle RPC for idle/offline auto-fishing.
CREATE OR REPLACE FUNCTION public.world_fishing_set_auto(
  p_child_id uuid,
  p_enabled boolean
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
  cur_bal integer;
  cur_lvl integer;
  v_enabled boolean := coalesce(p_enabled, true);
  v_prev_enabled boolean;
  v_since date;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id, timezone INTO f, tz FROM public.families WHERE owner_id = auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_child_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.children WHERE id = p_child_id AND family_id = f) THEN
    RAISE EXCEPTION 'child_not_found';
  END IF;

  today := (clock_timestamp() AT TIME ZONE tz)::date;

  SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO cur_bal
  FROM public.star_ledger
  WHERE family_id = f AND child_id = p_child_id;

  cur_lvl := private.world_territory_level(cur_bal);

  SELECT auto_fishing_enabled, auto_fishing_since
  INTO v_prev_enabled, v_since
  FROM public.child_world_progress
  WHERE child_id = p_child_id;

  INSERT INTO public.child_world_progress (
    child_id, family_id, peak_balance, unlocked_level,
    auto_fishing_enabled, auto_fishing_since, updated_at
  ) VALUES (
    p_child_id, f, cur_bal, cur_lvl,
    v_enabled, greatest(today, date '2026-11-29'), now()
  )
  ON CONFLICT (child_id) DO UPDATE
    SET auto_fishing_enabled = v_enabled,
        auto_fishing_since = CASE
          WHEN v_enabled AND coalesce(public.child_world_progress.auto_fishing_enabled, false) = false
            THEN greatest(today, public.child_world_progress.auto_fishing_since)
          ELSE public.child_world_progress.auto_fishing_since
        END,
        updated_at = now();

  INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
  VALUES (f, auth.uid(), CASE WHEN v_enabled THEN 'world_fishing_auto_on' ELSE 'world_fishing_auto_off' END, p_child_id);

  RETURN jsonb_build_object('auto_fishing_enabled', v_enabled);
END $function$;

REVOKE ALL ON FUNCTION public.world_fishing_set_auto(uuid, boolean) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.world_fishing_set_auto(uuid, boolean) TO authenticated;

-- 6) Internal offline catch-up helper for missed past days.
CREATE OR REPLACE FUNCTION private.settle_offline_fishing_day(
  p_family_id uuid,
  p_child_id uuid,
  p_day date,
  p_actor_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_enabled boolean := true;
  v_since date := date '2026-11-29';
BEGIN
  SELECT coalesce(auto_fishing_enabled, true), coalesce(auto_fishing_since, date '2026-11-29')
  INTO v_enabled, v_since
  FROM public.child_world_progress
  WHERE child_id = p_child_id;

  IF NOT coalesce(v_enabled, true) OR p_day < v_since THEN
    RETURN false;
  END IF;

  IF EXISTS(
    SELECT 1 FROM public.child_fishing_catches
    WHERE child_id = p_child_id AND day = p_day AND is_rewarded
  ) THEN
    RETURN false;
  END IF;

  PERFORM private.perform_fishing_cast(p_family_id, p_child_id, p_day, true, 'offline_auto', NULL, p_actor_id);
  RETURN true;
END $function$;

REVOKE ALL ON FUNCTION private.settle_offline_fishing_day(uuid, uuid, date, uuid) FROM PUBLIC, anon, authenticated, growth_app;

-- 7) Request-path catch-up RPC (fast no-lock check first, settles up to 7 past missed days when enabled).
CREATE OR REPLACE FUNCTION public.world_fishing_settle_offline()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  v_owner uuid;
  tz text;
  today date;
  has_pending boolean := false;
  c_row record;
  d date;
  start_day date;
  settled integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id, owner_id, timezone INTO f, v_owner, tz FROM public.families WHERE owner_id = auth.uid();
  IF f IS NULL THEN RETURN 0; END IF;

  today := (clock_timestamp() AT TIME ZONE tz)::date;

  SELECT EXISTS(
    SELECT 1
    FROM public.children c
    LEFT JOIN public.child_world_progress wp ON wp.child_id = c.id
    WHERE c.family_id = f
      AND coalesce(wp.auto_fishing_enabled, true)
      AND greatest(today - 7, coalesce(wp.auto_fishing_since, date '2026-11-29')) <= today - 1
      AND EXISTS(
        SELECT 1
        FROM generate_series(
          greatest(today - 7, coalesce(wp.auto_fishing_since, date '2026-11-29')),
          today - 1,
          interval '1 day'
        ) g(day_val)
        WHERE NOT EXISTS(
          SELECT 1 FROM public.child_fishing_catches fc
          WHERE fc.child_id = c.id AND fc.day = g.day_val::date AND fc.is_rewarded
        )
      )
  ) INTO has_pending;

  IF NOT has_pending THEN
    RETURN 0;
  END IF;

  PERFORM 1 FROM public.families WHERE id = f FOR UPDATE;

  FOR c_row IN
    SELECT c.id AS child_id, coalesce(wp.auto_fishing_enabled, true) AS enabled,
           coalesce(wp.auto_fishing_since, date '2026-11-29') AS since_day
    FROM public.children c
    LEFT JOIN public.child_world_progress wp ON wp.child_id = c.id
    WHERE c.family_id = f
    ORDER BY c.created_at, c.id
  LOOP
    IF NOT c_row.enabled THEN CONTINUE; END IF;
    start_day := greatest(today - 7, c_row.since_day);
    d := start_day;
    WHILE d <= today - 1 LOOP
      IF private.settle_offline_fishing_day(f, c_row.child_id, d, v_owner) THEN
        settled := settled + 1;
      END IF;
      d := d + 1;
    END LOOP;
  END LOOP;

  RETURN settled;
END $function$;

REVOKE ALL ON FUNCTION public.world_fishing_settle_offline() FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.world_fishing_settle_offline() TO authenticated;

-- 8) Integrate offline fishing catch-up into private.settle_star_family(f) daily settlement.
CREATE OR REPLACE FUNCTION private.settle_star_family(f uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_owner_id uuid;
  cur private.star_settlement_cursor%rowtype;
  rule public.star_rule_versions%rowtype;
  d date; w date; today date; cutoff timestamptz; starts timestamptz;
  hid uuid; h jsonb; n integer; qualified integer; award integer; used integer;
  low bigint; opening bigint; avg_bal numeric; count_days integer; count_weeks integer;
  processed integer := 0; details jsonb; state_details jsonb;
  habits_snapshot jsonb; rests_snapshot jsonb; checkins_snapshot jsonb;
BEGIN
  SELECT owner_id INTO v_owner_id FROM public.families WHERE id = f;

  FOR cur IN
    SELECT * FROM private.star_settlement_cursor c
    WHERE family_id = f
      AND (
        last_day < least((clock_timestamp() AT TIME ZONE timezone)::date, coalesce(end_day, 'infinity'::date)) - 1
        OR last_week + 14 <= least((clock_timestamp() AT TIME ZONE timezone)::date, coalesce(end_week, 'infinity'::date))
      )
    ORDER BY last_day, id LIMIT 1
  LOOP
    today := (clock_timestamp() AT TIME ZONE cur.timezone)::date;
    d := cur.last_day + 1;
    count_days := 0;
    WHILE d < least(today, coalesce(cur.end_day, today)) AND count_days < 7 LOOP
      SELECT * INTO rule FROM public.star_rule_versions
      WHERE epoch_id = cur.id AND child_id = cur.child_id AND effective_day <= d
      ORDER BY revision DESC LIMIT 1;
      cutoff := ((d + 1)::timestamp AT TIME ZONE cur.timezone);
      state_details := '[]';
      IF rule.id IS NOT NULL AND rule.streak_enabled THEN
        SELECT coalesce(jsonb_agg(x), '[]') INTO habits_snapshot FROM private.star_sources_at(f, 'habit_versions', cutoff) x;
        SELECT coalesce(jsonb_agg(x), '[]') INTO rests_snapshot FROM private.star_sources_at(f, 'rests', cutoff, d) x;
        SELECT coalesce(jsonb_agg(x), '[]') INTO checkins_snapshot FROM private.star_sources_at(f, 'checkins', cutoff, d) x;
        UPDATE private.star_streak_state SET consecutive = 0
        WHERE epoch_id = cur.id AND child_id = cur.child_id AND NOT (habit_id = ANY(rule.habit_ids));
        FOREACH hid IN ARRAY rule.habit_ids LOOP
          SELECT x INTO h FROM jsonb_array_elements(habits_snapshot) x
          WHERE (x->>'habit_id')::uuid = hid AND (x->>'effective_day')::date <= d
          ORDER BY (x->>'effective_day')::date DESC LIMIT 1;
          INSERT INTO private.star_streak_state(epoch_id, child_id, habit_id)
          VALUES (cur.id, cur.child_id, hid) ON CONFLICT DO NOTHING;
          IF h IS NULL OR NOT (h->>'active')::boolean OR (h->>'archived')::boolean THEN
            UPDATE private.star_streak_state SET consecutive = 0
            WHERE epoch_id = cur.id AND child_id = cur.child_id AND habit_id = hid;
            CONTINUE;
          END IF;
          IF EXISTS(SELECT 1 FROM jsonb_array_elements(rests_snapshot) x WHERE (x->>'child_id')::uuid = cur.child_id AND (x->>'day')::date = d)
            OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(h->'weekdays') wd WHERE wd::integer = extract(isodow FROM d)::integer) THEN
            CONTINUE;
          END IF;
          SELECT count(*) INTO qualified FROM jsonb_array_elements(checkins_snapshot) x
          WHERE (x->>'habit_id')::uuid = hid AND (x->>'day')::date = d AND x->>'status' = 'approved';
          UPDATE private.star_streak_state
          SET consecutive = CASE WHEN qualified >= (h->>'target_count')::integer THEN consecutive + 1 ELSE 0 END
          WHERE epoch_id = cur.id AND child_id = cur.child_id AND habit_id = hid
          RETURNING consecutive INTO n;
          award := CASE WHEN n = 3 THEN 1 WHEN n >= 7 AND n % 7 = 0 THEN 2 ELSE 0 END;
          w := d - (extract(isodow FROM d)::integer - 1);
          SELECT coalesce(sum(amount), 0) INTO used FROM public.star_adjustments
          WHERE child_id = cur.child_id AND kind = 'streak' AND period_day >= w AND period_day < w + 7;
          award := least(award, greatest(0, 3 - used));
          IF award > 0 THEN
            PERFORM private.star_post(
              f, cur.child_id, 'streak', award, '连续完成约定奖励',
              rule.id, d, cur.timezone, hid,
              jsonb_build_object('consecutive', n, 'habit_name', h->>'name')
            );
          END IF;
          state_details := state_details || jsonb_build_array(
            jsonb_build_object('habit_id', hid, 'consecutive', n, 'approved', qualified, 'target_count', h->'target_count', 'award', award)
          );
        END LOOP;
      ELSE
        UPDATE private.star_streak_state SET consecutive = 0 WHERE epoch_id = cur.id AND child_id = cur.child_id;
      END IF;

      -- Offline auto-fishing fallback for any missed past day (effective from auto_fishing_since >= 2026-11-29).
      PERFORM private.settle_offline_fishing_day(f, cur.child_id, d, v_owner_id);

      INSERT INTO public.star_settlements(family_id, child_id, kind, period_day, rule_id, detail)
      VALUES (f, cur.child_id, 'day', d, rule.id, jsonb_build_object('habits', state_details, 'enabled', coalesce(rule.streak_enabled, false)));
      UPDATE private.star_settlement_cursor SET last_day = d WHERE id = cur.id;
      d := d + 1; count_days := count_days + 1; processed := processed + 1;
    END LOOP;

    w := cur.last_week + 7;
    count_weeks := 0;
    WHILE w + 7 <= least(today, coalesce(cur.end_week, today)) AND count_weeks < 1 LOOP
      SELECT * INTO rule FROM public.star_rule_versions
      WHERE epoch_id = cur.id AND child_id = cur.child_id AND effective_week <= w
      ORDER BY revision DESC LIMIT 1;
      starts := (w::timestamp AT TIME ZONE cur.timezone);
      cutoff := ((w + 7)::timestamp AT TIME ZONE cur.timezone);
      opening := NULL; low := NULL; avg_bal := NULL; award := 0;
      IF rule.id IS NOT NULL AND rule.savings_enabled THEN
        SELECT balance INTO opening FROM private.star_balance_samples
        WHERE child_id = cur.child_id AND observed_at <= starts
        ORDER BY observed_at DESC, seq DESC LIMIT 1;
        IF opening IS NOT NULL THEN
          SELECT least(opening, coalesce(min(balance), opening)) INTO low
          FROM private.star_balance_samples
          WHERE child_id = cur.child_id AND observed_at > starts AND observed_at < cutoff;
        END IF;
        avg_bal := private.weekly_average_eod_balance(cur.child_id, w, cur.timezone);
      END IF;
      INSERT INTO public.star_settlements(family_id, child_id, kind, period_day, rule_id, detail)
      VALUES (
        f, cur.child_id, 'week', w, rule.id,
        jsonb_build_object(
          'enabled', coalesce(rule.savings_enabled, false),
          'opening', opening,
          'minimum', low,
          'average', avg_bal,
          'award', 0,
          'policy', 'star_fishing_replaced'
        )
      );
      UPDATE private.star_settlement_cursor SET last_week = w WHERE id = cur.id;
      w := w + 7; count_weeks := count_weeks + 1; processed := processed + 1;
    END LOOP;
  END LOOP;
  RETURN processed;
END $function$;
REVOKE ALL ON FUNCTION private.settle_star_family(uuid) FROM PUBLIC, anon, authenticated, growth_app;

-- 9) Label idle_auto / offline_auto fishing catches clearly in parent account book.
CREATE OR REPLACE FUNCTION public.get_account_book(
  p_parent_token text,
  p_child uuid DEFAULT NULL::uuid,
  p_unit text DEFAULT 'stars'::text,
  p_page integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  rows jsonb;
  summaries jsonb;
  total bigint;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL OR NOT private.parent_valid(f, p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
  IF p_unit NOT IN ('stars','seconds') OR p_page IS NULL OR p_page < 0 OR p_page > 100000 THEN RAISE EXCEPTION 'invalid_request'; END IF;
  IF p_child IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.children WHERE id = p_child AND family_id = f) THEN RAISE EXCEPTION 'child_not_found'; END IF;

  IF p_unit = 'stars' THEN
    SELECT count(*) INTO total FROM public.star_ledger WHERE family_id = f AND (p_child IS NULL OR child_id = p_child);
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY posting_seq DESC NULLS LAST, created_at DESC, id DESC), '[]') INTO rows FROM (
      SELECT
        l.id, l.child_id, l.amount, l.source_type, l.source_id, l.created_at, l.posting_seq, l.balance_before, l.balance_after,
        CASE
          WHEN l.source_type IN ('checkin','undo') THEN coalesce(hv.name, h.name, '习惯打卡')
          WHEN l.source_type IN ('redemption','refund') THEN coalesce(r.reward_name, '奖励兑换')
          WHEN l.source_type = 'manual_bonus' THEN g.reason
          WHEN l.source_type = 'manual_reversal' THEN rv.reason
          WHEN l.source_type = 'star_adjustment' THEN a.reason
          WHEN l.source_type = 'timer_spend' THEN coalesce(nullif(tm.activity_label, ''), '娱乐计时') || ' · ' || greatest(1, round(tm.target_seconds / 60.0)::integer) || ' 分钟'
          WHEN l.source_type = 'time_backfill' THEN coalesce(nullif(bf.activity_label, ''), '平板') || '补记 · ' || greatest(1, round(bf.duration_seconds / 60.0)::integer) || ' 分钟'
          WHEN l.source_type = 'star_fishing' THEN
            CASE
              WHEN fc.source IN ('idle_auto', 'offline_auto') THEN coalesce('空闲自动钓鱼：' || fc.fish_name || '（' || fc.size_cm || 'cm）', '空闲自动钓鱼奖励')
              ELSE coalesce('星海钓鱼：' || fc.fish_name || '（' || fc.size_cm || 'cm）', '星海钓鱼奖励')
            END
          WHEN l.source_type = 'world_character' THEN coalesce('方块角色：' || wc.character_name, '方块角色兑换')
          ELSE l.source_type
        END AS description,
        CASE
          WHEN l.source_type = 'manual_bonus' THEN CASE WHEN EXISTS(SELECT 1 FROM public.manual_star_reversals z WHERE z.grant_id = g.id) THEN 'reversed' ELSE 'posted' END
          WHEN l.source_type IN ('redemption','refund') THEN r.status
          WHEN l.source_type IN ('checkin','undo') THEN ci.status
          WHEN l.source_type = 'time_backfill' THEN bf.status
          ELSE 'posted'
        END AS status,
        rv.grant_id AS related_id,
        (l.source_type = 'manual_bonus' AND NOT EXISTS(SELECT 1 FROM public.manual_star_reversals z WHERE z.grant_id = g.id)) AS can_reverse
      FROM public.star_ledger l
      LEFT JOIN public.checkins ci ON l.source_type IN ('checkin','undo') AND ci.id = l.source_id AND ci.family_id = f
      LEFT JOIN public.habits h ON h.id = ci.habit_id
      LEFT JOIN LATERAL (SELECT name FROM public.habit_versions WHERE habit_id = ci.habit_id AND effective_day <= ci.day ORDER BY effective_day DESC LIMIT 1) hv ON true
      LEFT JOIN public.redemptions r ON l.source_type IN ('redemption','refund') AND r.id = l.source_id AND r.family_id = f
      LEFT JOIN public.manual_star_grants g ON l.source_type = 'manual_bonus' AND g.id = l.source_id AND g.family_id = f
      LEFT JOIN public.manual_star_reversals rv ON l.source_type = 'manual_reversal' AND rv.id = l.source_id AND rv.family_id = f
      LEFT JOIN public.star_adjustments a ON l.source_type = 'star_adjustment' AND a.id = l.source_id AND a.family_id = f
      LEFT JOIN public.timers tm ON l.source_type = 'timer_spend' AND tm.id = l.source_id AND tm.family_id = f
      LEFT JOIN public.time_backfill_requests bf ON l.source_type = 'time_backfill' AND bf.id = l.source_id AND bf.family_id = f
      LEFT JOIN public.child_fishing_catches fc ON l.source_type = 'star_fishing' AND fc.id = l.source_id AND fc.family_id = f
      LEFT JOIN public.child_world_characters wc ON l.source_type = 'world_character' AND wc.purchase_request_id = l.source_id AND wc.family_id = f
      WHERE l.family_id = f AND (p_child IS NULL OR l.child_id = p_child)
      ORDER BY l.posting_seq DESC NULLS LAST, l.created_at DESC, l.id DESC
      LIMIT 50 OFFSET p_page * 50
    ) x;
  ELSE
    SELECT count(*) INTO total FROM public.device_time_ledger WHERE family_id = f AND (p_child IS NULL OR child_id = p_child);
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY created_at DESC, id DESC), '[]') INTO rows FROM (
      SELECT
        l.id, l.child_id, l.seconds_delta AS amount, l.source_type, l.source_id, l.created_at, l.device_id, d.name AS description,
        CASE WHEN l.source_type = 'grant' THEN 'wallet_credited' ELSE 'ledger_only' END AS status,
        false AS can_reverse
      FROM public.device_time_ledger l
      JOIN public.family_devices d ON d.id = l.device_id
      WHERE l.family_id = f AND (p_child IS NULL OR l.child_id = p_child)
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT 50 OFFSET p_page * 50
    ) x;
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') INTO summaries FROM (
    SELECT
      c.id AS child_id,
      coalesce(s.balance, 0) AS balance,
      coalesce(s.income, 0) AS income,
      coalesce(s.expense, 0) AS expense,
      coalesce((SELECT sum(cost) FROM public.redemptions WHERE child_id = c.id AND family_id = f AND status = 'pending'), 0) AS pending_stars,
      coalesce((SELECT sum(stars) FROM public.checkins WHERE child_id = c.id AND family_id = f AND status = 'pending'), 0) AS pending_earnings,
      coalesce((SELECT sum(stars) FROM public.checkins WHERE child_id = c.id AND family_id = f AND status = 'approved'), 0)
        - coalesce((SELECT sum(cost) FROM public.redemptions WHERE child_id = c.id AND family_id = f AND status IN ('pending','approved')), 0)
        + coalesce((SELECT sum(amount) FROM public.manual_star_grants WHERE child_id = c.id AND family_id = f), 0)
        + coalesce((SELECT sum(amount) FROM public.manual_star_reversals WHERE child_id = c.id AND family_id = f), 0)
        + coalesce((SELECT sum(amount) FROM public.star_adjustments WHERE child_id = c.id AND family_id = f), 0)
        - coalesce((SELECT sum(stars_charged) FROM public.timers WHERE child_id = c.id AND family_id = f AND stars_charged > 0), 0)
        - coalesce((SELECT sum(stars_charged) FROM public.time_backfill_requests WHERE child_id = c.id AND family_id = f AND status = 'approved' AND stars_charged > 0), 0)
        + coalesce((SELECT sum(stars_awarded) FROM public.child_fishing_catches WHERE child_id = c.id AND family_id = f AND is_rewarded AND stars_awarded > 0), 0)
        - coalesce((SELECT sum(cost) FROM public.child_world_characters WHERE child_id = c.id AND family_id = f), 0)
        AS expected_balance
    FROM public.children c
    LEFT JOIN LATERAL (
      SELECT sum(amount) AS balance, sum(amount) FILTER(WHERE amount > 0) AS income, -sum(amount) FILTER(WHERE amount < 0) AS expense
      FROM public.star_ledger
      WHERE child_id = c.id AND family_id = f
    ) s ON true
    WHERE c.family_id = f AND (p_child IS NULL OR c.id = p_child)
  ) x;

  RETURN jsonb_build_object(
    'read_at', statement_timestamp(),
    'unit', p_unit,
    'page', p_page,
    'total', total,
    'entries', rows,
    'summaries', summaries,
    'time_accounts', coalesce((
      SELECT jsonb_agg(to_jsonb(x))
      FROM (
        SELECT
          c.id AS child_id,
          d.id AS device_id,
          d.name,
          coalesce((SELECT sum(seconds_delta) FROM public.device_time_ledger WHERE child_id = c.id AND device_id = d.id AND family_id = f), 0) AS available,
          coalesce((SELECT sum(greatest(0, extract(epoch FROM deadline_at - statement_timestamp()))) FROM public.device_usage_sessions WHERE child_id = c.id AND device_id = d.id AND family_id = f AND status = 'running'), 0)::bigint AS running_seconds,
          EXISTS(
            SELECT 1 FROM private.tv_operations o
            JOIN private.tv_sessions s ON s.id = o.usage_id
            WHERE o.family_id = f AND s.child_id = c.id AND s.device_id = d.id AND NOT o.resolved
          ) AS device_pending
        FROM public.children c
        CROSS JOIN public.family_devices d
        WHERE c.family_id = f AND d.family_id = f AND (p_child IS NULL OR c.id = p_child)
      ) x
    ), '[]')
  );
END $function$;

REVOKE ALL ON FUNCTION public.get_account_book(text, uuid, text, integer) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.get_account_book(text, uuid, text, integer) TO authenticated;

COMMIT;
