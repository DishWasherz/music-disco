ALTER TABLE public.dossiers DROP CONSTRAINT dossiers_type_check;
ALTER TABLE public.dossiers ADD CONSTRAINT dossiers_type_check
  CHECK (type IN ('artist', 'genre', 'roundup'));

CREATE UNIQUE INDEX dossiers_monthly_roundup_url_key ON public.dossiers (url)
  WHERE type = 'roundup' AND url IS NOT NULL;

WITH months(slug, label) AS (
  VALUES ('janvier', 'January'), ('fevrier', 'February'), ('mars', 'March'),
    ('avril', 'April'), ('mai', 'May'), ('juin', 'June'), ('juillet', 'July'),
    ('aout', 'August'), ('septembre', 'September'), ('octobre', 'October'),
    ('novembre', 'November'), ('decembre', 'December')
), monthly AS (
  SELECT m.url, t.label, matched.year, min(m.published_on) AS published_on
  FROM public.mentions m
  CROSS JOIN LATERAL regexp_matches(m.url,
    '/les-meilleurs-albums-(?:de-|d-?)([a-z]+)-([0-9]{4})/?$') AS parts(value)
  CROSS JOIN LATERAL (SELECT parts.value[1] AS month, parts.value[2] AS year) matched
  JOIN months t ON t.slug = matched.month
  WHERE m.source = 'qobuz' AND lower(m.kind) = 'roundup'
  GROUP BY m.url, t.label, matched.year
)
INSERT INTO public.dossiers (title, type, url, published_on)
SELECT 'Qobuz: Best of ' || label || ' ' || year, 'roundup', url, published_on
FROM monthly ON CONFLICT (url) WHERE type = 'roundup' AND url IS NOT NULL DO NOTHING;

UPDATE public.mentions m SET dossier_id = d.id
FROM public.dossiers d
WHERE d.type = 'roundup' AND m.source = 'qobuz' AND lower(m.kind) = 'roundup'
  AND m.url = d.url AND m.dossier_id IS NULL;

CREATE FUNCTION public.ensure_crate_entry(target_release uuid)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  existing_status text;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_release::text, 0));
  SELECT status INTO existing_status FROM public.entries
  WHERE release_id = target_release
  ORDER BY (status NOT IN ('new', 'later')) DESC, decided_at DESC NULLS LAST, id
  LIMIT 1;
  IF FOUND THEN RETURN existing_status; END IF;

  INSERT INTO public.entries (release_id, status) VALUES (target_release, 'new');
  RETURN 'new';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_crate_entry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_crate_entry(uuid) TO authenticated, service_role;

CREATE FUNCTION public.pull_roundup_album(target_dossier uuid, target_release uuid)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  roundup_url text;
  entry_status text;
BEGIN
  SELECT d.url INTO roundup_url
  FROM public.dossiers d
  JOIN public.mentions m ON m.dossier_id = d.id
  WHERE d.id = target_dossier AND d.type = 'roundup'
    AND m.release_id = target_release AND m.source = 'qobuz' AND lower(m.kind) = 'roundup'
  LIMIT 1;
  IF NOT FOUND OR roundup_url IS NULL THEN RAISE EXCEPTION 'This album is not in this roundup'; END IF;

  entry_status := public.ensure_crate_entry(target_release);
  IF entry_status NOT IN ('new', 'later') THEN RETURN 'already_decided'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.mentions
    WHERE release_id = target_release AND dossier_id = target_dossier
      AND source = 'manual' AND kind = 'Pulled from roundup'
  ) THEN
    INSERT INTO public.mentions (
      release_id, dossier_id, source, kind, recommended_by, published_on
    ) VALUES (
      target_release, target_dossier, 'manual', 'Pulled from roundup',
      'Qobuz roundup', (now() AT TIME ZONE 'UTC')::date
    );
  END IF;
  RETURN 'pulled';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pull_roundup_album(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pull_roundup_album(uuid, uuid) TO authenticated;
