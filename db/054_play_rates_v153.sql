BEGIN;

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
    (p_family, 'tablet', '平板',   10, 45, 45, tablet_id, 1),
    (p_family, 'switch', 'Switch', 10, 60, 60, switch_id, 2),
    (p_family, 'tv',     '电视机', 6,  45, 45, tv_id,     3),
    (p_family, 'game',   '游戏',   10, 60, 60, NULL,      4)
  ON CONFLICT (family_id, activity_type) DO NOTHING;
END $$;

REVOKE ALL ON FUNCTION private.ensure_play_agreement_rates(uuid) FROM PUBLIC, anon, authenticated, growth_app;

SELECT private.ensure_play_agreement_rates(id) FROM public.families;

UPDATE public.play_agreement_rates
SET stars_per_unit = 10,
    unit_minutes = 45,
    default_minutes = 45,
    sort_order = 1,
    updated_at = now()
WHERE activity_type = 'tablet';

UPDATE public.play_agreement_rates
SET stars_per_unit = 10,
    unit_minutes = 60,
    default_minutes = 60,
    sort_order = 2,
    updated_at = now()
WHERE activity_type = 'switch';

UPDATE public.play_agreement_rates
SET stars_per_unit = 6,
    unit_minutes = 45,
    default_minutes = 45,
    sort_order = 3,
    updated_at = now()
WHERE activity_type = 'tv';

UPDATE public.play_agreement_rates
SET stars_per_unit = 10,
    unit_minutes = 60,
    default_minutes = 60,
    sort_order = 4,
    updated_at = now()
WHERE activity_type = 'game';

UPDATE public.rewards
SET cost = 10
WHERE active = true
  AND kind = 'device_time'
  AND duration_seconds = 3600
  AND lower(name) LIKE '%switch%'
  AND cost = 15;

UPDATE public.rewards
SET name = '看电视的约定（45分钟）',
    duration_seconds = 2700,
    cost = 6
WHERE active = true
  AND kind = 'device_time'
  AND duration_seconds = 1200
  AND name LIKE '%看电视%';

COMMIT;
