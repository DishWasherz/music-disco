# Discoveries: brief update 2 (fixes, sources, albums on deck, imports)

Read `BRIEF.md` first. This update adds to it; where the two differ, this update wins. Save it in the repo as `BRIEF-update-2.md` and commit it. It also takes your build report into account. **Work in the order of section 14**, starting with the fixes of section 13, and stop after each step to show Alexis the result.
## 0. Qobuz magazine, more sections

Keep everything from `BRIEF.md` (Album de la semaine, Qobuzissime, Chronique, monthly roundup, Grands Angles). Grands Angles: keep artist deep dives and genre panoramas, skip country and label ones, and import the back catalogue once as a backlog (the source filter of section 3 lets Alexis browse it over time).

Also collect the Interviews section (`/fr-fr/magazine/section/interviews`): each interview becomes a record with the artist's latest album and its tracks to try.

---

## 1. New automatic sources (weekly job)

**The genre filter changes** (replaces the list in `BRIEF.md` section 3). Keep: folk, blues, country, rock and alternative, jazz, soul and R&B, world, pop, **hip-hop and rap**, **electronic** (downtempo, trip hop, house, dance included). Still drop: classical, chanson, reggae, metal. For Télérama, check whether its album lists have rap and electro genre pages next to `/liste/albums/folk/` and friends; if they exist, collect them too and tell Alexis the URLs.

Apply this filter to every source unless a row says otherwise. Same rules as before: short paraphrased summaries in English, never copied text, always the source URL, dedupe into one `releases` row with one `mentions` row per source.

Rows marked **trial** are on probation: Alexis decides after a few weeks, using the Sources page (section 10), whether to keep them. Keep the list of sources in one config file in the code (for example `src/sources.ts`: id, label, one-line description, URL, cadence, `trial: true|false`); switching a source on or off happens on the Sources page, not in the code.

| Source | What to collect | Cadence | Notes |
|---|---|---|---|
| Gilles Peterson | Tracklists of his weekly Saturday show on BBC Radio 6 Music (episode pages on `bbc.co.uk/programmes`). Keep only tracks from releases out in the last 3 months; each becomes a record with that track as its first track to try. Also his occasional "best of" lists (half-year, year-end) on his own sites | Weekly | No genre filter: his selection is the filter. `mentions.source` = `gilles_peterson` |
| Pan African Music (PAM) | The weekly "new albums you should listen to this week" selection on `pam.media` (French or English edition, whichever is complete) | Weekly | **Trial.** `mentions.source` = `pam` |
| TSFJazz | The Sunday show "Jazzlive : album souvenir": one older album per episode. Find its page on `tsfjazz.com` | Weekly | No genre filter. These are past albums: label the record "Deep cut". `mentions.source` = `tsfjazz` |
| Bandcamp Daily, more columns | Best Beat Tapes (`/best-beat-tapes`) and Best Hip-Hop (`/best-hip-hop`), on top of the four columns below | Monthly | **Trial.** Same `bandcamp` source |
| Bandcamp Daily | Only the monthly columns Best Jazz, Best Soul, Best Folk, Best Reissues (`daily.bandcamp.com/best-jazz`, `/best-soul`, `/best-folk`, `/best-reissues`). Not Album of the Day, not Essential Releases | Monthly | Reissues are welcome: they are the deep cuts |
| Rough Trade | Album of the Month (`blog.roughtrade.com`, tag album-of-the-month) | Monthly | |
| Aquarium Drunkard | Free posts about records (reviews, reissues, archival releases). Skip posts behind the membership wall | Weekly check | Archival and reissued records are welcome |
| Hearing Things | The "five albums" column (`hearingthings.co/tag/five-albums`) | Check its frequency and tell Alexis | |
| Radio Nova, Nova Tunes | Each Nova Tunes compilation volume as one record (various artists): every track is a track to try, not just 3 | New volume about every six months | Also import the back catalogue of past volumes once, as a backlog |

## 2. Year-end crate (one-off, December 2026)

