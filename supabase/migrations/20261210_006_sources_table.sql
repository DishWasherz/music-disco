-- Section 9: new sources table, extend mentions.source, add picks.favorite

-- 1. Extend mentions.source allowed values
ALTER TABLE mentions DROP CONSTRAINT mentions_source_check;
ALTER TABLE mentions ADD CONSTRAINT mentions_source_check
  CHECK (source IN (
    'qobuz', 'telerama', 'manual',
    'bandcamp', 'rough_trade', 'aquarium_drunkard', 'hearing_things',
    'line_of_best_fit', 'nbfoh', 'nova', 'tiny_desk', 'year_end',
    'qobuz_interview', 'gilles_peterson', 'pam', 'tsfjazz'
  ));

-- 2. Add favorite to picks
ALTER TABLE picks ADD COLUMN favorite boolean NOT NULL DEFAULT false;

-- 3. Create sources table
CREATE TABLE sources (
  id text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  enabled_at timestamptz,
  last_checked_at timestamptz,
  last_error text
);

ALTER TABLE sources ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read sources"
  ON sources FOR SELECT TO authenticated USING (true);

CREATE POLICY "Authenticated users can update sources"
  ON sources FOR UPDATE TO authenticated
  USING (true) WITH CHECK (true);

-- Restrict authenticated to only update enabled and enabled_at
REVOKE UPDATE ON sources FROM authenticated;
GRANT UPDATE (enabled, enabled_at) ON sources TO authenticated;

-- 4. Seed with launch values (section 10)
INSERT INTO sources (id, enabled, enabled_at) VALUES
  ('qobuz_semaine',      true,  now()),
  ('qobuz_qobuzissime',  true,  now()),
  ('qobuz_chronique',    true,  now()),
  ('qobuz_roundup',      true,  now()),
  ('qobuz_grands_angles', true,  now()),
  ('telerama',           true,  now()),
  ('tiny_desk',          true,  now()),
  ('tsfjazz',            true,  now()),
  ('year_end_2026',      true,  now()),
  ('qobuz_interview',    false, null),
  ('gilles_peterson',    false, null),
  ('bandcamp_jazz',      false, null),
  ('bandcamp_soul',      false, null),
  ('bandcamp_folk',      false, null),
  ('bandcamp_reissues',  false, null),
  ('bandcamp_beats',     false, null),
  ('bandcamp_hiphop',    false, null),
  ('rough_trade',        false, null),
  ('aquarium_drunkard',  false, null),
  ('hearing_things',     false, null),
  ('nova',               false, null),
  ('pam',                false, null);
