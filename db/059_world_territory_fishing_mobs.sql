BEGIN;

-- 1) Expand star_ledger allowed source_type values for fishing rewards and 3D world character redemptions.
ALTER TABLE public.star_ledger
  DROP CONSTRAINT IF EXISTS star_ledger_source_type_check;

ALTER TABLE public.star_ledger
  ADD CONSTRAINT star_ledger_source_type_check
  CHECK (
    source_type = ANY (ARRAY[
      'checkin'::text,
      'undo'::text,
      'redemption'::text,
      'refund'::text,
      'manual_bonus'::text,
      'star_adjustment'::text,
      'manual_reversal'::text,
      'timer_spend'::text,
      'time_backfill'::text,
      'star_fishing'::text,
      'world_character'::text
    ])
  );

-- 2) Permanent peak-in-hand-balance territory unlock progress per child (7 levels).
CREATE TABLE IF NOT EXISTS public.child_world_progress (
  child_id uuid PRIMARY KEY REFERENCES public.children(id) ON DELETE CASCADE,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  peak_balance integer NOT NULL DEFAULT 0 CHECK (peak_balance >= 0),
  unlocked_level integer NOT NULL DEFAULT 1 CHECK (unlocked_level BETWEEN 1 AND 7),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION private.world_territory_level(p_balance integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path TO ''
AS $$
  SELECT CASE
    WHEN p_balance >= 400 THEN 7
    WHEN p_balance >= 300 THEN 6
    WHEN p_balance >= 220 THEN 5
    WHEN p_balance >= 150 THEN 4
    WHEN p_balance >= 100 THEN 3
    WHEN p_balance >= 60 THEN 2
    ELSE 1
  END
$$;
REVOKE ALL ON FUNCTION private.world_territory_level(integer) FROM PUBLIC, anon, authenticated, growth_app;

-- Backfill existing children using current in-hand balance (permanent floor going forward).
INSERT INTO public.child_world_progress (child_id, family_id, peak_balance, unlocked_level, updated_at)
SELECT
  c.id,
  c.family_id,
  greatest(0, coalesce((SELECT sum(l.amount) FROM public.star_ledger l WHERE l.child_id = c.id AND l.family_id = c.family_id), 0))::integer AS bal,
  private.world_territory_level(greatest(0, coalesce((SELECT sum(l.amount) FROM public.star_ledger l WHERE l.child_id = c.id AND l.family_id = c.family_id), 0))::integer),
  now()
FROM public.children c
ON CONFLICT (child_id) DO UPDATE
  SET peak_balance = GREATEST(public.child_world_progress.peak_balance, EXCLUDED.peak_balance),
      unlocked_level = GREATEST(public.child_world_progress.unlocked_level, EXCLUDED.unlocked_level),
      updated_at = now();

CREATE OR REPLACE FUNCTION private.child_world_progress_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  cur_bal integer;
  cur_lvl integer;
BEGIN
  SELECT greatest(0, coalesce(sum(amount), 0))::integer
  INTO cur_bal
  FROM public.star_ledger
  WHERE child_id = NEW.child_id AND family_id = NEW.family_id;

  cur_lvl := private.world_territory_level(cur_bal);

  INSERT INTO public.child_world_progress (child_id, family_id, peak_balance, unlocked_level, updated_at)
  VALUES (NEW.child_id, NEW.family_id, cur_bal, cur_lvl, now())
  ON CONFLICT (child_id) DO UPDATE
    SET peak_balance = GREATEST(public.child_world_progress.peak_balance, cur_bal),
        unlocked_level = GREATEST(public.child_world_progress.unlocked_level, cur_lvl),
        updated_at = now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.child_world_progress_sync() FROM PUBLIC, anon, authenticated, growth_app;

DROP TRIGGER IF EXISTS child_world_progress_sync ON public.star_ledger;
CREATE TRIGGER child_world_progress_sync
  AFTER INSERT ON public.star_ledger
  FOR EACH ROW
  EXECUTE FUNCTION private.child_world_progress_sync();

ALTER TABLE public.child_world_progress ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS family_read ON public.child_world_progress;
CREATE POLICY family_read ON public.child_world_progress
  FOR SELECT TO authenticated
  USING (family_id = public.current_family_id());
GRANT SELECT ON public.child_world_progress TO authenticated;

-- 3) Replace automatic weekly fixed savings payouts with randomized Star Fishing while preserving daily streak awards.
CREATE OR REPLACE FUNCTION private.settle_star_family(f uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  cur private.star_settlement_cursor%rowtype;
  rule public.star_rule_versions%rowtype;
  d date; w date; today date; cutoff timestamptz; starts timestamptz;
  hid uuid; h jsonb; n integer; qualified integer; award integer; used integer;
  low bigint; opening bigint; avg_bal numeric; count_days integer; count_weeks integer;
  processed integer := 0; details jsonb; state_details jsonb;
  habits_snapshot jsonb; rests_snapshot jsonb; checkins_snapshot jsonb;
BEGIN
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

-- 4) Randomized Star Fishing catches table & server-authoritative RPC.
CREATE TABLE IF NOT EXISTS public.child_fishing_catches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES public.children(id) ON DELETE CASCADE,
  request_id uuid,
  day date NOT NULL,
  is_rewarded boolean NOT NULL DEFAULT false,
  fish_id text NOT NULL,
  fish_name text NOT NULL,
  rarity text NOT NULL CHECK (rarity IN ('common', 'uncommon', 'rare', 'epic', 'legendary')),
  size_cm integer NOT NULL CHECK (size_cm > 0),
  weight_g integer NOT NULL CHECK (weight_g > 0),
  stars_awarded integer NOT NULL DEFAULT 0 CHECK (stars_awarded BETWEEN 0 AND 5),
  balance_at_cast integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS child_fishing_daily_reward_uniq
  ON public.child_fishing_catches (child_id, day)
  WHERE is_rewarded;

CREATE UNIQUE INDEX IF NOT EXISTS child_fishing_request_uniq
  ON public.child_fishing_catches (child_id, request_id)
  WHERE request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS child_fishing_catches_recent_idx
  ON public.child_fishing_catches (child_id, created_at DESC);

ALTER TABLE public.child_fishing_catches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS family_read ON public.child_fishing_catches;
CREATE POLICY family_read ON public.child_fishing_catches
  FOR SELECT TO authenticated
  USING (family_id = public.current_family_id());
GRANT SELECT ON public.child_fishing_catches TO authenticated;

CREATE OR REPLACE FUNCTION public.world_fishing_cast(
  p_child_id uuid,
  p_practice boolean DEFAULT false,
  p_request_id uuid DEFAULT NULL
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
  prior private.mutation_requests%rowtype;
  h text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id, timezone INTO f, tz FROM public.families WHERE owner_id = auth.uid() FOR UPDATE;
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_child_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.children WHERE id = p_child_id AND family_id = f) THEN
    RAISE EXCEPTION 'child_not_found';
  END IF;

  SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO bal
  FROM public.star_ledger
  WHERE family_id = f AND child_id = p_child_id;

  IF p_request_id IS NOT NULL THEN
    h := encode(extensions.digest(jsonb_build_object('child_id', p_child_id, 'practice', coalesce(p_practice, false))::text, 'sha256'), 'hex');
    SELECT * INTO prior FROM private.mutation_requests WHERE family_id = f AND request_id = p_request_id;
    IF FOUND THEN
      IF prior.action <> 'world_fishing_cast' OR prior.payload_hash <> h THEN
        RAISE EXCEPTION 'idempotency_conflict';
      END IF;
      SELECT * INTO existing_row FROM public.child_fishing_catches WHERE child_id = p_child_id AND request_id = p_request_id;
      IF FOUND THEN
        RETURN jsonb_build_object('catch', to_jsonb(existing_row), 'balance', bal);
      END IF;
    END IF;
  END IF;

  today := (clock_timestamp() AT TIME ZONE tz)::date;
  already_rewarded := EXISTS(SELECT 1 FROM public.child_fishing_catches WHERE child_id = p_child_id AND day = today AND is_rewarded);
  do_reward := NOT coalesce(p_practice, false) AND NOT already_rewarded;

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

  IF NOT do_reward THEN
    v_stars := 0;
  END IF;

  INSERT INTO public.child_fishing_catches (
    family_id, child_id, request_id, day, is_rewarded,
    fish_id, fish_name, rarity, size_cm, weight_g, stars_awarded, balance_at_cast
  ) VALUES (
    f, p_child_id, p_request_id, today, do_reward,
    v_fish_id, v_fish_name, v_rarity, v_cm, v_g, v_stars, bal
  )
  RETURNING id INTO v_id;

  IF do_reward AND v_stars > 0 THEN
    INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
    VALUES (f, p_child_id, v_stars, 'star_fishing', v_id);
  END IF;

  IF p_request_id IS NOT NULL THEN
    INSERT INTO private.mutation_requests (family_id, request_id, action, payload_hash)
    VALUES (f, p_request_id, 'world_fishing_cast', h)
    ON CONFLICT DO NOTHING;
  END IF;

  INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
  VALUES (f, auth.uid(), 'world_fishing_cast', v_id);

  SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO new_bal
  FROM public.star_ledger
  WHERE family_id = f AND child_id = p_child_id;

  SELECT * INTO existing_row FROM public.child_fishing_catches WHERE id = v_id;
  RETURN jsonb_build_object('catch', to_jsonb(existing_row), 'balance', new_bal);
END $function$;

REVOKE ALL ON FUNCTION public.world_fishing_cast(uuid, boolean, uuid) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.world_fishing_cast(uuid, boolean, uuid) TO authenticated;

-- 5) Purchasable 3D world characters (max 10 stars) & toggle placement RPCs.
CREATE TABLE IF NOT EXISTS public.child_world_characters (
  child_id uuid NOT NULL REFERENCES public.children(id) ON DELETE CASCADE,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  character_id text NOT NULL,
  character_name text NOT NULL,
  cost integer NOT NULL CHECK (cost BETWEEN 1 AND 10),
  placed boolean NOT NULL DEFAULT true,
  purchase_request_id uuid NOT NULL,
  purchased_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, character_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS child_world_characters_req_uniq
  ON public.child_world_characters (child_id, purchase_request_id);

ALTER TABLE public.child_world_characters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS family_read ON public.child_world_characters;
CREATE POLICY family_read ON public.child_world_characters
  FOR SELECT TO authenticated
  USING (family_id = public.current_family_id());
GRANT SELECT ON public.child_world_characters TO authenticated;

CREATE OR REPLACE FUNCTION public.world_character_buy(
  p_child_id uuid,
  p_character_id text,
  p_request_id uuid,
  p_parent_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  bal integer;
  v_cost integer;
  v_name text;
  prior private.mutation_requests%rowtype;
  h text;
  row_out public.child_world_characters%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;
  IF p_request_id IS NULL OR nullif(trim(coalesce(p_character_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_request';
  END IF;

  PERFORM 1 FROM public.families WHERE id = f FOR UPDATE;
  PERFORM private.child_spending_guard(f, p_child_id, p_parent_token);

  CASE p_character_id
    WHEN 'pig' THEN v_cost := 2; v_name := '粉红小猪';
    WHEN 'sheep' THEN v_cost := 2; v_name := '棉花小羊';
    WHEN 'chicken' THEN v_cost := 2; v_name := '咯咯小鸡';
    WHEN 'turtle' THEN v_cost := 3; v_name := '海风小海龟';
    WHEN 'bee' THEN v_cost := 3; v_name := '嗡嗡小蜜蜂';
    WHEN 'fox' THEN v_cost := 4; v_name := '橘色小狐狸';
    WHEN 'panda' THEN v_cost := 4; v_name := '竹林大熊猫';
    WHEN 'parrot' THEN v_cost := 4; v_name := '彩虹小鹦鹉';
    WHEN 'dolphin' THEN v_cost := 5; v_name := '蔚蓝海豚';
    WHEN 'snow_golem' THEN v_cost := 5; v_name := '开心雪傀儡';
    WHEN 'villager' THEN v_cost := 6; v_name := '村庄掌柜';
    WHEN 'creeper' THEN v_cost := 7; v_name := '友善苦力怕';
    WHEN 'iron_golem' THEN v_cost := 8; v_name := '铁傀儡守护神';
    WHEN 'enderman' THEN v_cost := 8; v_name := '酷炫末影人';
    WHEN 'ender_dragon' THEN v_cost := 10; v_name := '传说末影龙';
    ELSE RAISE EXCEPTION 'invalid_character';
  END CASE;

  h := encode(extensions.digest(jsonb_build_object('child_id', p_child_id, 'character_id', p_character_id)::text, 'sha256'), 'hex');
  SELECT * INTO prior FROM private.mutation_requests WHERE family_id = f AND request_id = p_request_id;
  IF FOUND THEN
    IF prior.action <> 'world_character_buy' OR prior.payload_hash <> h THEN
      RAISE EXCEPTION 'idempotency_conflict';
    END IF;
    SELECT * INTO row_out FROM public.child_world_characters WHERE child_id = p_child_id AND character_id = p_character_id;
    SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = p_child_id;
    RETURN jsonb_build_object('character', to_jsonb(row_out), 'balance', bal);
  END IF;

  IF EXISTS(SELECT 1 FROM public.child_world_characters WHERE child_id = p_child_id AND character_id = p_character_id) THEN
    RAISE EXCEPTION 'character_already_owned';
  END IF;

  SELECT coalesce(sum(amount), 0)::integer INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = p_child_id;
  IF bal < v_cost THEN
    RAISE EXCEPTION 'insufficient_stars';
  END IF;

  INSERT INTO public.child_world_characters (
    child_id, family_id, character_id, character_name, cost, placed, purchase_request_id
  ) VALUES (
    p_child_id, f, p_character_id, v_name, v_cost, true, p_request_id
  )
  RETURNING * INTO row_out;

  INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
  VALUES (f, p_child_id, -v_cost, 'world_character', p_request_id);

  INSERT INTO private.mutation_requests (family_id, request_id, action, payload_hash)
  VALUES (f, p_request_id, 'world_character_buy', h);

  INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
  VALUES (f, auth.uid(), 'world_character_buy', p_request_id);

  SELECT greatest(0, coalesce(sum(amount), 0))::integer INTO bal FROM public.star_ledger WHERE family_id = f AND child_id = p_child_id;
  RETURN jsonb_build_object('character', to_jsonb(row_out), 'balance', bal);
END $function$;

REVOKE ALL ON FUNCTION public.world_character_buy(uuid, text, uuid, text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.world_character_buy(uuid, text, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.world_character_toggle(
  p_child_id uuid,
  p_character_id text,
  p_placed boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  row_out public.child_world_characters%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  f := private.owned_family();
  IF f IS NULL THEN RAISE EXCEPTION 'family_not_found'; END IF;

  UPDATE public.child_world_characters
  SET placed = coalesce(p_placed, true)
  WHERE child_id = p_child_id AND family_id = f AND character_id = p_character_id
  RETURNING * INTO row_out;

  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_character'; END IF;
  RETURN jsonb_build_object('character', to_jsonb(row_out));
END $function$;

REVOKE ALL ON FUNCTION public.world_character_toggle(uuid, text, boolean) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.world_character_toggle(uuid, text, boolean) TO authenticated;

-- 6) Keep get_account_book() descriptions and expected_balance 100% reconciled with star_fishing & world_character.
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
          WHEN l.source_type = 'star_fishing' THEN coalesce('星海钓鱼：' || fc.fish_name || '（' || fc.size_cm || 'cm）', '星海钓鱼奖励')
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
