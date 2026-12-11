# Discoveries: brief update 3 (for a new agent)

You are picking up a project another agent built. Read this whole file before touching anything. Save it in the repo as `BRIEF-update-3.md` and commit it.

## 0. Context and rules

**Who**: Alexis, beginner with Git and local development. He talks to you from VS Code on his MacBook Air (Apple Silicon) and tests on his iPhone. Explain what you do in plain words, one step at a time.

**What**: "Discoveries", a personal music journaling app. Albums reviewed by the press arrive in a crate every week; Alexis previews tracks, reads what the press says, puts albums on deck, listens fully in Qobuz, keeps an entry point (usually track 1) and writes notes in a journal.

- Repo: `DishWasherz/music-disco` (public), local folder `~/Documents/Dev-Stuff/music-disco`.
- Live site: `https://dishwasherz.github.io/music-disco/` (GitHub Pages, deployed on every push to `main`).
- Stack: Vite + TypeScript front end, Supabase (Free, EU) for auth and data, GitHub Actions for jobs: `collect.yml` (weekly collector `scripts/collect.mjs`, Fridays 07:40 UTC), `keepalive.yml` (daily), `deploy.yml`.
- Specs: `BRIEF.md` (original), `BRIEF-update-2.md` (second round, built). This file wins where they differ.

**Before anything**:

1. `gh auth switch --user DishWasherz` (or `gh auth login --web` if that account is missing), then check `gh api user --jq .login` prints `DishWasherz`. Never use another GitHub account.
2. `cd ~/Documents/Dev-Stuff/music-disco && git pull`.
3. Read `BRIEF.md`, `BRIEF-update-2.md`, then `scripts/collect.mjs`, `src/screens/crate.ts`, `src/sources.ts` and `supabase/migrations/`. Tell Alexis in 5 lines what you understood before changing code.

**Rules that always apply**:

- Supabase: every table in an API-exposed schema gets `enable row level security` plus its policies in the same migration that creates it. Never disable RLS (an empty result means a missing policy: fix the policy). Never put the `service_role` key in front-end code. Before creating any new table, stop and ask Alexis who reads and writes it.
- Show Alexis the SQL of every migration before applying it, and the result after.
- No API key in the code, the repo, the page or the chat. When a secret is needed, tell Alexis the exact command (`gh secret set NAME` or the Supabase dashboard path) and let him type the value.
- Work in the order of section 7. Stop after each step, tell Alexis what changed and how to check it on his phone, and wait for his go.
- Never delete records Alexis decided on (anything on deck, kept, let go or not for me), nor his notes. For any bulk delete or merge, show the list first and wait for his yes.

**Access rules for the tables** (validated by Alexis). "You" = Alexis signed in. "Jobs" = GitHub Actions with the service role.

| Table | Read | Write |
|---|---|---|
| `releases`, `tracks`, `mentions` | You | Jobs, and you (manual recos and imports) |
| `dossiers` | You | Jobs only |
| `entries` | You | You. **Jobs may insert rows with status `new` only, and never update or delete any row** (decided 11 Dec 2026) |
| `picks`, `notes` | You only | You only |
| `listens` | You only | Jobs only |
| `sources` | You and Jobs | You: `enabled`, `enabled_at` only. Jobs: `last_checked_at`, `last_error` |

## 1. Collector fixes (the crate is flooded and some sources import wrong albums)

An audit of `scripts/collect.mjs` and `src/screens/crate.ts` found the problems below. Fix them in the order of section 7.

### 1a. Review dates and the 4-week window

- `insertMention` never writes `mentions.published_on`, and the crate treats any release created in the last 4 weeks as recent (`e.release?.created_at >= cutoff` in `crate.ts`). Result: all 611 records of the first run show under "This month".
- Write `published_on` for every new mention: Qobuz from the article (date on the rendered page, or in the URL when present); Télérama from each review page; Tiny Desk from the feed's `pubDate`; Bandcamp from the column article date; Nova Tunes from Deezer's `release_date`; manual recos and imports: the day they are saved.
- Backfill `published_on` for existing mentions the same way.
- Crate window: a record is "This month" only if its most recent mention's `published_on` is within 4 weeks. Remove the `created_at` fallback. No known date: Backlog.
- Report to Alexis: records under "This month" before and after.

### 1b. No repeated mentions, no repeated summaries

Every week, the Télérama and Qobuz paths add a new mention to albums already in the database, and Télérama calls OpenAI again for each of them.

- Before inserting a mention, skip it if one already exists for the same release, source and URL. Only call OpenAI for a mention that is new.
- Add a unique index on `mentions (release_id, source, url)` (show the SQL first) after removing existing duplicates: show Alexis the count of duplicates before deleting them.

