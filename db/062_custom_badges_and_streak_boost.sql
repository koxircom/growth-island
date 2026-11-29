BEGIN;

-- 1) Expand star_ledger_source_type_check to allow 'custom_badge'.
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
      'world_character'::text,
      'custom_badge'::text
    ])
  );

-- 2) Parent-defined custom growth / skill badges (S=5★, SS=10★, SSS=15★).
CREATE TABLE IF NOT EXISTS public.child_custom_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES public.children(id) ON DELETE CASCADE,
  request_id uuid,
  badge_key text NOT NULL CHECK (
    badge_key = ANY (ARRAY[
      'warm_guardian',
      'gentle_manners',
      'independent_star',
      'brave_breakthrough',
      'little_helper',
      'focus_scholar',
      'self_control',
      'creative_spark',
      'sport_champ',
      'sharing_angel'
    ])
  ),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 60),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  rank text NOT NULL CHECK (rank IN ('S', 'SS', 'SSS')),
  stars integer NOT NULL CHECK (
    (rank = 'S' AND stars = 5)
    OR (rank = 'SS' AND stars = 10)
    OR (rank = 'SSS' AND stars = 15)
  ),
  awarded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS child_custom_badges_child_idx
  ON public.child_custom_badges (child_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS child_custom_badges_family_request_uidx
  ON public.child_custom_badges (family_id, request_id)
  WHERE request_id IS NOT NULL;

ALTER TABLE public.child_custom_badges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS family_read ON public.child_custom_badges;
CREATE POLICY family_read ON public.child_custom_badges
  FOR SELECT TO authenticated
  USING (family_id = private.owned_family());

REVOKE ALL ON public.child_custom_badges FROM PUBLIC, anon, growth_app;
GRANT SELECT ON public.child_custom_badges TO authenticated;

-- 3) Parent-authorized idempotent RPC to award a custom growth badge and credit stars.
CREATE OR REPLACE FUNCTION public.award_custom_badge(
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
  v_child_id uuid;
  v_badge_key text;
  v_title text;
  v_note text;
  v_rank text;
  v_stars integer;
  v_id uuid;
  h text;
  prior private.mutation_requests%rowtype;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  SELECT id INTO f FROM public.families WHERE owner_id = auth.uid() FOR UPDATE;
  IF f IS NULL OR NOT private.parent_valid(f, p_parent_token) THEN
    RAISE EXCEPTION 'parent_required';
  END IF;

  IF p_payload IS NULL
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR octet_length(p_payload::text) > 12000 THEN
    RAISE EXCEPTION 'invalid_custom_badge';
  END IF;

  IF coalesce(p_payload->>'child_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'child_not_found';
  END IF;
  v_child_id := (p_payload->>'child_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.children WHERE id = v_child_id AND family_id = f) THEN
    RAISE EXCEPTION 'child_not_found';
  END IF;

  v_badge_key := trim(coalesce(p_payload->>'badge_key', ''));
  IF v_badge_key <> ALL (ARRAY[
    'warm_guardian',
    'gentle_manners',
    'independent_star',
    'brave_breakthrough',
    'little_helper',
    'focus_scholar',
    'self_control',
    'creative_spark',
    'sport_champ',
    'sharing_angel'
  ]) THEN
    RAISE EXCEPTION 'invalid_custom_badge';
  END IF;

  v_title := trim(coalesce(p_payload->>'title', ''));
  IF char_length(v_title) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'invalid_custom_badge';
  END IF;

  v_note := trim(coalesce(p_payload->>'note', ''));
  IF char_length(v_note) > 300 THEN
    RAISE EXCEPTION 'invalid_custom_badge';
  END IF;

  v_rank := upper(trim(coalesce(p_payload->>'rank', '')));
  IF v_rank NOT IN ('S', 'SS', 'SSS') THEN
    RAISE EXCEPTION 'invalid_custom_badge';
  END IF;

  v_stars := CASE v_rank
    WHEN 'S' THEN 5
    WHEN 'SS' THEN 10
    ELSE 15
  END;

  h := encode(
    extensions.digest(
      jsonb_build_object(
        'child_id', v_child_id,
        'badge_key', v_badge_key,
        'title', v_title,
        'note', v_note,
        'rank', v_rank
      )::text,
      'sha256'
    ),
    'hex'
  );

  IF p_request_id IS NOT NULL THEN
    SELECT * INTO prior
    FROM private.mutation_requests
    WHERE family_id = f AND request_id = p_request_id;
    IF FOUND THEN
      IF prior.action <> 'custom_badge_award' OR prior.payload_hash <> h THEN
        RAISE EXCEPTION 'idempotency_conflict';
      END IF;
      RETURN public.get_dashboard();
    END IF;
  END IF;

  INSERT INTO public.child_custom_badges (
    family_id, child_id, request_id, badge_key, title, note, rank, stars, awarded_by
  ) VALUES (
    f, v_child_id, p_request_id, v_badge_key, v_title, v_note, v_rank, v_stars, auth.uid()
  )
  RETURNING id INTO v_id;

  INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
  VALUES (f, v_child_id, v_stars, 'custom_badge', v_id);

  IF p_request_id IS NOT NULL THEN
    INSERT INTO private.mutation_requests (family_id, request_id, action, payload_hash)
    VALUES (f, p_request_id, 'custom_badge_award', h)
    ON CONFLICT DO NOTHING;
  END IF;

  INSERT INTO private.audit_log (family_id, actor_id, action, object_id)
  VALUES (f, auth.uid(), 'custom_badge_award', v_id);

  RETURN public.get_dashboard();
END $function$;

REVOKE ALL ON FUNCTION public.award_custom_badge(jsonb, uuid, text) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.award_custom_badge(jsonb, uuid, text) TO authenticated;

-- 4) Expose custom_badges in public.get_dashboard().
CREATE OR REPLACE FUNCTION public.get_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  result jsonb;
  f uuid;
BEGIN
  result := private.get_dashboard_before_history_proposals();
  f := private.owned_family();
  RETURN result || jsonb_build_object(
    'history_proposals', coalesce((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY created_at DESC)
      FROM public.history_proposals p
      WHERE family_id = f
    ), '[]'::jsonb),
    'play_agreement_rates', coalesce((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY sort_order, activity_type)
      FROM public.play_agreement_rates r
      WHERE family_id = f
    ), '[]'::jsonb),
    'time_backfill_requests', coalesce((
      SELECT jsonb_agg(to_jsonb(b) ORDER BY created_at DESC)
      FROM public.time_backfill_requests b
      WHERE family_id = f
    ), '[]'::jsonb),
    'custom_badges', coalesce((
      SELECT jsonb_agg(to_jsonb(cb) ORDER BY created_at DESC, id DESC)
      FROM public.child_custom_badges cb
      WHERE family_id = f
    ), '[]'::jsonb)
  );
