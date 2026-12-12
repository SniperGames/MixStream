create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "Read own profile" on public.profiles for select to authenticated using ((select auth.uid()) = id);
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

create function public.mixstream_new_profile() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.mixstream_new_profile() from public, anon, authenticated;
create trigger mixstream_signup after insert on auth.users
  for each row execute procedure public.mixstream_new_profile();

insert into public.profiles (id) select id from auth.users on conflict do nothing;

create table public.music_state (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  version integer not null check (version >= 1),
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) < 16000000),
  updated_at timestamptz not null default now()
);
alter table public.music_state enable row level security;
create policy "Read own music state" on public.music_state for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.music_state from anon, authenticated;
grant select on public.music_state to authenticated;

create function public.save_music_state(expected_version integer, snapshot jsonb) returns integer
  language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  saved integer;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if expected_version = 0 then
    insert into public.music_state as existing (user_id, version, state)
    values (owner_id, 1, snapshot)
    on conflict do nothing
    returning existing.version into saved;
  else
    update public.music_state
    set version = version + 1, state = snapshot, updated_at = now()
    where user_id = owner_id and version = expected_version
    returning version into saved;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_music_state(integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_music_state(integer, jsonb) to authenticated;

create table public.music_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  day date not null,
  used integer not null
);
alter table public.music_limits enable row level security;
revoke all on public.music_limits from anon, authenticated;
create function public.take_music_quota(owner_id uuid, cost integer) returns boolean
  language plpgsql security definer set search_path = ''
as $$
declare
  today date := (now() at time zone 'UTC')::date;
  accepted integer;
begin
  if cost < 1 or cost > 100 then return false; end if;
  insert into public.music_limits as quota (user_id, day, used)
    values (owner_id, today, cost)
    on conflict (user_id) do update
      set day = today, used = case when quota.day = today then quota.used + cost else cost end
    where quota.day <> today or quota.used + cost <= 1500
    returning used into accepted;
  return accepted is not null;
end;
$$;
revoke all on function public.take_music_quota(uuid, integer) from public, anon, authenticated;
grant execute on function public.take_music_quota(uuid, integer) to service_role;
