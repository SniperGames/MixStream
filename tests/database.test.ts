import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const alice = '11111111-1111-4111-8111-111111111111'
const bob = '22222222-2222-4222-8222-222222222222'

it('isolates accounts, enforces compare-and-swap, and cascades account deletion in PostgreSQL', async () => {
  const db = new PGlite()
  try {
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
