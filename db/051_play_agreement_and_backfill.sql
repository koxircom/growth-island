BEGIN;

-- 1. Ensure every family has a "平板" device row so the tablet wallet card and rate binding work out of the box.
INSERT INTO public.family_devices (family_id, name, active)
SELECT f.id, '平板', true
FROM public.families f
WHERE NOT EXISTS (
  SELECT 1
  FROM public.family_devices d
  WHERE d.family_id = f.id AND d.name = '平板'
);

-- 2. Extend public.timers for multi-activity entertainment agreements, inventory/star accounting, and dual-child sync.
ALTER TABLE public.timers
  ADD COLUMN IF NOT EXISTS activity_type text CHECK (activity_type IS NULL OR activity_type IN ('game','tablet','switch','tv')),
  ADD COLUMN IF NOT EXISTS activity_label text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES public.family_devices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS inventory_seconds_used integer NOT NULL DEFAULT 0 CHECK (inventory_seconds_used >= 0),
  ADD COLUMN IF NOT EXISTS stars_charged integer NOT NULL DEFAULT 0 CHECK (stars_charged >= 0),
  ADD COLUMN IF NOT EXISTS sync_group_id uuid;

-- 3. Per-family configurable entertainment star rates (游戏 / 平板 / Switch / 电视机).
CREATE TABLE IF NOT EXISTS public.play_agreement_rates (
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  activity_type text NOT NULL CHECK (activity_type IN ('game','tablet','switch','tv')),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 24),
  stars_per_unit integer NOT NULL CHECK (stars_per_unit BETWEEN 1 AND 100),
  unit_minutes integer NOT NULL CHECK (unit_minutes BETWEEN 1 AND 180),
  default_minutes integer NOT NULL CHECK (default_minutes BETWEEN 1 AND 180),
  device_id uuid,
  sort_order integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, activity_type),
  FOREIGN KEY (device_id, family_id) REFERENCES public.family_devices(id, family_id)
);

ALTER TABLE public.play_agreement_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS family_read ON public.play_agreement_rates;
CREATE POLICY family_read
  ON public.play_agreement_rates
  FOR SELECT
  TO authenticated
  USING (family_id = public.current_family_id());
GRANT SELECT ON public.play_agreement_rates TO authenticated;