END $function$;

REVOKE ALL ON FUNCTION public.get_dashboard() FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.get_dashboard() TO authenticated;

-- 5) Label custom_badge entries & keep expected_balance exact in public.get_account_book().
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
          WHEN l.source_type = 'custom_badge' THEN coalesce('成长徽章 [' || cb.rank || ']：' || cb.title, '自定义成长徽章')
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
      LEFT JOIN public.child_custom_badges cb ON l.source_type = 'custom_badge' AND cb.id = l.source_id AND cb.family_id = f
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
        + coalesce((SELECT sum(stars) FROM public.child_custom_badges WHERE child_id = c.id AND family_id = f), 0)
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

-- 6) Upgrade continuous streak reward settlement: Day 3+ -> +1★ daily, every 7th day -> +2★, weekly cap 15★.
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
          award := CASE
            WHEN n >= 7 AND n % 7 = 0 THEN 2
            WHEN n >= 3 THEN 1
            ELSE 0
          END;
          w := d - (extract(isodow FROM d)::integer - 1);
          SELECT coalesce(sum(amount), 0) INTO used FROM public.star_adjustments
          WHERE child_id = cur.child_id AND kind = 'streak' AND period_day >= w AND period_day < w + 7;
          award := least(award, greatest(0, 15 - used));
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

COMMIT;