### 1c. Genre filter

The drop list is applied nowhere in the weekly job. Apply it to every source except Tiny Desk, Gilles Peterson, TSFJazz, Nova Tunes and manual recos: drop classical, chanson, reggae, metal; keep everything else.

- `releases.genre` uses the 10 labels already in the app (Jazz, Soul & R&B, Hip-hop, Electronic, Folk, Rock & Indie, World, Pop, Blues, Country). Source order: Télérama genre list, Qobuz album page, Deezer album genre (`/album/{id}` → `genres`).
- Existing records in a dropped genre: list them for Alexis with their source; do not delete or hide them until he answers.

### 1d. Duplicate albums

Tyler Ballgame's "For the First Time, Again" shows both in the Journal (kept, from the pasted playlist) and in the crate (Qobuz roundup, Télérama 3T). The Journal counts 56 kept tracks while `entry-points-paste.txt` has 55 lines. `findExistingRelease` matches the exact title with `ilike` and uses `maybeSingle()`, which fails when two rows match, so the collector then inserts another one.

- Match on Deezer album ID first, then on normalized artist + title: lowercase, accents and punctuation removed, a leading "The" ignored, edition tags such as "(Deluxe)", "(Remastered)", "(Expanded Edition)" ignored. Use the same function in the collector, the paste import and manual recos.
- Find the existing duplicates. Show Alexis the list of merges, then merge: keep one release, move its `mentions`, `tracks`, `entries`, `picks` and `notes` to it, delete the other. When two `entries` rows collide, keep the decided one (`kept` > `on_deck` > `let_go` > `not_for_me` > `later` > `new`).
- Explain the 56th kept track: list kept picks that do not come from a line of the paste file, and lines that created two picks.
- Rule from now on: when a source reviews an album Alexis already put on deck or kept, add the mention but do not bring the album back to the crate; show it as a new clipping on the On deck card or the Journal entry ("Also reviewed by Télérama, 3T").

### 1e. Summaries for every source, and a backfill switch

Summaries exist for Télérama only. Add them for Qobuz (article text from the Playwright-rendered page), Bandcamp, Aquarium Drunkard and Rough Trade, with the same OpenAI prompt (2-sentence English paraphrase, never copied text, tracks named in the review). Model `gpt-4o-mini` is fine; tell Alexis the new expected monthly cost.

Add a `backfill_summaries` input to the `collect.yml` manual trigger (`workflow_dispatch`): when set, the run writes missing summaries for records in the crate window only. Alexis can run it from the GitHub app on his phone. Show him how.

### 1f. The 201 albums without a cover

The previous agent says they are not on Deezer. More likely their artist and title were guessed from Qobuz URL slugs and point Deezer at the wrong search. For each one: if it has a `qobuz_url`, render that page with Playwright to get the real artist and title, then search Deezer again. Then show Alexis what is left, grouped by source, and ask what to do with them.

### 1g. Source parsers

| Source | Fix |
|---|---|
| Qobuz, 4 switches | Today, if any of the four is on, all four kinds are collected. Collect each kind (Album de la semaine, Qobuzissime, Chronique, monthly roundup) only when its own switch is on |
| Qobuz Grands Angles | Dossier pages are fetched without Playwright, so album links may be missing: render them with Playwright and take artist and title from the album cards, not the slug. The mention gets the dossier URL (the call passes `url` where `processAlbum` expects `articleUrl`) |
| Qobuz Interviews | Same: Playwright, real artist and title from the album card |
| Télérama | Fine apart from 1a, 1b and section 2 |
| Bandcamp (6 columns) | The parser reads the column index page, whose items are monthly column articles, not albums. Open the newest column article (only if newer than the last run), and extract each album from its Bandcamp embeds or album links (artist and title from the embed, or from the album page title "Album | Artist") |
| Rough Trade | The URL and selectors were never verified. Check the real Album of the Month page; if you cannot find a reliable one, tell Alexis and leave the source off |
| Aquarium Drunkard | Keep only posts titled "Artist :: Album"; skip everything else |
| Hearing Things | **Remove** (decided 11 Dec 2026): delete it from `src/sources.ts`, the collector and the `sources` table (show the SQL) |
| Tiny Desk | "Latest album" today is the first album Deezer returns, often old or a single. Take the most recent `release_date` among the artist's albums (prefer `record_type` album, then EP). On the record, add a "Watch on NPR" button with the concert link |
| TSFJazz | The parser guesses from homepage links. Find the real page of the Sunday show "Jazzlive : album souvenir" and parse the album from each episode; if you cannot find a reliable page, tell Alexis and leave the source off |
| Gilles Peterson, PAM | Still stubs, both switched off. Build them last (section 7): BBC Radio 6 Music episode pages for Gilles Peterson (tracks from releases out in the last 3 months, no genre filter), PAM's weekly "new albums" article |
| Nova Tunes | Works. Only add `published_on` (1a) |

