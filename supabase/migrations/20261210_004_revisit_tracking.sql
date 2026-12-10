-- 13e: Track revisit responses for Stuck/Faded badges
-- loved_at: set when "Still love it" at the 10-day revisit or later (= Stuck)
-- skipped_revisits: count of consecutive unanswered revisits (2 = Faded)
ALTER TABLE picks ADD COLUMN loved_at timestamptz;
ALTER TABLE picks ADD COLUMN skipped_revisits smallint NOT NULL DEFAULT 0;
