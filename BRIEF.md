# Discoveries: build brief for the coding agent

Owner: Alexis (GitHub `DishWasherz`, email `alexisdetaillac@gmail.com`).
Goal: a personal music journaling web app. New albums arrive from the press every Friday, Alexis listens and reads at his own pace, keeps a few entry-point tracks, writes notes, and later sees which ones actually stuck. Everything in the UI is in English.

Interface reference (5 phone screens): https://claude.ai/artifact/EHYUbjtTczUjxytVWBwvJD
Screens: The crate, A record, On deck, Journal, Add a reco.

---

## Setup: Alexis is new to Git and local development

Explain each step in one plain sentence before running it, and ask before installing anything. His machine is a MacBook Air (Apple Silicon). Work in this order:

1. Check what is installed: `xcode-select -p`, `git --version`, `brew --version`, `gh --version`, `node --version`. Report the result as a short list.
2. Install only what is missing:
   - Apple command line tools (gives Git): `xcode-select --install`. A macOS window opens; Alexis clicks Install.
   - Homebrew: the official one-line installer from https://brew.sh. It asks for his Mac password in the terminal; tell him the typing stays invisible.
   - GitHub CLI: `brew install gh`.
   - Node.js LTS: `brew install node@22`, then check `node --version`.
3. Do section 0 (GitHub account).
4. Clone the repo into `~/Code`: `mkdir -p ~/Code && cd ~/Code && gh repo clone DishWasherz/music-disco`. Then check `gh repo view DishWasherz/music-disco --json visibility --jq .visibility` prints `PUBLIC`; if it prints `PRIVATE`, stop and tell Alexis that GitHub Pages needs a public repo on the free plan.
5. Move this brief into the repo as `BRIEF.md`: `mv ~/Downloads/decouvertes-agent-brief.md ~/Code/music-disco/BRIEF.md` (ask Alexis where it is if it is not in Downloads). Commit it as the first commit and push.
6. Tell Alexis to use File > Open Folder in VS Code and pick `~/Code/music-disco`, then reopen the Claude Code panel there and continue with section 7.

Every time you need something from Alexis (a key, a click on a website), say exactly where to click and what to copy. Secrets go into GitHub with `gh secret set NAME` (he pastes the value in the terminal prompt), never into the chat or a file.

## 0. Before anything: switch to the personal GitHub account

This machine is also used with a work GitHub account. Do this first and stop if any check fails.

```bash
gh auth status                      # list the accounts gh knows
gh auth switch --user DishWasherz   # if DishWasherz is listed
# if it is not listed:
gh auth login --hostname github.com --git-protocol https --web
gh api user --jq .login             # MUST print: DishWasherz
```

Inside the repo, set the identity locally (never globally):

```bash
git config user.name "DishWasherz"
git config user.email "alexisdetaillac@gmail.com"
```

Expected check: `gh api user --jq .login` prints `DishWasherz` and `git config user.email` prints `alexisdetaillac@gmail.com`. If not, stop and tell Alexis.

---

## 1. Stack

| Piece | Choice | Notes |
|---|---|---|
| Repo | `DishWasherz/music-disco`, public (GitHub Free requires a public repo for Pages) | Never commit secrets |
| Front end | Vite + TypeScript, deployed to GitHub Pages by a GitHub Actions workflow | Mobile first, 390 px wide; desktop later |
| Data and auth | Supabase, Alexis's personal org, project `music-disco`, Free plan, EU region | Magic-link email login |
| Jobs | GitHub Actions cron | Weekly collection + daily listening sync. The daily job also keeps the Free Supabase project from pausing |
| Listening history | Last.fm API (`user.getRecentTracks`) | Alexis already has an account; username to ask him |
| Music metadata (phase 1) | Deezer public API: album search, cover, tracklist, 30-second previews | Verify it still answers without a key before relying on it |
| Spotify (phase 2, once Alexis has Premium) | Web API in Development Mode with his own Client ID, PKCE from the page | Track IDs, playlist sync, full playback in the embed on desktop |