CREATE OR REPLACE FUNCTION private.ensure_play_agreement_rates(p_family uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  tablet_id uuid;
  switch_id uuid;
  tv_id uuid;
BEGIN
  INSERT INTO public.family_devices (family_id, name, active)
  SELECT p_family, '平板', true
  WHERE NOT EXISTS (
    SELECT 1 FROM public.family_devices WHERE family_id = p_family AND name = '平板'
  );

  SELECT id INTO tablet_id
  FROM public.family_devices
  WHERE family_id = p_family AND name = '平板'
  ORDER BY active DESC, id
  LIMIT 1;

  SELECT id INTO switch_id
  FROM public.family_devices
  WHERE family_id = p_family AND lower(name) = 'switch'
  ORDER BY active DESC, id
  LIMIT 1;

  SELECT id INTO tv_id
  FROM public.family_devices
  WHERE family_id = p_family AND name = '电视'
  ORDER BY active DESC, id
  LIMIT 1;

  INSERT INTO public.play_agreement_rates (
    family_id, activity_type, label, stars_per_unit, unit_minutes, default_minutes, device_id, sort_order
  ) VALUES
    (p_family, 'game',   '游戏',   6,  30, 30, NULL,      1),
    (p_family, 'tablet', '平板',   5,  15, 20, tablet_id, 2),
    (p_family, 'switch', 'Switch', 15, 60, 30, switch_id, 3),
    (p_family, 'tv',     '电视机', 6,  20, 20, tv_id,     4)
  ON CONFLICT (family_id, activity_type) DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION private.ensure_play_agreement_rates(uuid) FROM PUBLIC, anon, authenticated, growth_app;

SELECT private.ensure_play_agreement_rates(id) FROM public.families;

-- 4. Time backfill requests (default requires parent approval before inventory/star deduction).
CREATE TABLE IF NOT EXISTS public.time_backfill_requests (
  id uuid PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  child_id uuid NOT NULL,
  activity_type text NOT NULL CHECK (activity_type IN ('game','tablet','switch','tv')),
  activity_label text NOT NULL CHECK (char_length(activity_label) BETWEEN 1 AND 40),
  device_id uuid,
  duration_seconds integer NOT NULL CHECK (duration_seconds BETWEEN 60 AND 10800),
  stars_per_unit integer NOT NULL CHECK (stars_per_unit BETWEEN 1 AND 100),
  unit_minutes integer NOT NULL CHECK (unit_minutes BETWEEN 1 AND 180),
  inventory_seconds_used integer NOT NULL DEFAULT 0 CHECK (inventory_seconds_used >= 0),
  stars_charged integer NOT NULL DEFAULT 0 CHECK (stars_charged >= 0),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  FOREIGN KEY (child_id, family_id) REFERENCES public.children(id, family_id),
  FOREIGN KEY (device_id, family_id) REFERENCES public.family_devices(id, family_id)
);

CREATE INDEX IF NOT EXISTS time_backfill_requests_family_created
  ON public.time_backfill_requests (family_id, created_at DESC);

ALTER TABLE public.time_backfill_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS family_read ON public.time_backfill_requests;
CREATE POLICY family_read
  ON public.time_backfill_requests
  FOR SELECT
  TO authenticated
  USING (family_id = public.current_family_id());
GRANT SELECT ON public.time_backfill_requests TO authenticated;

-- 5. Allow timer_spend and time_backfill entries in star_ledger.
ALTER TABLE public.star_ledger DROP CONSTRAINT IF EXISTS star_ledger_source_type_check;
ALTER TABLE public.star_ledger
  ADD CONSTRAINT star_ledger_source_type_check
  CHECK (source_type IN (
    'checkin','undo','redemption','refund','manual_bonus',
    'star_adjustment','manual_reversal','timer_spend','time_backfill'
  ));

-- 6. Extend get_dashboard() with play_agreement_rates and time_backfill_requests.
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
    ), '[]'::jsonb)
  );
END $function$;

REVOKE ALL ON FUNCTION public.get_dashboard() FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.get_dashboard() TO authenticated;

-- 7. Update get_account_book() so timer_spend and time_backfill show readable text and reconcile expected_balance.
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

