-- Migration: create all 8 tables with RLS
-- music-disco schema, validated by Alexis on 10 Dec 2026

-- 1. releases
create table releases (
  id uuid primary key default gen_random_uuid(),
  artist text not null,
  title text not null,
  year smallint,
  cover_url text,
  genre text,
  deezer_album_id bigint,
  spotify_album_id text,
  qobuz_url text,
  created_at timestamptz not null default now()
);
alter table releases enable row level security;
create policy "Authenticated users can read releases"
  on releases for select to authenticated using (true);
create policy "Authenticated users can insert releases"
  on releases for insert to authenticated with check (true);
create policy "Authenticated users can update releases"
  on releases for update to authenticated using (true) with check (true);


-- 2. tracks
create table tracks (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references releases (id) on delete cascade,
  title text not null,
  position smallint,
  deezer_track_id bigint,
  spotify_track_id text,
  is_first boolean not null default false,
  cited_in_review boolean not null default false
);
alter table tracks enable row level security;
create policy "Authenticated users can read tracks"
  on tracks for select to authenticated using (true);
create policy "Authenticated users can insert tracks"
  on tracks for insert to authenticated with check (true);
create policy "Authenticated users can update tracks"
  on tracks for update to authenticated using (true) with check (true);


-- 3. dossiers (created before mentions because mentions references it)
create table dossiers (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  type text not null check (type in ('artist', 'genre')),
  url text,
  author text,
  published_on date,
  summary text
);
alter table dossiers enable row level security;
create policy "Authenticated users can read dossiers"
  on dossiers for select to authenticated using (true);


-- 4. mentions
create table mentions (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references releases (id) on delete cascade,
  dossier_id uuid references dossiers (id) on delete set null,
  source text not null check (source in ('qobuz', 'telerama', 'manual')),
  kind text,
  grade text,
  url text,
  author text,
  published_on date,
  summary text,
  recommended_by text,
  context text
);
alter table mentions enable row level security;
create policy "Authenticated users can read mentions"
  on mentions for select to authenticated using (true);
create policy "Authenticated users can insert mentions"
  on mentions for insert to authenticated with check (true);
create policy "Authenticated users can update mentions"
  on mentions for update to authenticated using (true) with check (true);


-- 5. entries
create table entries (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references releases (id) on delete cascade,
  status text not null default 'new'
    check (status in ('new', 'later', 'on_deck', 'not_for_me')),
  impressions text[],
  decided_at timestamptz
);
alter table entries enable row level security;
create policy "Authenticated users can read entries"
  on entries for select to authenticated using (true);
create policy "Authenticated users can insert entries"
  on entries for insert to authenticated with check (true);
create policy "Authenticated users can update entries"
  on entries for update to authenticated using (true) with check (true);
create policy "Authenticated users can delete entries"
  on entries for delete to authenticated using (true);


-- 6. picks
create table picks (
  id uuid primary key default gen_random_uuid(),
  track_id uuid not null references tracks (id) on delete cascade,
  status text not null default 'on_deck'
    check (status in ('on_deck', 'kept', 'let_go')),
  kept_at timestamptz,
  spotify_synced_at timestamptz,
  revisit_step smallint not null default 0,
  next_revisit_at timestamptz,
  last_revisited_at timestamptz,
  retired boolean not null default false
);
alter table picks enable row level security;
create policy "Authenticated users can read picks"
  on picks for select to authenticated using (true);
create policy "Authenticated users can insert picks"
  on picks for insert to authenticated with check (true);
create policy "Authenticated users can update picks"
  on picks for update to authenticated using (true) with check (true);
create policy "Authenticated users can delete picks"
  on picks for delete to authenticated using (true);


-- 7. notes
create table notes (
  id uuid primary key default gen_random_uuid(),
  body text not null,
  release_id uuid references releases (id) on delete set null,
  track_id uuid references tracks (id) on delete set null,
  at_seconds integer,
  created_at timestamptz not null default now()
);
alter table notes enable row level security;
create policy "Authenticated users can read notes"
  on notes for select to authenticated using (true);
create policy "Authenticated users can insert notes"
  on notes for insert to authenticated with check (true);
create policy "Authenticated users can update notes"
  on notes for update to authenticated using (true) with check (true);
create policy "Authenticated users can delete notes"
  on notes for delete to authenticated using (true);


-- 8. listens
create table listens (
  id uuid primary key default gen_random_uuid(),
  artist text not null,
  track text not null,
  album text,
  played_at timestamptz not null,
  lastfm_url text,
  track_id uuid references tracks (id) on delete set null
);
alter table listens enable row level security;
create policy "Authenticated users can read listens"
  on listens for select to authenticated using (true);
