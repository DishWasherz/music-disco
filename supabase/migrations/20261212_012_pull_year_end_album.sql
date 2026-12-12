CREATE FUNCTION public.pull_year_end_album(target_dossier uuid, target_release uuid)
RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  entry_status text;
  existing_entry boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.dossiers d
    JOIN public.mentions m ON m.dossier_id = d.id
    WHERE d.id = target_dossier AND d.type = 'roundup' AND d.title = 'Year-end 2026'
      AND m.release_id = target_release AND m.source = 'year_end'
  ) THEN
    RAISE EXCEPTION 'This album is not on the year-end card';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_release::text, 0));
  SELECT EXISTS (SELECT 1 FROM public.entries WHERE release_id = target_release)
    INTO existing_entry;
  entry_status := public.ensure_crate_entry(target_release);
  IF entry_status NOT IN ('new', 'later') THEN RETURN entry_status; END IF;

  IF existing_entry AND EXISTS (
    SELECT 1 FROM public.mentions
    WHERE release_id = target_release AND (
      dossier_id IS NULL OR (source <> 'year_end' AND
        (source <> 'qobuz' OR lower(coalesce(kind, '')) <> 'roundup'))
    )
  ) THEN
    RETURN 'already_in_crate';
  END IF;

  INSERT INTO public.mentions (
    release_id, dossier_id, source, kind, recommended_by, published_on
  ) VALUES (
    target_release, target_dossier, 'manual', 'Pulled from year-end',
    'Year-end 2026', (now() AT TIME ZONE 'UTC')::date
  );
  RETURN 'pulled';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pull_year_end_album(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pull_year_end_album(uuid, uuid) TO authenticated;
