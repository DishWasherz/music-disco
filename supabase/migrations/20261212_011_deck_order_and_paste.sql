ALTER TABLE public.entries ADD COLUMN deck_position integer;

WITH queue AS (
  SELECT id, row_number() OVER (ORDER BY decided_at ASC NULLS LAST, id) AS position
  FROM public.entries WHERE status = 'on_deck'
)
UPDATE public.entries e SET deck_position = q.position
FROM queue q WHERE e.id = q.id;

CREATE SEQUENCE public.deck_position_seq AS integer;
ALTER SEQUENCE public.deck_position_seq OWNED BY public.entries.deck_position;
SELECT setval('public.deck_position_seq', coalesce(max(deck_position) + 1, 1), false)
FROM public.entries;
REVOKE ALL ON SEQUENCE public.deck_position_seq FROM PUBLIC, anon;
GRANT USAGE ON SEQUENCE public.deck_position_seq TO authenticated, service_role;

CREATE FUNCTION public.assign_deck_position()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NEW.status <> 'on_deck' THEN
    NEW.deck_position := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.status <> 'on_deck' THEN
    NEW.deck_position := pg_catalog.nextval('public.deck_position_seq'::regclass);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.assign_deck_position() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_deck_position() TO authenticated, service_role;

CREATE TRIGGER entries_assign_deck_position
BEFORE INSERT OR UPDATE OF status ON public.entries
FOR EACH ROW EXECUTE FUNCTION public.assign_deck_position();

CREATE FUNCTION public.reorder_deck(ordered_entries uuid[])
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  positions integer[];
BEGIN
  SELECT array_agg(deck_position ORDER BY deck_position) INTO positions
  FROM (
    SELECT deck_position FROM public.entries
    WHERE status = 'on_deck' AND id = ANY(ordered_entries)
    ORDER BY id FOR UPDATE
  ) AS locked;
  IF cardinality(ordered_entries) IS DISTINCT FROM cardinality(positions) THEN
    RAISE EXCEPTION 'The On Deck queue changed. Reload and try again.';
  END IF;

  UPDATE public.entries e SET deck_position = positions[requested.ordinality]
  FROM unnest(ordered_entries) WITH ORDINALITY AS requested(id, ordinality)
  WHERE e.id = requested.id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reorder_deck(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_deck(uuid[]) TO authenticated;

CREATE FUNCTION public.paste_album_on_deck(
  target_release uuid, track_title text, catalog_track bigint,
  first_title text, first_track bigint, source_chip text, album_found boolean,
  favorite boolean
)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  prior_entry uuid;
  list_mention uuid;
  mention_kind text;
  mention_context text;
  pasted_track uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_release::text, 0));
  IF EXISTS (SELECT 1 FROM public.entries WHERE release_id = target_release AND status = 'kept') THEN
    RETURN 'kept';
  END IF;
  IF EXISTS (SELECT 1 FROM public.entries WHERE release_id = target_release AND status = 'on_deck') THEN
    RETURN 'on_deck';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.picks p JOIN public.tracks t ON t.id = p.track_id
    WHERE t.release_id = target_release AND p.status = 'kept'
  ) THEN RETURN 'kept'; END IF;

  SELECT id INTO prior_entry FROM public.entries WHERE release_id = target_release
  ORDER BY decided_at DESC NULLS LAST, id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    UPDATE public.entries SET status = 'on_deck', decided_at = now()
    WHERE id = prior_entry AND status NOT IN ('on_deck', 'kept');
    IF NOT FOUND THEN
      RETURN (SELECT status FROM public.entries WHERE id = prior_entry);
    END IF;
  ELSE
    INSERT INTO public.entries (release_id, status, decided_at)
    VALUES (target_release, 'on_deck', now());
  END IF;

  IF first_track IS NOT NULL AND first_title IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.tracks
    WHERE release_id = target_release AND (deezer_track_id = first_track OR position = 1 OR is_first)
  ) THEN
    INSERT INTO public.tracks (release_id, title, deezer_track_id, position, is_first)
    VALUES (target_release, first_title, first_track, 1, true);
  END IF;

  SELECT id INTO pasted_track FROM public.tracks
  WHERE release_id = target_release
    AND ((catalog_track IS NOT NULL AND deezer_track_id = catalog_track)
      OR lower(btrim(title)) = lower(btrim(track_title)))
  ORDER BY (catalog_track IS NOT NULL AND deezer_track_id IS NOT DISTINCT FROM catalog_track) DESC, id
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.tracks (release_id, title, deezer_track_id, cited_in_review)
    VALUES (target_release, track_title, catalog_track, true) RETURNING id INTO pasted_track;
  ELSE
    UPDATE public.tracks SET cited_in_review = true, deezer_track_id = coalesce(deezer_track_id, catalog_track)
    WHERE id = pasted_track;
  END IF;

  mention_kind := CASE WHEN album_found THEN 'Pasted to On Deck' ELSE 'Pasted to On Deck (not found)' END;
  mention_context := pasted_track::text || CASE WHEN favorite THEN ':favorite' ELSE '' END;
  SELECT id INTO list_mention FROM public.mentions
  WHERE release_id = target_release AND source = 'manual'
    AND kind IN ('Pasted to On Deck', 'Pasted to On Deck (not found)');
  IF FOUND THEN
    UPDATE public.mentions SET kind = mention_kind, recommended_by = source_chip,
      context = mention_context, published_on = (now() AT TIME ZONE 'UTC')::date
    WHERE id = list_mention;
  ELSE
    INSERT INTO public.mentions (release_id, source, kind, recommended_by, context, published_on)
    VALUES (target_release, 'manual', mention_kind, source_chip, mention_context,
      (now() AT TIME ZONE 'UTC')::date);
  END IF;
  RETURN 'added';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.paste_album_on_deck(uuid, text, bigint, text, bigint, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.paste_album_on_deck(uuid, text, bigint, text, bigint, text, boolean, boolean) TO authenticated;