### 1h. Deck order

The On deck order is saved by swapping `decided_at` values, which corrupts the decision dates. Add `entries.deck_position integer` (existing table, policies unchanged, show the SQL), order On deck by it, and stop touching `decided_at` when reordering.

## 2. A smaller crate

Target: about 10 to 15 new records a week.

- **Qobuz monthly roundup as one card**: "Les meilleurs albums de <mois>" no longer adds each album to the crate. It becomes one card, "Qobuz: best of <month>, N albums", with the Qobuz sticker and the first 4 covers in a grid. Tapping it opens the list (cover, artist, title, genre tag, the roundup's line about each album as a short paraphrase), with a **Pull into the crate** button per album. Albums also mentioned by another source show in the crate as usual. Store each roundup as a `dossiers` row; if the model needs more, ask Alexis first. Convert existing roundup records the same way, except those on deck or kept.
- **Télérama**: 4T (Bravo) in the crate; 3T (Très bien) in the Backlog unless another source also mentions the album. Apply to existing records too, except those on deck or kept.
- No weekly cap for now.

## 3. "Send to" in Paste a list, and the to-listen import

Replace the toggle "These are already my entry points" with a "Send to" choice: **Crate** (default), **On deck** (each line's album goes to the end of the On deck queue, `entries.status` = `on_deck`, no `picks` row until Keep it), **Already my entry points** (what the toggle did). Line format unchanged ("artist – track" or "artist – track – album", "♥" for a favorite).

Then Alexis pastes `on-deck-paste.txt` (40 lines, his Qobuz "to listen" list) with "Send to: On deck" and the chip `My Qobuz to-listen list` (`mentions.source` = `manual`, `recommended_by` = `My Qobuz to-listen list`):

- albums go on deck in the file's order (use `deck_position` from 1h);
- the track on the line is the one that made him save the album: show it first in "Tracks to try" with a "from your list" tag (store it with `tracks.cited_in_review`, or ask before adding a column); the Keep it picker still preselects track 1;
- skip lines whose album is already on deck or kept and list them in the review step; unmatched albums still go on deck with the "not found" flag and a search link.

## 4. Full tracklist with previews

The collector stores only 3 tracks per album (Nova Tunes: all). Store every track from Deezer (`position` in album order) and backfill existing releases.

- Record page and On deck cards: the 3 "Tracks to try" stay on top; below them a **Full tracklist** section, collapsed by default, with a preview button on every track (fresh preview URL at play time, as already built with JSONP).
- "Play all" and the autoplay rule continue down the full tracklist without playing a track twice.
- The Keep it picker chooses from the full tracklist.

## 5. Year-end 2026 crate

`scripts/year-end-2026.mjs` exists but nothing runs it. Add a workflow `year-end.yml` with a manual trigger only, using the same secrets as the collector, and a `dry_run` input that only prints what it would import (counts per source and per list). Show Alexis how to run it from the GitHub app. He runs the dry run around 28 December, when the lists are out, then the real run. It must respect 1a to 1d (dates, no duplicate mentions, genre filter, matching).

## 6. Checks

- "This month" shows only records whose latest review date is within 4 weeks; the count is in the tens, not hundreds.
- Running the collector twice in a row adds no mention and no OpenAI call the second time.
- Tyler Ballgame shows once, in the Journal, with its Qobuz and Télérama clippings; the kept count matches the paste file.
- A Bandcamp column, a Tiny Desk concert and a Qobuz Grands Angles dossier each import albums with the right artist and title (show Alexis 3 examples of each).
- The November roundup is one card; no 3T-only Télérama record is in the crate.
- On deck shows the 40 albums from `on-deck-paste.txt` in order, each with its listed track first; pasting the file again skips every line.
- A record's full tracklist plays track 5, then track 6.
- The year-end dry run prints counts per source.
- Signed out, every table still returns nothing.

## 7. Order of work

Stop after each step and wait for Alexis's go.

1. Section 0: account check, pull, read, 5-line summary.
2. 1a and 1b (dates, window, mentions), then 1d (duplicates), then 1c (genres).
3. 1g except Gilles Peterson and PAM, then 1f, then 1e (summaries and backfill switch).
4. Section 2 (roundup card, Télérama 3T).
5. 1h (deck order), then section 3 (Send to, to-listen import: Alexis pastes the file himself).
6. Section 4 (full tracklist).
7. Section 5 (year-end workflow).
8. Gilles Peterson and PAM collectors (1g), switched off until Alexis turns them on.
