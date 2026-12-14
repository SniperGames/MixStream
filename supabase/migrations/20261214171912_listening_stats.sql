create table public.listening_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  reminders boolean not null default true,
  generation uuid not null default gen_random_uuid(),
  time_zone text not null,
  recording_since timestamptz
);

create table public.listening_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  generation uuid not null,
  play_id uuid not null,
  session_id uuid not null,
  device text not null check (device in ('web', 'windows', 'android')),
  source text not null check (source = 'soundcloud'),
  kind text not null check (kind in ('progress', 'end', 'skip')),
  track_id text not null check (length(track_id) between 1 and 2048),
  track_url text not null check (length(track_url) between 1 and 2048),
  playlist_id text check (length(playlist_id) <= 128),
  shuffled boolean not null default false,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  media_start_ms integer not null check (media_start_ms >= 0),
  media_end_ms integer not null check (media_end_ms >= media_start_ms),
  duration_ms integer not null check (duration_ms >= 0),
  heard_ms integer not null check (heard_ms between 0 and 90000),
  received_at timestamptz not null default now(),
  primary key (user_id, event_id),
  check (ended_at >= started_at and ended_at - started_at <= interval '90 seconds'),
  check (heard_ms <= media_end_ms - media_start_ms
    and heard_ms <= extract(epoch from (ended_at - started_at)) * 1000),
  check ((kind = 'progress' and heard_ms > 0) or (kind <> 'progress' and heard_ms = 0)),
  check (track_url ~ '^https://(soundcloud[.]com/[^/?# ]+/[^/?# ]+|api[.]soundcloud[.]com/tracks/[0-9]+)$')
);
create index listening_events_period on public.listening_events (user_id, started_at desc, event_id desc);
create index listening_events_play on public.listening_events (user_id, play_id);

alter table public.listening_preferences enable row level security;
alter table public.listening_events enable row level security;
revoke all on public.listening_preferences, public.listening_events from public, anon, authenticated;
grant select on public.listening_preferences, public.listening_events to authenticated;
create policy own_listening_preferences on public.listening_preferences for select to authenticated using ((select auth.uid()) = user_id);
create policy own_listening_events on public.listening_events for select to authenticated using ((select auth.uid()) = user_id);

create function public.save_listening_preferences(collect boolean, zone text, notify boolean)
returns public.listening_preferences
language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  prefs public.listening_preferences;
begin
  if owner_id is null or collect is null or notify is null then raise insufficient_privilege; end if;
  if zone is null or length(zone) > 64 or not exists (select from pg_catalog.pg_timezone_names where name = zone)
    then raise exception 'Invalid time zone'; end if;
  insert into public.listening_preferences as current_settings (user_id, enabled, time_zone, reminders, recording_since)
  values (owner_id, collect, zone, notify, case when collect then now() end)
  on conflict (user_id) do update set
    enabled = excluded.enabled, time_zone = excluded.time_zone, reminders = excluded.reminders,
    generation = case when current_settings.enabled <> excluded.enabled then gen_random_uuid() else current_settings.generation end,
    recording_since = coalesce(current_settings.recording_since, excluded.recording_since)
  returning * into prefs;
  return prefs;
end $$;

create function public.record_listening_events(batch jsonb, expected_generation uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  prefs public.listening_preferences;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if jsonb_typeof(batch) is distinct from 'array' or jsonb_array_length(batch) > 100 then raise exception 'Invalid batch'; end if;
  select * into prefs from public.listening_preferences where user_id = owner_id for update;
  if not found or not prefs.enabled or prefs.generation is distinct from expected_generation then return false; end if;
  insert into public.listening_events (
    user_id, event_id, generation, play_id, session_id, device, source, kind, track_id, track_url, playlist_id,
    shuffled, started_at, ended_at, media_start_ms, media_end_ms, duration_ms, heard_ms
  )
  select owner_id, e.event_id, prefs.generation, e.play_id, e.session_id, e.device, e.source,
    e.kind, e.track_id, e.track_url, e.playlist_id, e.shuffled, e.started_at, e.ended_at, e.media_start_ms,
    e.media_end_ms, e.duration_ms, e.heard_ms
  from jsonb_to_recordset(batch) as e(
    event_id uuid, play_id uuid, session_id uuid, device text, source text, kind text, track_id text, track_url text,
    playlist_id text, shuffled boolean, started_at timestamptz, ended_at timestamptz, media_start_ms integer,
    media_end_ms integer, duration_ms integer, heard_ms integer)
  where e.ended_at <= now() + interval '10 minutes' and e.started_at >= prefs.recording_since - interval '10 minutes'
  on conflict (user_id, event_id) do nothing;
  return true;
end $$;

create function public.delete_listening_events(period_start timestamptz default null, period_end timestamptz default null, selected_play uuid default null)
returns public.listening_preferences
language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  prefs public.listening_preferences;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if ((period_start is null) <> (period_end is null)) or (period_start >= period_end)
    or (selected_play is not null and period_start is not null) then raise exception 'Invalid deletion scope'; end if;
  update public.listening_preferences
  set generation = gen_random_uuid(),
      recording_since = case when selected_play is null and period_start is null
        then case when enabled then now() end else recording_since end
  where user_id = owner_id
  returning * into prefs;
  delete from public.listening_events
  where user_id = owner_id and (selected_play is null or play_id = selected_play)
    and (period_start is null or (started_at < period_end and ended_at >= period_start));
  return prefs;
end $$;

revoke all on function public.save_listening_preferences(boolean, text, boolean),
  public.record_listening_events(jsonb, uuid),
  public.delete_listening_events(timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.save_listening_preferences(boolean, text, boolean),
  public.record_listening_events(jsonb, uuid),
  public.delete_listening_events(timestamptz, timestamptz, uuid) to authenticated;
