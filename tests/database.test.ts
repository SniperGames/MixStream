import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const alice = '11111111-1111-4111-8111-111111111111'
const bob = '22222222-2222-4222-8222-222222222222'

async function setup(db: PGlite) {
  await db.exec(`
      create role authenticated;
      create role anon;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
    `)
  await db.exec(readFileSync('supabase/migrations/20261212000000_mixstream.sql', 'utf8'))
  await db.query('insert into auth.users (id) values ($1), ($2)', [alice, bob])
}

it('isolates accounts, enforces compare-and-swap, and cascades account deletion in PostgreSQL', async () => {
  const db = new PGlite()
  try {
    await setup(db)
    const login = async (id: string) => {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
      await db.exec('set role authenticated')
    }
    const save = async (version: number, tag: string) => (await db.query<{ version: number | null }>(
      'select public.save_music_state($1, $2::jsonb) as version', [version, JSON.stringify({ tag })],
    )).rows[0].version
    await login(alice)
    expect(await save(0, 'alpha')).toBe(1)
    expect(await save(1, 'newer')).toBe(2)
    expect(await save(1, 'older')).toBeNull()
    expect(await save(0, 'duplicate first write')).toBeNull()
    await login(bob)
    expect((await db.query('select * from public.music_state')).rows).toEqual([])
    expect((await db.query('select id from public.profiles')).rows).toEqual([{ id: bob }])
    expect(await save(0, 'beta')).toBe(1)
    expect((await db.query('select state from public.music_state')).rows).toEqual([{ state: { tag: 'beta' } }])
    await expect(db.query('delete from public.music_state')).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
    await db.query('delete from auth.users where id = $1', [alice])
    expect((await db.query('select user_id from public.music_state')).rows).toEqual([{ user_id: bob }])
  } finally { await db.close() }
}, 15000)

it('publishes only selected playlist fields and revokes viewing when the owner makes it private', async () => {
  const db = new PGlite()
  try {
    await setup(db)
    await db.exec(readFileSync('supabase/migrations/20261213120944_public_playlists.sql', 'utf8'))
    const login = async (id: string) => {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
      await db.exec('set role authenticated')
    }
    const playlist = {
      id: 'list-1', name: 'Mix', description: 'Public description', cover: 'https://example.com/cover.jpg',
      imports: [{ url: 'https://soundcloud.com/artist/sets/private' }],
      tracks: [
        { id: 'private-entry-id', song: { source: 'youtube', id: '0123456789a', url: 'https://youtu.be/0123456789a?list=PLabc' } },
        { id: 'private-track', song: { source: 'soundcloud', id: 'soundcloud:tracks:31',
          url: 'https://soundcloud.com/artist/track?secret_token=private' } },
        { id: 'valid-track', song: { source: 'soundcloud', id: 'soundcloud:tracks:32',
          url: 'https://soundcloud.com/artist/track', origin: 'https://soundcloud.com/artist/sets/mix' } },
      ],
    }
    const save = async (version: number, lists: object[]) => (await db.query<{ version: number | null }>(
      'select public.save_music_state($1, $2::jsonb) as version', [version, JSON.stringify({
        playlists: lists, session: { history: ['private'] }, settings: { volume: 39 },
      })],
    )).rows[0].version
    const catalog = () => db.query<Record<string, unknown>>(
      'select id, name, description, cover, tracks, track_count from public.public_playlists',
    )

    await login(alice)
    expect(await save(0, [playlist])).toBe(1)
    await db.exec('set role anon')
    expect((await catalog()).rows).toEqual([])
    await login(alice)
    expect(await save(1, [{ ...playlist, isPublic: true }, { ...playlist, id: 'private-list', name: 'Private' }])).toBe(2)
    await db.exec('set role anon')
    const [listed] = (await catalog()).rows
    expect(listed).toMatchObject({
      name: 'Mix', description: 'Public description', cover: playlist.cover, track_count: 2,
      tracks: [
        { id: '1', song: { source: 'youtube', id: '0123456789a', url: 'https://www.youtube.com/watch?v=0123456789a' } },
        { id: '3', song: { source: 'soundcloud', id: 'soundcloud:tracks:32', url: 'https://soundcloud.com/artist/track' } },
      ],
    })
    expect((await catalog()).rows).toHaveLength(1)
    await expect(db.query('select owner_id, playlist_id from public.public_playlists')).rejects.toThrow(/permission denied/)
    await expect(db.query('select state from public.music_state')).rejects.toThrow(/permission denied/)
    await login(bob)
    await expect(db.query('delete from public.public_playlists')).rejects.toThrow(/permission denied/)
    expect(await save(0, [{ ...playlist, name: 'Bob’s list' }])).toBe(1)
    expect((await catalog()).rows).toEqual([listed])
    await login(alice)
    expect(await save(2, [{ ...playlist, isPublic: true, name: 'Updated' }])).toBe(3)
    expect((await catalog()).rows).toEqual([{ ...listed, name: 'Updated' }])
    expect(await save(3, [{ ...playlist, isPublic: false }])).toBe(4)
    expect(await save(3, [{ ...playlist, isPublic: true }])).toBeNull()
    await db.exec('set role anon')
    expect((await catalog()).rows).toEqual([])
    await login(alice)
    expect(await save(4, [{ ...playlist, isPublic: true }])).toBe(5)
    expect(await save(5, [])).toBe(6)
    expect((await catalog()).rows).toEqual([])
    expect(await save(6, [{ ...playlist, isPublic: true }])).toBe(7)
    await db.exec('reset role')
    await db.query('delete from auth.users where id = $1', [alice])
    expect((await catalog()).rows).toEqual([])
  } finally { await db.close() }
}, 15000)