-- 8. Update get_statistics() to include approved backfill durations.
CREATE OR REPLACE FUNCTION public.get_statistics(p_period text, p_anchor date, p_child uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
  tz text;
  a date;
  z date;
  r jsonb;
BEGIN
  f := private.owned_family();
  IF f IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF p_period NOT IN ('week','month','year') OR p_anchor IS NULL OR p_anchor NOT BETWEEN date '2000-01-01' AND date '2100-12-31' THEN RAISE EXCEPTION 'invalid_request'; END IF;
  IF p_child IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.children WHERE family_id = f AND id = p_child) THEN RAISE EXCEPTION 'child_not_found'; END IF;
  SELECT timezone INTO tz FROM public.families WHERE id = f;
  a := date_trunc(p_period, p_anchor::timestamp)::date;
  z := (a + CASE p_period WHEN 'week' THEN interval '7 days' WHEN 'month' THEN interval '1 month' ELSE interval '1 year' END)::date;
  WITH days AS (
    SELECT d::date AS day, d::timestamp AT TIME ZONE tz lo, (d::date + 1)::timestamp AT TIME ZONE tz hi
    FROM generate_series(a::timestamp, (z - 1)::timestamp, interval '1 day') d
  ),
  sessions AS (
    SELECT id, child_id, kind category, started_at lo, ended_at hi, actual_seconds::numeric seconds, status IN ('running','paused') pending
    FROM public.timers
    WHERE family_id = f
    UNION ALL
    SELECT id, child_id, 'device:' || device_name, started_at, ended_at, actual_seconds, status = 'running'
    FROM public.device_usage_sessions
    WHERE family_id = f
    UNION ALL
    SELECT id, child_id, CASE WHEN device_id IS NOT NULL THEN 'device:' || activity_label ELSE 'game' END, created_at, created_at + duration_seconds * interval '1 second', duration_seconds::numeric, false
    FROM public.time_backfill_requests
    WHERE family_id = f AND status = 'approved'
    UNION ALL
    SELECT id, child_id, 'tv_confirmed',
      CASE WHEN remote->>'started_at' ~ '^[0-9]+([.][0-9]+)?$' THEN to_timestamp((remote->>'started_at')::numeric) END,
      CASE WHEN remote->>'started_at' ~ '^[0-9]+([.][0-9]+)?$' THEN to_timestamp((remote->>'started_at')::numeric) + consumed_seconds * interval '1 second' END,
      consumed_seconds, state <> 'ended'
    FROM private.tv_sessions
    WHERE family_id = f
  ),
  portions AS (
    SELECT s.id, d.day, s.child_id, s.category || CASE WHEN s.pending THEN ':pending' ELSE '' END category,
      CASE WHEN s.pending THEN 0 ELSE greatest(0, s.seconds) * greatest(0, extract(epoch FROM least(s.hi, d.hi) - greatest(s.lo, d.lo))) / greatest(1, extract(epoch FROM s.hi - s.lo)) END seconds, 1 count
    FROM sessions s
    JOIN days d ON (NOT s.pending AND s.hi > d.lo AND s.lo < d.hi) OR (NOT s.pending AND s.hi = s.lo AND s.lo >= d.lo AND s.lo < d.hi) OR (s.pending AND s.lo >= d.lo AND s.lo < d.hi)
    WHERE p_child IS NULL OR s.child_id = p_child
  ),
  buckets AS (
    SELECT CASE WHEN p_period = 'year' THEN to_char(day, 'YYYY-MM-01') ELSE day::text END date, child_id, category, round(sum(seconds), 2) seconds, count(DISTINCT id) count
    FROM portions
    GROUP BY 1, 2, 3
  ),
  stars AS (
    SELECT to_char(l.created_at AT TIME ZONE tz, CASE WHEN p_period = 'year' THEN 'YYYY-MM-01' ELSE 'YYYY-MM-DD' END) date, l.child_id,
      CASE WHEN l.source_type = 'star_adjustment' THEN 'star_' || coalesce(sa.kind, 'adjustment') ELSE l.source_type END source_type,
      sum(l.amount) amount, count(*) count
    FROM public.star_ledger l
    LEFT JOIN public.star_adjustments sa ON l.source_type = 'star_adjustment' AND sa.id = l.source_id AND sa.family_id = f
    WHERE l.family_id = f AND (p_child IS NULL OR l.child_id = p_child) AND l.created_at >= a::timestamp AT TIME ZONE tz AND l.created_at < z::timestamp AT TIME ZONE tz
    GROUP BY 1, 2, 3
  ),
  rewards AS (
    SELECT to_char(created_at AT TIME ZONE tz, CASE WHEN p_period = 'year' THEN 'YYYY-MM-01' ELSE 'YYYY-MM-DD' END) date, child_id, status, kind, count(*) count, sum(cost) cost, sum(coalesce(duration_seconds, 0)) seconds
    FROM public.redemptions
    WHERE family_id = f AND (p_child IS NULL OR child_id = p_child) AND created_at >= a::timestamp AT TIME ZONE tz AND created_at < z::timestamp AT TIME ZONE tz
    GROUP BY 1, 2, 3, 4
  ),
  balances AS (
    SELECT c.id child_id, coalesce(sum(l.amount), 0) balance
    FROM public.children c
    LEFT JOIN public.star_ledger l ON l.child_id = c.id AND l.family_id = f
    WHERE c.family_id = f AND (p_child IS NULL OR c.id = p_child)
    GROUP BY c.id
  )
  SELECT jsonb_build_object(
    'timezone', tz,
    'period', p_period,
    'start', a,
    'end', z,
    'as_of', now(),
    'buckets', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY date, child_id, category) FROM buckets b), '[]'),
    'stars', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY date, child_id, source_type) FROM stars s), '[]'),
    'redemptions', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY date, child_id, status) FROM rewards x), '[]'),
    'balances', coalesce((SELECT jsonb_agg(to_jsonb(b)) FROM balances b), '[]'),
    'unallocated_tv_count', (SELECT count(*) FROM private.tv_sessions WHERE family_id = f AND (p_child IS NULL OR child_id = p_child) AND NOT coalesce(remote->>'started_at' ~ '^[0-9]+([.][0-9]+)?$', false)),
    'notes', jsonb_build_array('记录时长不等于实际观看时长；兑换单独列示。','跨日按记录秒数在起止区间比例分摊；暂停发生时间不可还原。','进行中记录仅计次数，不计已完成时长。','电视仅含已确认消耗，不推算观看时长。')
  ) INTO r;
  RETURN r;