Import these 2026 year-end lists into one crate called "Year-end 2026": Bandcamp Daily Best of 2026, Rough Trade Albums of the Year 2026, The Line of Best Fit 2026 ranking and its staff picks of underappreciated records, Aquarium Drunkard's year-end review (free part only), New Bands for Old Heads "The Best Albums for Old Heads of 2026" (4 parts), Qobuz's best of 2026. Télérama's top 50 is paywalled: skip it.

- Apply the genre filter.
- Sort the crate by how many lists name each album (shown as "on 4 lists"), then each list's unique picks.
- The Line of Best Fit and New Bands for Old Heads are year-end only for now; do not follow them weekly.

## 3. Filter by source

The crate gets a source filter (chips or a dropdown) listing the sources that are switched on (section 10): every source above, Qobuz, Télérama, Gilles Peterson, PAM, TSFJazz, Tiny Desk, each manual recommender, and "Year-end 2026". Alexis wants to work through the Nova Tunes backlog over time, so the filter must remember its last choice.

## 4. Manual sources

Add these as ready-made chips in "Add a reco", alongside friends' names: `Owen Cutts (Old Music Friday)`, `sam_plier (Instagram)`, `Radiooooo`, `Tiny Desk`, `A podcast`, `An article`. The `mentions.source` for manual recos stays `manual`, with `recommended_by` holding the chip's name.

## 5. Import from a screenshot or a pasted list