Secrets live only in GitHub Actions secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LASTFM_API_KEY`, `LASTFM_USER`, later `SPOTIFY_CLIENT_ID` and `SPOTIFY_REFRESH_TOKEN`. The page only ever gets the Supabase URL and publishable (anon) key. The `service_role` key never reaches the browser or the repo.

---

## 2. Data model and access (all 8 tables validated by Alexis on 10 Dec 2026)

Every table: `enable row level security` and its policies in the same migration that creates it. Never disable RLS; if a query returns nothing, fix the policy. After Alexis's first login, turn off new sign-ups in Supabase Auth so his account is the only one.

"You" below = Alexis's signed-in account. "Jobs" = GitHub Actions using the service role (bypasses RLS, server side only).

| Table | Holds | Read | Write |
|---|---|---|---|
| `releases` | One row per album: artist, title, year, cover_url, genre, deezer_album_id, spotify_album_id (nullable), qobuz_url, created_at | You | Jobs, and you (manual recos) |
| `tracks` | Tracks to try per album: title, position, deezer_track_id, spotify_track_id (nullable), is_first, cited_in_review | You | Jobs, and you (manual recos) |
| `mentions` | Why an album is there, one row per source: source (`qobuz`, `telerama`, `manual`), kind, grade, url, author, published_on, summary, recommended_by, context, dossier_id | You | Jobs, and you (manual recos) |
| `dossiers` | Qobuz Grands Angles: title, type (`artist` or `genre`), url, author, published_on, summary | You | Jobs only |
| `entries` | Your decision per album in the crate: status (`new`, `later`, `on_deck`, `not_for_me`), impressions (tags), decided_at | You only | You only |
| `picks` | Per track on deck: status (`on_deck`, `kept`, `let_go`), kept_at, spotify_synced_at, revisit_step, next_revisit_at, last_revisited_at, retired | You only | You only |
| `notes` | Journal entries: body, optional release_id, optional track_id, optional at_seconds (moment in the track), created_at | You only | You only |
| `listens` | Plays from Last.fm: artist, track, album, played_at, lastfm_url, matched track_id (nullable) | You only | Jobs only |

Before adding any table not listed here, stop and ask Alexis who reads and writes it.

---

## 3. Weekly collection (GitHub Actions, Fridays 07:40 UTC = 08:40 Paris in winter)

Sources and rules:

- **Qobuz magazine (FR)**, section `https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks`: keep "Album de la semaine", "Qobuzissime", "Chronique", and the monthly roundup "Les meilleurs albums de <mois>". Album links on article pages are `/fr-fr/album/...` cards with artist and title.
- **Qobuz Grands Angles** (`/fr-fr/magazine/section/panoramas`): keep artist deep dives and genre panoramas. Skip country or city panoramas (example: "La Pologne en 10 albums") and label panoramas.
- **Télérama**: `https://www.telerama.fr/liste/albums/4t/` (grade Bravo) and `/3t/` (Très bien), intersected with the genre lists `/liste/albums/{folk,jazz,monde,pop,r-n-b,rock,soul}/`. The grade lists are public even though the grade label is hidden on cards.
- **Genre filter, applied to every source**: keep folk, blues, country, rock and alternative, jazz, soul and R&B, world, pop. Drop classical, chanson, electronic, reggae, rap, metal.
- **Summaries**: write a short paraphrase (2 sentences max) in English, never copy article text. Always store the article URL. Store the names of tracks the review mentions.
- **Matching**: Deezer album search, pick the best artist + title match, store cover, tracklist and preview track IDs. Tracks to try = the first track plus the tracks named in the review, 3 at most. If no match, keep the album with a "not found" flag and a search link.
- **Dedupe**: one `releases` row per album (match on Deezer album ID, then on normalized artist + title). A second source adds a `mentions` row.
- **Scraping check**: test with a plain HTTP request from a GitHub runner first. If Qobuz or Télérama refuses runners, tell Alexis; the fallback is a Claude scheduled task on his Mac that uses the browser.

## 4. Daily listening sync (GitHub Actions, every day 05:15 UTC)

Pull new Last.fm scrobbles since the last `played_at`, insert into `listens`, and match them to `tracks` by normalized artist + title. Alexis listens on Qobuz now (already linked to his Last.fm account) and on Spotify later. On the first run, import the last 90 days so the Stuck badges have something to work with.

---

## 5. Screens and behavior

Visual system: one paper color per section. Crate `#2B4BF2` (cobalt), On deck `#FF5A36` (tomato), Journal `#FFD23F` (yellow), Add a reco sheet `#FF8FB1` (pink). Cards cream `#FFF6E5`, text ink `#14110F`, handwritten notes in `#2B4BF2`. Fonts: Archivo (UI), Caveat (notes, friend names). Sources look like record-shop stickers: Télérama grade as a round red sticker, Qobuz as a blue label, friend recos as a yellow handwritten tag. Bottom nav: Crate, On deck, Journal, Add a reco. Touch targets 44 px minimum.

