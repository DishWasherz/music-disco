CREATE FUNCTION public.save_album_decision(
  target_release uuid, target_entry uuid, decision text, selected_impressions text[],
  selected_tracks uuid[], favorite_track uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  previous public.entries%ROWTYPE;
  saved_entry uuid;
  decision_time timestamptz;
  created_picks uuid[] := '{}';
BEGIN
  IF decision IS NULL OR decision NOT IN ('not_for_me', 'let_go', 'kept') THEN
    RAISE EXCEPTION 'Unsupported album decision';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_release::text, 0));
  IF target_entry IS NOT NULL THEN
    SELECT * INTO previous FROM public.entries
    WHERE id = target_entry AND release_id = target_release FOR UPDATE;
    IF NOT FOUND OR (decision IN ('let_go', 'kept') AND previous.status <> 'on_deck')
      OR previous.status = decision THEN
      RAISE EXCEPTION 'This album has already changed';
    END IF;
  ELSIF decision <> 'not_for_me' OR EXISTS (
    SELECT 1 FROM public.entries WHERE release_id = target_release
  ) THEN
    RAISE EXCEPTION 'This album has already changed';
  END IF;

  decision_time := pg_catalog.clock_timestamp();
  IF decision = 'kept' THEN
    IF coalesce(cardinality(selected_tracks), 0) = 0 OR EXISTS (
      SELECT 1 FROM unnest(selected_tracks) AS selected(track_id)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.tracks WHERE id = selected.track_id AND release_id = target_release
      )
    ) THEN
      RAISE EXCEPTION 'Select tracks from this album';
    END IF;

    WITH added AS (
      INSERT INTO public.picks (track_id, status, kept_at, next_revisit_at, favorite)
      SELECT t.id, 'kept', decision_time, decision_time + interval '72 hours',
        t.id IS NOT DISTINCT FROM favorite_track
      FROM public.tracks t
      WHERE t.id = ANY(selected_tracks) AND NOT EXISTS (
        SELECT 1 FROM public.picks p WHERE p.track_id = t.id
      )
      RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO created_picks FROM added;
  END IF;

  IF target_entry IS NULL THEN
    INSERT INTO public.entries (release_id, status, impressions, decided_at)
    VALUES (target_release, decision, selected_impressions, decision_time)
    RETURNING id INTO saved_entry;
  ELSE
    UPDATE public.entries SET status = decision, decided_at = decision_time,
      impressions = coalesce(selected_impressions, previous.impressions)
    WHERE id = target_entry RETURNING id INTO saved_entry;
  END IF;

  RETURN jsonb_build_object(
    'entry_id', saved_entry, 'release_id', target_release,
    'decision', decision, 'decision_time', decision_time,
    'previous_status', previous.status, 'previous_decided_at', previous.decided_at,
    'previous_impressions', previous.impressions, 'previous_deck_position', previous.deck_position,
    'created_picks', created_picks
  );
END;
$$;

CREATE FUNCTION public.undo_album_decision(receipt jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  target_entry uuid := (receipt->>'entry_id')::uuid;
  target_release uuid := (receipt->>'release_id')::uuid;
  decision text := receipt->>'decision';
  decision_time timestamptz := (receipt->>'decision_time')::timestamptz;
  previous_status text := receipt->>'previous_status';
  previous_position integer := (receipt->>'previous_deck_position')::integer;
  created_picks uuid[];
  deleted_picks integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_release::text, 0));
  PERFORM 1 FROM public.entries
  WHERE id = target_entry AND release_id = target_release
    AND status = decision AND decided_at = decision_time
    AND decision IN ('kept', 'let_go', 'not_for_me')
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This decision has already changed';
  END IF;

  IF decision = 'kept' THEN
    SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(receipt->'created_picks'))
      INTO created_picks;
    DELETE FROM public.picks p USING public.tracks t
    WHERE p.id = ANY(created_picks) AND t.id = p.track_id AND t.release_id = target_release
      AND p.status = 'kept' AND p.kept_at = decision_time AND p.spotify_synced_at IS NULL;
    GET DIAGNOSTICS deleted_picks = ROW_COUNT;
    IF deleted_picks <> cardinality(created_picks) THEN
      RAISE EXCEPTION 'The saved tracks have already changed';
    END IF;
  END IF;

  IF previous_status IS NULL AND decision = 'not_for_me' THEN
    DELETE FROM public.entries WHERE id = target_entry;
  ELSE
    UPDATE public.entries SET status = previous_status,
      decided_at = (receipt->>'previous_decided_at')::timestamptz,
      impressions = CASE WHEN jsonb_typeof(receipt->'previous_impressions') = 'array'
        THEN ARRAY(SELECT jsonb_array_elements_text(receipt->'previous_impressions')) END
    WHERE id = target_entry;
    IF previous_status = 'on_deck' AND previous_position IS NOT NULL THEN
      -- The status trigger appends this entry. Its old queue position was freed by the decision.
      UPDATE public.entries SET deck_position = previous_position WHERE id = target_entry;
    END IF;
  END IF;
END;
$$;

CREATE FUNCTION public.return_journal_album_to_deck(target_release uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  prior_entry uuid;
  prior_status text;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_release::text, 0));
  SELECT id, status INTO prior_entry, prior_status
  FROM public.entries WHERE release_id = target_release
  ORDER BY (status = 'on_deck') DESC, (status IN ('kept', 'let_go')) DESC,
    decided_at DESC NULLS LAST, id
  LIMIT 1 FOR UPDATE;
  IF prior_status = 'on_deck' THEN RETURN; END IF;

  IF (prior_status IS NULL OR prior_status NOT IN ('let_go', 'kept')) AND NOT EXISTS (
    SELECT 1 FROM public.picks p JOIN public.tracks t ON t.id = p.track_id
    WHERE t.release_id = target_release AND p.status = 'kept'
  ) THEN
    RAISE EXCEPTION 'This album is not in the Journal';
  END IF;

  IF prior_entry IS NULL THEN
    INSERT INTO public.entries (release_id, status, decided_at)
    VALUES (target_release, 'on_deck', now());
  ELSE
    UPDATE public.entries SET status = 'on_deck', decided_at = now() WHERE id = prior_entry;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_album_decision(uuid, uuid, text, text[], uuid[], uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.undo_album_decision(jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.return_journal_album_to_deck(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_album_decision(uuid, uuid, text, text[], uuid[], uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.undo_album_decision(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.return_journal_album_to_deck(uuid) TO authenticated;