Alexis screenshots Instagram posts (and friends' Spotify Wrapped) instead of typing. Build one "Import" entry in "Add a reco" with two modes:

- **Screenshot** (needs the OpenAI API key, see section 7): Alexis picks one or more images from his phone. A Supabase Edge Function `extract-recos` sends them to OpenAI's API (vision) and gets back a list of `{artist, title, kind: album|track, recommended_by, context}`. The account name visible on the post becomes `recommended_by`; the post's caption, summarized in one line, becomes `context`.
  - Show the extracted list for review before saving: Alexis can untick lines, fix names and change the source chip.
  - Do not store the screenshots: send them in the request, keep nothing after extraction.
  - The function checks Alexis's login (JWT) and writes the recos with his own token, so the database rules apply. No service role key in this function.
- **Paste a list**: a text box that accepts one line per track, "artist – track" or "artist – track – album" (from a Wrapped playlist or anything else), with the same review step and a source chip such as "Julien's Wrapped". A line ending with "♥" is a favorite. A toggle "These are already my entry points" sends the lines straight to the Journal as kept tracks instead of the crate (see section 11). Free, no API.

Then the usual matching (Deezer, later Spotify) runs on the saved recos.

## 6. Tiny Desk (decided)

Source: NPR's Tiny Desk series feed (about 2 new concerts a week). Each new concert becomes a record in the crate, with the video playable in the app and the artist's latest album with its tracks to try.

- **No genre filter**: keep every Tiny Desk.
- **No automatic research**: the record shows the Dig deeper button, with a Tiny Desk version of the prompt (ask for the artist's story, where this Tiny Desk set fits in their career, the albums to start with, and 2 to 4 good articles with links).

## 7. OpenAI API key (screenshots and press summaries)

Two uses, both with OpenAI's API, not Anthropic's: section 5's screenshot import (an image-capable model) and the press summaries of section 13c (a small text model). Pick current models that cost little; tell Alexis which ones and the expected monthly cost of each before turning them on. Alexis creates the key at platform.openai.com with a monthly spending limit, then stores it himself in two places: as a Supabase Edge Function secret `OPENAI_API_KEY` (screenshots) and as a GitHub Actions secret `OPENAI_API_KEY` (collector), with `gh secret set OPENAI_API_KEY`. Never in the code, the repo, the page or the chat.

## 8. Dig deeper opens ChatGPT, not Claude

This replaces the Dig deeper link in `BRIEF.md` section 6. The button opens `https://chatgpt.com/?hints=search&q=<encoded prompt>` (`hints=search` asks ChatGPT to search the web). Same prompt template as in `BRIEF.md`, and the Tiny Desk version from section 6 above. Test it on Alexis's phone and Mac; if the link stops prefilling, fall back to copying the prompt to the clipboard and opening `https://chatgpt.com/`. The "Paste what you learned" box stays as it is.

## 9. Data model changes in this update

- `mentions.source`: extend the allowed values with `bandcamp`, `rough_trade`, `aquarium_drunkard`, `hearing_things`, `line_of_best_fit`, `nbfoh`, `nova`, `tiny_desk`, `year_end`, `qobuz_interview`, `gilles_peterson`, `pam`, `tsfjazz`.
- `entries.status`: add the values `kept` and `let_go` to the allowed list (section 12). Existing table, policies unchanged. Show the SQL before applying.
- On the table that holds kept entry points (`picks` in `BRIEF.md`): add `favorite boolean not null default false`. Existing table, RLS already on, its "Alexis only" policies stay as they are. Show the SQL before applying.
- **New table `sources`** (access validated by Alexis on 10 Dec 2026). One row per automatic source; labels, URLs, descriptions and cadence stay in the config file (`src/sources.ts`), the table only holds state.
  - Columns: `id text primary key` (same ids as the config file), `enabled boolean not null default false`, `enabled_at timestamptz`, `last_checked_at timestamptz`, `last_error text`.
  - Read: Alexis, and the jobs. Write: Alexis can only change `enabled` and `enabled_at` (column-level grant: revoke `update` from `authenticated`, then grant `update (enabled, enabled_at)`; no insert, no delete). The jobs write `last_checked_at` and `last_error` with the service role, from GitHub Actions only.
  - In the same migration that creates it: `enable row level security`, a select policy and an update policy for Alexis using the same check as the other "Alexis" tables in `BRIEF.md`, and the seed rows with the launch values of section 10. Show the SQL before applying.
- No other new table, no view and no storage bucket. The Sources page counts are computed with normal queries under Alexis's login. If you think another table or a view is needed, stop and ask Alexis who reads and writes it before writing the migration (a view would need `security_invoker = true` so RLS still applies).

## 10. Sources page (explore and switch on or off)

A "Sources" page, reachable from the Journal and from the crate's source filter. Alexis starts with a few sources and adds the others over time.

Each automatic source is a card: sticker color, label, "trial" badge when it applies, one line on what it brings, cadence, a link to the source's site, the date of its last item, an **on/off switch**, and three counts: **Pending** (records still in the crate), **Reviewed** (records Alexis decided on, whatever the decision), **Entry points** (tracks from that source that ended up kept). A record mentioned by two sources counts for both. If `last_error` is set or `last_checked_at` is older than twice the cadence, the card says the source looks broken. Manual recos and imports are always on: they appear in a small "Always on" group with their counts, no switch. Sort: switched-on sources first, then by Entry points per reviewed record, lowest first, so the ones worth trimming sit at the top. Tapping the counts opens the crate filtered on that source (section 3).

What the switch does:

- **The collector** reads `sources` at the start of each run, skips every source that is off, and writes `last_checked_at` and `last_error` for the ones it ran.
- **Turning a source on**: the next run fetches only its latest issue, not months of history. Backlog sources (Qobuz Grands Angles, Nova Tunes) also load their back catalogue once.
- **Turning a source off**: its pending records disappear from the crate but are not deleted, and come back if it is turned on again. Kept tracks, notes and the Journal are never touched. A record also mentioned by a source that is on stays visible.

At launch (seed values):

| On | Off |
|---|---|
| Qobuz Album de la semaine, Qobuzissime and Chronique; Qobuz monthly roundup; Qobuz Grands Angles (with backlog); Télérama Bravo / Très bien; Tiny Desk; TSFJazz album souvenir; Year-end 2026 crate | Qobuz Interviews; Gilles Peterson; Bandcamp Best Jazz / Soul / Folk / Reissues; Bandcamp Beat Tapes and Hip-Hop (trial); Rough Trade; Aquarium Drunkard; Hearing Things; Nova Tunes; PAM (trial) |

## 11. Start the Journal from Alexis's current playlist

Alexis already keeps an "Album Entry Points" playlist on Qobuz. He will paste it once through "Paste a list" with the toggle "These are already my entry points" on (the list is in `entry-points-paste.txt`, which he gives you or pastes himself). For those lines:

- create the release and track, an `entries` row with status `kept`, then a `picks` row `kept` dated the import day, with `mentions.source` = `manual` and `recommended_by` = `My Qobuz playlist`;
- lines ending with "♥" get `favorite = true` (3 of them);
- run the usual matching (Deezer, later Spotify);
- spaced repetition: these tracks start at the 30-day step, and their first revisits are spread at random over the next 90 days, so they do not crowd out new discoveries (the 3-a-day cap still applies);
- Stuck or Faded is judged on the 30 days after the import, like any other kept track.

## 12. On deck holds albums, not tracks

Alexis judges albums; the entry point (usually track 1) only comes at the end. This replaces the "A record" and "On deck" parts of `BRIEF.md` section 5 where they talk about tracks going on deck.

**A record** (crate): unchanged up to the decision. Alexis previews the tracks to try (up to 3, autoplay rule as before), reads the clippings, adds tags and a few words. Then three buttons: **Not for me**, **Put on deck** (the whole album, no track choice here), or leave it in the crate for later. Remove the track checkboxes and "Put N tracks on deck".

**On deck**: a queue of albums, newest at the end, with a drag handle to reorder. Each album card has:

- cover, title, provenance stickers, Alexis's tags and note from the crate;
- **Open album in Qobuz** (and later Spotify), the main way to give it a full listen; the tracks to try still play as previews inside the app, and "Play all" plays the previews of every album in the queue;
- the note stamped at the current second, as before, saved on the album;
- two buttons: **Keep it** and **Let go**. Drop the "Again" button.

**Keep it** opens a short picker with the album's tracklist: track 1 is preselected as the entry point; Alexis can swap it or add up to 2 more, then confirms. For a various-artists compilation (Nova Tunes and the like), nothing is preselected and any number of tracks can be picked. On confirm: `entries.status` = `kept`, one `picks` row per chosen track with status `kept` and `kept_at` now. Those tracks then follow the usual path: Journal, Spotify queue (phase 2), spaced repetition, Stuck or Faded.

**Let go**: `entries.status` = `let_go`, no `picks` row. The album leaves the deck and counts as reviewed with 0 entry points on the Sources page. It shows in the Journal as "tried, let go", greyed out, with its notes.

`picks` rows are only created on Keep it, directly as `kept`; the `on_deck` value of `picks.status` is no longer used. "Back from your journal" (spaced repetition) is unchanged: it brings back kept entry point tracks, not albums.

Check: put an album on deck from the crate, keep it with track 1, and verify one `entries` row `kept` and one `picks` row `kept`; put another on deck and let it go, and verify `let_go` with no `picks` row.

## 13. Fixes after the first build

Alexis read your build report. Decisions and fixes, to do before anything else in this update.

### 13a. Database grants

Granting table access to `anon` was not needed: nothing in the app works signed out. Revoke every privilege on the public tables from `anon`, and revoke the default privileges for `anon` too, so new tables do not get them. Keep only the grants `authenticated` needs for the policies in `BRIEF.md` and this update. RLS stays on everywhere; never disable it.

Check: rerun the check of `BRIEF.md` step 2 (signed out, every table returns nothing or is refused; signed in, each table behaves as listed). Show Alexis the SQL before applying, and the check results after.

### 13b. Previews that do not expire

Deezer preview URLs are signed with an expiry (`hdnea=exp=...` in the URL), so the `preview_url` values saved by the collector will stop playing. Fetch a fresh preview URL at play time instead:

1. First try Deezer's API from the browser in JSONP mode (`https://api.deezer.com/track/{id}?output=jsonp&callback=...`), which avoids the CORS block.
2. If that does not work, add a small Supabase Edge Function `deezer-preview`: takes a Deezer track ID, checks Alexis's login (JWT), calls Deezer server-side and returns the preview URL. No secret, no service role, no database write.

Keep `preview_url` only as a short-lived cache, refreshed when it fails to play. Check: a track collected on the first run, more than a few days old, still plays.

### 13c. Press summaries and real Qobuz titles

The record page must show what the press says before the decision buttons; "Rated 4T by Télérama" is not enough. In the weekly collector:

- **Qobuz**: render the pages with a headless browser (Playwright) in the GitHub Action, so you get the real article titles, album links and text instead of guessing from URL slugs. Keep the slug parsing only as a fallback.
- **Télérama**: open each review page and use the public part (title, intro, the text visible without a subscription).
- **Summary**: send that text to OpenAI (small text model, key in the GitHub secret `OPENAI_API_KEY`, see section 7) and store a 2-sentence English paraphrase in `mentions.summary`, plus the tracks the review names (they feed "Tracks to try"). Never store or show the copied article text. If only a few lines are public, summarize those and say "from the intro".
- **Backfill**: summaries for records in the crate's 4-week window (13d) and for the Grands Angles dossiers. Backlog records get theirs only when Alexis runs the manual workflow with a `backfill_summaries` option, so he controls the cost.

Before turning it on, tell Alexis the model and the expected monthly cost.

### 13d. Clean up the crate: 4-week window, backlog, genres to skim

611 albums is months of reviews in one pile. Change the crate:

- **Window**: the crate shows records whose most recent mention is from the last 4 weeks. Older records go to a **Backlog** filter; nothing is deleted. Grands Angles dossiers and Nova Tunes back catalogue live in the backlog too. The weekly run adds new records to the window as usual.
- **Genres you can skim**: every record shows one genre label on its crate card (a small colored tag under the title) and on the record page. Fill `releases.genre` with one of: Jazz, Soul & R&B, Hip-hop, Electronic, Folk, Rock & Indie, World, Pop, Blues, Country. Source order: Télérama's genre list the album appears on, then the Qobuz album page genre, then Deezer's album genre. Backfill the 611 existing records.
- **Filters**: one filter sheet in the crate with three groups: **When** (This month, Backlog), **Genre** (the labels above), **Source** (section 3, switched-on sources only). It remembers the last choice. Keep the existing chips (New, From friends, Deep dives) inside it.

Check: the crate opens on this month's records only, each card shows its genre, and the Backlog filter shows the rest.

### 13e. Stuck and Faded without Last.fm

Last.fm keys now need a paid Pro account, so `BRIEF.md` section 4 (daily Last.fm sync) is dropped. Your time-based rule ("Stuck = kept 30+ days") marks every kept track Stuck after a month, so replace it with Alexis's answers at revisits:

- **Stuck**: Alexis tapped "Still love it" at the 10-day revisit (or later).
- **Faded**: he tapped "Done with it", or skipped 2 revisits in a row (a revisit counts as skipped when it was shown and not answered within 7 days).
- **Not yet**: kept tracks that have not reached the 10-day revisit show no badge.
- "What stuck this month" uses these rules.

Later (Spotify phase 2): a daily job reads Spotify's "recently played" (`GET /me/player/recently-played`, last 50 plays, scope `user-read-recently-played`) into `listens`, and a natural play then counts as a revisit, as `BRIEF.md` section 6 intended. That job needs a Spotify refresh token kept server-side: when you get there, stop and ask Alexis where it is stored before building it.

### 13f. Keep Supabase awake

The daily Last.fm sync was also what kept the free Supabase project from pausing after a week of low activity. The weekly collector alone is too close to that limit. Add a daily GitHub Actions job (any quiet hour) that makes one small read query against the database with the service role from the Actions secrets. Check: it runs green for 2 days in a row.

## 14. Order of work

Stop after each step, show Alexis the result on his phone, and wait for his go.

1. Section 13 fixes, in the order 13a, 13b, 13d, 13e, 13f, 13c (13c needs Alexis's OpenAI key in the GitHub secrets first: ask him to set it).
2. Section 12: albums on deck.
3. Section 9 migrations, the source config file and section 10 (Sources page with switches), with the launch values.
4. Section 11 and the "Paste a list" part of section 5: Alexis pastes `entry-points-paste.txt` to start his Journal.
5. Section 8: Dig deeper with ChatGPT.
6. New collectors: section 0 (Qobuz Interviews, switched off at launch), section 1, section 6 (Tiny Desk), then section 2 (Year-end 2026 crate, before the end of December).
7. Section 5 screenshot import (Edge Function `extract-recos`), after Alexis has set the Supabase secret.