it('requires explicit consent, keeps listening events private, and invalidates retries after erasure', async () => {
  const db = new PGlite()
  try {
    await setup(db)
    await db.exec(readFileSync('supabase/migrations/20261214171912_listening_stats.sql', 'utf8'))
    const login = async (id: string) => {
      await db.exec('reset role')
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
      await db.exec('set role authenticated')
    }
    const now = Date.now()
    const event = {
      event_id: 'a4688f04-c357-4071-a9cd-6fa4556ba966',
      play_id: 'ad1dc57e-28eb-45ea-a6bd-f84922a726bc',
      session_id: '97c74183-e01d-44ac-92be-94df017486c8',
      device: 'android', source: 'soundcloud', kind: 'progress', track_id: '31', track_url: 'https://soundcloud.com/artist/test',
      started_at: new Date(now - 20000).toISOString(), ended_at: new Date(now).toISOString(),
      media_start_ms: 0, media_end_ms: 20000, duration_ms: 90000, heard_ms: 20000, shuffled: false,
    }
    const write = async (generation: string, batch: object[] = [event]) => (await db.query<{ saved: boolean }>(
      'select public.record_listening_events($1::jsonb, $2::uuid) as saved', [JSON.stringify(batch), generation],
    )).rows[0].saved
    const list = async () => (await db.query('select event_id, heard_ms from public.listening_events')).rows
    await login(alice)
    expect(await write(alice)).toBe(false)
    const result = await db.query<{ generation: string }>(
      "select generation from public.save_listening_preferences(true, 'Europe/Warsaw', true)")
    const generation = result.rows[0].generation
    expect(await write(generation)).toBe(true)
    expect(await write(generation)).toBe(true)
    expect(await list()).toEqual([{ event_id: event.event_id, heard_ms: 20000 }])
    await expect(write(generation, [{ ...event, event_id: bob, source: 'youtube' }])).rejects.toThrow(/check constraint/)
    await expect(write(generation, [{ ...event, event_id: bob, heard_ms: 30000 }])).rejects.toThrow(/check constraint/)
    await login(bob)
    expect(await list()).toEqual([])
    expect(await write(generation)).toBe(false)
    await db.exec('reset role; set role anon')
    await expect(list()).rejects.toThrow(/permission denied/)
    await login(alice)
    await db.query('select public.delete_listening_events(selected_play => $1)', [event.play_id])
    expect(await list()).toEqual([])
    expect(await write(generation)).toBe(false)
  } finally { await db.close() }
}, 15000)