END $function$;

REVOKE ALL ON FUNCTION public.get_statistics(text, date, uuid) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.get_statistics(text, date, uuid) TO authenticated;

-- 9. Helper to approve and deduct inventory + shortfall stars for one pending backfill row.
CREATE OR REPLACE FUNCTION private.approve_time_backfill_row(p_family uuid, p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  bf public.time_backfill_requests%rowtype;
  avail_secs integer := 0;
  inv_used integer := 0;
  shortfall integer := 0;
  stars_cost integer := 0;
  bal bigint := 0;
  denom bigint;
BEGIN
  SELECT * INTO bf FROM public.time_backfill_requests WHERE id = p_id AND family_id = p_family FOR UPDATE;
  IF bf.id IS NULL THEN RAISE EXCEPTION 'backfill_not_found'; END IF;
  IF bf.status <> 'pending' THEN RAISE EXCEPTION 'backfill_not_pending'; END IF;

  IF bf.device_id IS NOT NULL THEN
    SELECT greatest(0, coalesce(sum(seconds_delta), 0))::integer INTO avail_secs
    FROM public.device_time_ledger
    WHERE family_id = p_family AND child_id = bf.child_id AND device_id = bf.device_id;
  END IF;

  inv_used := least(avail_secs, bf.duration_seconds);
  shortfall := bf.duration_seconds - inv_used;
  denom := bf.unit_minutes::bigint * 60;
  stars_cost := CASE WHEN shortfall > 0 THEN ((shortfall::bigint * bf.stars_per_unit + denom - 1) / denom)::integer ELSE 0 END;

  SELECT coalesce(sum(amount), 0) INTO bal FROM public.star_ledger WHERE family_id = p_family AND child_id = bf.child_id;
  IF bal < stars_cost THEN RAISE EXCEPTION 'insufficient_stars'; END IF;

  IF inv_used > 0 THEN
    INSERT INTO public.device_time_ledger (family_id, child_id, device_id, seconds_delta, source_type, source_id)
    VALUES (p_family, bf.child_id, bf.device_id, -inv_used, 'reserve', bf.id);
  END IF;
  IF stars_cost > 0 THEN
    INSERT INTO public.star_ledger (family_id, child_id, amount, source_type, source_id)
    VALUES (p_family, bf.child_id, -stars_cost, 'time_backfill', bf.id);
  END IF;

  UPDATE public.time_backfill_requests
  SET status = 'approved',
      inventory_seconds_used = inv_used,
      stars_charged = stars_cost,
      reviewed_at = now()
  WHERE id = bf.id;
END $$;

REVOKE ALL ON FUNCTION private.approve_time_backfill_row(uuid, uuid) FROM PUBLIC, anon, authenticated, growth_app;

-- 10. Unified transactional RPC for play agreement timer start, dual batch finish, rates save, and backfill workflow.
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
      sync_gid := CASE WHEN array_length(cids, 1) > 1 THEN extensions.gen_random_uuid() ELSE NULL END;
      denom := rate.unit_minutes::bigint * 60;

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
