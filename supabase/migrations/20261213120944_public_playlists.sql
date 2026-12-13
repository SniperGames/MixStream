create table public.public_playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  playlist_id text not null,
  name text not null,
  description text not null,
  cover text not null,
  tracks jsonb not null,
  track_count integer generated always as (jsonb_array_length(tracks)) stored,
  published_at timestamptz not null default now(),
  unique (owner_id, playlist_id)
);
create index public_playlists_catalog_order on public.public_playlists (published_at desc, id desc);

alter table public.public_playlists enable row level security;
revoke all on public.public_playlists from public, anon, authenticated;
grant select (id, name, description, cover, tracks, track_count, published_at)
  on public.public_playlists to anon, authenticated, service_role;
create policy "Read published playlists" on public.public_playlists
  for select to anon, authenticated using (true);

create schema mixstream_private;
revoke all on schema mixstream_private from public, anon, authenticated;

create function mixstream_private.sync_public_playlists() returns trigger
  language plpgsql set search_path = ''
as $$
declare
  lists jsonb;
begin
  if tg_op = 'UPDATE' then
    if new.state->'playlists' is not distinct from old.state->'playlists' then
      return new;
    end if;
  end if;
  lists := case when jsonb_typeof(new.state->'playlists') = 'array'
    then new.state->'playlists' else '[]'::jsonb end;

  delete from public.public_playlists as published
  where published.owner_id = new.user_id and not exists (
    select 1
    from jsonb_array_elements(lists) as candidate(list)
    where list->>'id' = published.playlist_id
      and list->'isPublic' = 'true'::jsonb
      and btrim(coalesce(list->>'name', '')) <> ''
  );

  insert into public.public_playlists as published (owner_id, playlist_id, name, description, cover, tracks)
  select new.user_id, list->>'id', left(btrim(list->>'name'), 120),
    left(coalesce(list->>'description', ''), 1200),
    case
      when length(list->>'cover') <= 2048 and list->>'cover' ~ '^https://' then list->>'cover'
      when length(list->>'cover') <= 150000 and list->>'cover' ~ '^data:image/(webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'
        then list->>'cover'
      else ''
    end,
    coalesce(public_tracks.tracks, '[]'::jsonb)
  from (
    select distinct on (list->>'id') list
    from jsonb_array_elements(lists) with ordinality as candidate(list, ordinal)
    where list->'isPublic' = 'true'::jsonb
      and length(list->>'id') between 1 and 100
      and btrim(coalesce(list->>'name', '')) <> ''
    order by list->>'id', ordinal desc
  ) as selected
  cross join lateral (
    select jsonb_agg(jsonb_build_object(
      'id', ordinal::text,
      'song', jsonb_build_object('source', song->>'source', 'id', song->>'id', 'url',
        case when song->>'source' = 'youtube'
          then 'https://www.youtube.com/watch?v=' || (song->>'id')
          else rtrim(song->>'url', '/')
        end)
    ) order by ordinal) as tracks
    from jsonb_array_elements(case when jsonb_typeof(list->'tracks') = 'array'
      then list->'tracks' else '[]'::jsonb end) with ordinality as entry(track, ordinal)
    cross join lateral (select track->'song' as song) as source
    where ordinal <= 10000 and (
      (song->>'source' = 'youtube' and song->>'id' ~ '^[A-Za-z0-9_-]{11}$')
      or (song->>'source' = 'soundcloud' and song->>'id' ~ '^soundcloud:tracks:[0-9]{1,24}$'
        and song->>'url' ~ '^https://soundcloud\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/?$')
    )
  ) as public_tracks
  on conflict (owner_id, playlist_id) do update
  set name = excluded.name, description = excluded.description, cover = excluded.cover, tracks = excluded.tracks
  where (published.name, published.description, published.cover, published.tracks)
    is distinct from (excluded.name, excluded.description, excluded.cover, excluded.tracks);

  return new;
end;
$$;
revoke all on function mixstream_private.sync_public_playlists() from public, anon, authenticated;

create trigger sync_public_playlists
after insert or update of state on public.music_state
for each row execute function mixstream_private.sync_public_playlists();
