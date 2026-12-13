import { createClient, type Session as AccountSession } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { initial, normalizeState, type MusicState } from './model'
import { forgetTrackCache } from './track-cache'

const url = import.meta.env.VITE_SUPABASE_URL
const publicKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const cloud = url && publicKey ? createClient(url, publicKey) : null

export class ServiceError extends Error {
  constructor(public code: string) { super(code) }
}

export async function cloudRequest<T>(name: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const account = await cloud?.auth.getSession()
  const token = account?.data.session?.access_token
  if (!token) throw new ServiceError(cloud ? 'login' : 'cloudConfig')
  const response = await fetch(new URL('/functions/v1/' + name, url), {
    method: 'POST', signal, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', apikey: publicKey!, Authorization: 'Bearer ' + token },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new ServiceError(data.error ?? 'upstream')
  return data as T
}

type Local = { state: MusicState; version: number; pending?: boolean }
type Status = 'local' | 'loading' | 'saving' | 'synced' | 'offline' | 'conflict'
const localKey = (id: string) => 'mixstream.v1.' + id
function read(id: string): Local {
  try {
    const value = JSON.parse(localStorage.getItem(localKey(id)) ?? 'null')
    if (value) return { state: normalizeState(value.state), version: Number(value.version) || 0, pending: value.pending }
  } catch { /* Local storage can be disabled. */ }
  return { state: initial(), version: 0 }
}

export function forget(id: string) {
  try { localStorage.removeItem(localKey(id)) } catch { /* Storage is optional. */ }
  forgetTrackCache(id)
}

export function useAccount() {
  const [account, setAccount] = useState<AccountSession | null>(null)
  const [ready, setReady] = useState(!cloud)
  useEffect(() => {
    const handler = cloud?.auth.onAuthStateChange((_event, session) => {
      setAccount(session)
      setReady(true)
    })
    return () => handler?.data.subscription.unsubscribe()
  }, [])
  return { account, ready }
}

export function useMusic(accountId?: string) {
  const id = accountId ?? 'guest'
  const [state, setState] = useState(() => read(id).state)
  const [status, setStatus] = useState<Status>(accountId ? 'loading' : 'local')
  const stateRef = useRef(state)
  const version = useRef(0)
  const ready = useRef(!accountId)
  const revision = useRef(0)
  const acknowledged = useRef(0)
  const running = useRef(false)
  const active = useRef(true)
  const blocked = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  function local() {
    try {
      localStorage.setItem(localKey(id), JSON.stringify({
        state: stateRef.current, version: version.current, pending: revision.current > acknowledged.current,
      }))
    } catch { /* Account sync still works when local storage is unavailable or full. */ }
  }

  async function load() {
    if (!accountId || !cloud) return
    const { data, error } = await cloud.from('music_state').select('version,state').eq('user_id', accountId).maybeSingle()
    if (!active.current) return
    if (error) { setStatus('offline'); return }
    const cached = read(id)
    const actualVersion = data?.version ?? 0
    const canApplyPending = cached.pending && actualVersion === cached.version
    blocked.current = false
    version.current = actualVersion
    ready.current = true
    revision.current = canApplyPending ? 1 : 0
    acknowledged.current = 0
    stateRef.current = canApplyPending ? cached.state : data ? normalizeState(data.state) : cached.state
    setState(stateRef.current)
    local()
    if (canApplyPending) void flush()
    else setStatus(cached.pending && cached.version !== actualVersion ? 'conflict' : 'synced')
  }

  async function flush() {
    if (!cloud || !accountId || !ready.current || blocked.current || running.current ||
      revision.current === acknowledged.current) return
    running.current = true
    setStatus('saving')
    const sent = revision.current
    const { data, error } = await cloud.rpc('save_music_state', {
      expected_version: version.current, snapshot: stateRef.current,
    }).then(result => result, () => ({ data: null, error: true }))
    running.current = false
    if (!active.current) return
    if (error) { setStatus('offline'); return }
    if (data === null) {
      blocked.current = true
      await load()
      return
    }
    version.current = data as number
    acknowledged.current = sent
    local()
    setStatus('synced')
    if (revision.current !== sent) void flush()
  }

  function update(change: (current: MusicState) => MusicState, immediate = true) {
    const current = stateRef.current
    const next = change(current)
    if (next === current) return current
    stateRef.current = next
    setState(next)
    revision.current++
    if (ready.current) local()
    if (accountId && ready.current) {
      if (timer.current) clearTimeout(timer.current)
      if (immediate) void flush()
      else timer.current = setTimeout(() => void flush(), 400)
    }
    return next
  }

  const handlers = useRef({ local, load, flush })
  handlers.current = { local, load, flush }
  useEffect(() => {
    active.current = true
    if (accountId) {
      const cached = read(id)
      version.current = cached.version
      ready.current = true
      revision.current = cached.pending ? 1 : 0
      if (cached.version > 0) setStatus('offline')
      void handlers.current.load()
    }
    const reconnect = () => {
      if (!accountId) return
      if (!ready.current || blocked.current || revision.current === acknowledged.current) void handlers.current.load()
      else void handlers.current.flush()
    }
    const persist = () => {
      if (document.visibilityState === 'hidden' && ready.current) {
        handlers.current.local()
        void handlers.current.flush()
      }
    }
    window.addEventListener('online', reconnect)
    document.addEventListener('visibilitychange', persist)
    return () => {
      active.current = false
      if (timer.current) clearTimeout(timer.current)
      window.removeEventListener('online', reconnect)
      document.removeEventListener('visibilitychange', persist)
    }
  }, [accountId, id])

  return { state, stateRef, status, update, reload: load }
}
