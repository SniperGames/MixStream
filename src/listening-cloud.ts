import { useEffect, useRef, useState } from 'react'
import { cloud } from './cloud'
import { createListeningRecorder, type Device, type ListeningEvent, type ListeningPreferences } from './listening'
import type { Session } from './model'

const syncEvery = 60000
const pageSize = 750
const settingsKey = (owner: string) => 'mixstream.listening.settings.' + owner
const outboxPrefix = (owner: string) => 'mixstream.listening.outbox.' + owner + '.'
type Pending = { generation: string; event: ListeningEvent }
type Scope = { start?: string; end?: string; play?: string }

function cachedPreferences(owner?: string): ListeningPreferences | undefined {
  try {
    if (owner) return JSON.parse(localStorage.getItem(settingsKey(owner)) ?? 'null') ?? undefined
  } catch { /* The browser may disable local storage. */ }
}

export function useListening(owner: string | undefined, device: Device) {
  const [preferences, setPreferences] = useState(() => cachedPreferences(owner))
  const [privateMode, setPrivateMode] = useState(false)
  const [version, setVersion] = useState(0)
  const state = useRef({ preferences, privateMode, disposed: false })
  const pendingWrite = useRef(new Map<string, Pending>())
  const working = useRef<Promise<void> | null>(null)
  const mutation = useRef(0)
  const [recorder] = useState(() => createListeningRecorder(device, event => {
    const { preferences: prefs, privateMode: paused, disposed } = state.current
    if (!owner || disposed || paused || !prefs?.enabled) return
    const key = outboxPrefix(owner) + event.event_id
    const payload = { generation: prefs.generation, event }
    try { localStorage.setItem(key, JSON.stringify(payload)) } catch {
      pendingWrite.current.set(key, payload)
    }
  }))

  function accept(prefs?: ListeningPreferences) {
    if (state.current.disposed) return
    if (state.current.preferences?.generation !== prefs?.generation) recorder.reset()
    state.current.preferences = prefs
    setPreferences(prefs)
    if (!owner) return
    try {
      const key = settingsKey(owner)
      const json = prefs ? JSON.stringify(prefs) : null
      if (localStorage.getItem(key) !== json) {
        if (json) localStorage.setItem(key, json)
        else localStorage.removeItem(key)
      }
    } catch { /* The current tab continues to work without cache. */ }
  }

  function outbox() {
    const saved = new Map(pendingWrite.current)
    if (!owner) return saved
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index)
        if (!key?.startsWith(outboxPrefix(owner))) continue
        const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Pending | null
        if (value) saved.set(key, value)
      }
    } catch { /* Persistent storage can be disabled or cleared by the OS. */ }
    return saved
  }
  function remove(key: string) {
    pendingWrite.current.delete(key)
    try { localStorage.removeItem(key) } catch { /* Server event IDs also guard retries. */ }
  }

  async function synchronize(flush = true) {
    if (!owner || !cloud || state.current.disposed) return
    if (flush) recorder.checkpoint()
    if (working.current) return working.current
    const client = cloud
    const revision = mutation.current
    const task = async () => {
      const loaded = await client.from('listening_preferences').select('enabled, reminders, generation, time_zone, recording_since')
        .eq('user_id', owner).maybeSingle()
      if (loaded.error || revision !== mutation.current || state.current.disposed) return
      const prefs = loaded.data as ListeningPreferences | null
      accept(prefs ?? undefined)
      const valid: [string, Pending][] = []
      for (const [key, payload] of outbox()) {
        if (prefs?.enabled && prefs.generation === payload.generation) valid.push([key, payload])
        else remove(key)
      }
      for (let offset = 0; offset < valid.length; offset += 80) {
        if (revision !== mutation.current || state.current.disposed) return
        const batch = valid.slice(offset, offset + 80)
        const result = await client.rpc('record_listening_events', {
          batch: batch.map(([, value]) => value.event), expected_generation: prefs?.generation,
        })
        if (result.error) return
        batch.forEach(([key]) => remove(key))
        if (!result.data) return
        if (!state.current.disposed) setVersion(old => old + 1)
      }
    }
    working.current = task().catch(() => undefined).finally(() => { working.current = null })
    return working.current
  }

  useEffect(() => {
    if (!owner || !cloud) return
    state.current.disposed = false
    const online = () => { void synchronize() }
    const visibility = () => {
      if (document.hidden) recorder.checkpoint()
      else online()
    }
    const pagehide = () => recorder.checkpoint()
    const changed = (event: StorageEvent) => {
      if (event.key === settingsKey(owner)) {
        const updated = cachedPreferences(owner)
        if (!updated?.enabled || updated.generation !== state.current.preferences?.generation) accept(updated)
        online()
      }
    }
    online()
    const timer = setInterval(online, syncEvery)
    window.addEventListener('online', online)
    window.addEventListener('pagehide', pagehide)
    window.addEventListener('storage', changed)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      recorder.checkpoint()
      recorder.reset()
      state.current.disposed = true
      clearInterval(timer)
      window.removeEventListener('online', online)
      window.removeEventListener('pagehide', pagehide)
      window.removeEventListener('storage', changed)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [owner, recorder])

  async function save(collect: boolean, zone: string, reminders: boolean) {
    if (!owner || !cloud) throw Error('Account required')
    const revision = ++mutation.current
    if (!collect) recorder.stop()
    const result = await cloud.rpc('save_listening_preferences', { collect, zone, notify: reminders })
    if (result.error) throw result.error
    if (revision === mutation.current) accept(result.data as ListeningPreferences)
  }
  async function clear(scope: Scope = {}) {
    if (!owner || !cloud) throw Error('Account required')
    const revision = ++mutation.current
    recorder.reset()
    const result = await cloud.rpc('delete_listening_events', {
      period_start: scope.start, period_end: scope.end, selected_play: scope.play,
    })
    if (result.error) throw result.error
    if (revision === mutation.current) {
      accept(result.data?.generation ? result.data as ListeningPreferences : undefined)
      setVersion(old => old + 1)
      void synchronize(false)
    }
  }
  async function read(start?: string, end?: string, signal?: AbortSignal): Promise<ListeningEvent[]> {
    if (!owner || !cloud) return []
    const result: ListeningEvent[] = []
    let last: ListeningEvent | undefined
    while (!signal?.aborted) {
      let query = cloud.from('listening_events').select(
        'event_id,play_id,session_id,device,source,kind,track_id,track_url,playlist_id,shuffled,started_at,ended_at,media_start_ms,media_end_ms,duration_ms,heard_ms',
      ).eq('user_id', owner).order('started_at', { ascending: false }).order('event_id', { ascending: false }).limit(pageSize)
      if (start) query = query.gte('ended_at', start)
      if (end) query = query.lt('started_at', end)
      if (last) query = query.or(`started_at.lt.${last.started_at},and(started_at.eq.${last.started_at},event_id.lt.${last.event_id})`)
      const page = await (signal ? query.abortSignal(signal) : query)
      if (page.error) throw page.error
      result.push(...page.data)
      if (page.data.length < pageSize) return result
      last = page.data.at(-1)
    }
    return result
  }

  function collecting() { return state.current.preferences?.enabled && !state.current.privateMode && !state.current.disposed }
  function progress(context: Session, entryId: string, seconds: number, duration: number) {
    if (collecting() && context.current?.id === entryId) {
      recorder.playSound(context)
      recorder.progress(entryId, seconds, duration)
    }
  }
  function setPrivacy(value: boolean) {
    if (value) {
      recorder.checkpoint()
      recorder.reset()
    }
    state.current.privateMode = value
    setPrivateMode(value)
  }

  return { preferences, privateMode, setPrivacy, save, clear, read, version, synchronize,
    progress, stop: recorder.stop, breakSpan: recorder.breakSpan }
}
export type Listening = ReturnType<typeof useListening>
