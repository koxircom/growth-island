-- Per-child customizable 3D island style persisted per family member.

CREATE TABLE IF NOT EXISTS public.child_island_styles (
  child_id uuid PRIMARY KEY REFERENCES public.children(id) ON DELETE CASCADE,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  style jsonb NOT NULL CHECK (jsonb_typeof(style) = 'object' AND pg_column_size(style) <= 4096),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.child_island_styles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS family_read ON public.child_island_styles;
CREATE POLICY family_read
  ON public.child_island_styles
  FOR SELECT
  TO authenticated
  USING (family_id = public.current_family_id());

GRANT SELECT ON public.child_island_styles TO authenticated;

CREATE OR REPLACE FUNCTION public.child_island_style_save(p_child_id uuid, p_style jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  f uuid;
BEGIN
  f := public.current_family_id();
  IF f IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.children
    WHERE id = p_child_id AND family_id = f
  ) THEN
    RAISE EXCEPTION 'child_not_found';
  END IF;

  IF p_style IS NULL OR jsonb_typeof(p_style) IS DISTINCT FROM 'object' OR pg_column_size(p_style) > 4096 THEN
    RAISE EXCEPTION 'invalid_island_style';
  END IF;

  INSERT INTO public.child_island_styles (child_id, family_id, style, updated_at)
  VALUES (p_child_id, f, p_style, now())
  ON CONFLICT (child_id) DO UPDATE
    SET style = EXCLUDED.style,
        updated_at = now()
  WHERE public.child_island_styles.family_id = f;

  RETURN p_style;
END;
$function$;

REVOKE ALL ON FUNCTION public.child_island_style_save(uuid, jsonb) FROM PUBLIC, anon, growth_app;
GRANT EXECUTE ON FUNCTION public.child_island_style_save(uuid, jsonb) TO authenticated;