- **The crate**: grid of this week's records with their stickers, filter chips (New, From friends, Deep dives). No swiping.
- **A record** (scrolls): cover, title, "What the press says" clipping with every source and a link to each article, "Tracks to try" (up to 3), first-impression tags (Intrigued, Love at first listen, For the evening, Not now, plus custom ones later), a few words of note, a choice of which tracks go on deck, then the buttons: Not for me, Put N tracks on deck, or leave it in the crate for later.
- **Playback**: phase 1 plays Deezer 30-second previews in an `<audio>` element. Phase 2 uses the Spotify embed (full tracks on desktop when logged in with Premium, preview on mobile) plus an "Open in Spotify" button for the full track in the app. Always offer "Open in Qobuz" when a Qobuz link exists. **Autoplay rule**: when a track ends, start the next one only if a track was already playing; never start playback on its own otherwise.
- **On deck**: "Play all" plays the queue back to back. Now-playing card with a note stamped at the current second, and buttons Let go, Again, Keep it. Up next list. A "Back from your journal" block shows spaced-repetition revisits (section 6).
- **Journal**: Entries view (by date: cover, provenance, handwritten note, Stuck or Faded badge) and Wall view (covers). A "What stuck this month" panel. A banner counts tracks waiting for the Spotify playlist.
- **Add a reco**: who told you (recent people as chips, podcast, article, someone else, or "I found it myself"), what (a name or a Spotify/Qobuz link), context, where it goes (On deck by default, or the crate).
- **Dig deeper** (reverse reco): a button on A record, on each Journal entry and on the now-playing card. It opens Claude with a prewritten research prompt about that track, artist and album (section 6). Under the button, a "Paste what you learned" box saves the answer as a note on that album, so it can be read next time the record plays.

## 6. Rules

- **Stuck or Faded**: a kept track is Stuck if `listens` shows it on 3 or more different days within 30 days after `kept_at`; otherwise Faded.
- **Spaced repetition**: a kept track comes back on deck after 3, 10, 30, 90, then 180 days. "Still love it" moves it to the next step; "Done with it" retires it. A natural play found in `listens` during the interval counts as a revisit and moves it forward without asking. Faded tracks come back one step sooner. Show at most 3 revisits per day.
- **Dig deeper link**: build `https://claude.ai/new?q=<encoded prompt>` on the web and phone, and `claude://claude.ai/new?q=<encoded prompt>` when Alexis is on his Mac with Claude Desktop (a setting in the app picks which). The link only prefills; Alexis reviews and sends. Test both on his devices; if the web link stops prefilling, fall back to copying the prompt to the clipboard and opening `https://claude.ai/new`. Prompt template, with `{track}`, `{artist}` and `{album}` filled in (drop the album part when unknown):

  > I just discovered "{track}" by {artist}, from the album "{album}". I want to go deeper than the algorithm. Search the web and find 2 to 4 good sources about this artist and record: long-form reviews, interviews, label or liner notes, "where to start" guides (for example Qobuz Magazine, Télérama, Pitchfork, The Quietus, Bandcamp Daily, The Wire). Then give me: 1. The story of this record in a few lines: when, how, with whom, why it matters. 2. Three more tracks from this album and what to listen for in each. 3. A path through the discography: 3 albums in the order I should hear them, one line each on why. 4. Two or three artists around them (influences, collaborators, scene) with the album to start with, and no "fans also like". 5. Links to every source you used. Answer in English, short enough to read while the track plays.

- **Spotify playlist sync (phase 2)**: when a track becomes `kept`, the page adds it to Alexis's "Entry points" playlist through the Web API (PKCE, `POST /playlists/{id}/items`) and sets `spotify_synced_at`. Before Spotify is connected, kept tracks queue up and are sent all at once on first connection.

---

## 7. Order of work and checks

1. Step 0, then create the Vite app and the Pages deploy workflow. Check: the site loads at `https://dishwasherz.github.io/music-disco/`.
2. Supabase migration (tables and policies from section 2). Check: signed out, every table returns nothing; signed in as Alexis, the tables are readable as listed; an insert into `listens` from the browser is refused.
3. Magic-link login, then sign-ups off. Check: a second email cannot create an account.
4. Weekly collector, run once by hand. Check: this week's Qobuz and Télérama albums appear with covers and tracks, with no album outside the genre filter.
5. The five screens with phase 1 playback. Check on a phone: the autoplay rule, notes saved, decisions saved after reload.
6. Daily Last.fm sync and the Stuck or Faded badges.
7. Spaced repetition.
8. Phase 2 (Spotify), only when Alexis says he has Premium and has created his Spotify developer app.

What to ask Alexis when you get there: the Supabase project URL and publishable key (never the service role key in chat; he pastes it into GitHub secrets himself), his Last.fm username and an API key from https://www.last.fm/api/account/create, and later his Spotify Client ID.
