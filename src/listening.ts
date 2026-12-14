import type { Session, Song } from './model'

export type Device = 'web' | 'windows' | 'android'
export type ListeningEvent = {
  event_id: string
  play_id: string
  session_id: string
  device: Device
  source: 'soundcloud'
  kind: 'progress' | 'end' | 'skip'
  track_id: string
  track_url: string
  playlist_id: string | null
  shuffled: boolean
  started_at: string
  ended_at: string
  media_start_ms: number
  media_end_ms: number
  duration_ms: number
  heard_ms: number
}
export type ListeningPreferences = {
  enabled: boolean
  reminders: boolean
  generation: string
  time_zone: string
  recording_since: string | null
}

type Point = { wall: number; media: number }
type Span = { start: Point; end: Point; heard: number; duration: number }
const chunkLength = 45000
const maxSampleGap = 15000
const maxIdle = 30 * 60 * 1000

export function eventSong(event: ListeningEvent): Song {
  return { source: event.source, id: event.track_id, url: event.track_url }
}

function trackFor(session: Session) {
  const song = session.current?.song
  if (!song?.id || song.id.length > 2048 || song.url.length > 2048) return
  if (song.source !== 'soundcloud') return
  try {
    const url = new URL(song.url)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.searchParams.has('secret_token')) return
    const path = url.pathname.replace(/\/$/, '')
    if ((url.hostname === 'soundcloud.com' && /^\/[^/]+\/[^/]+$/.test(path)) ||
        (url.hostname === 'api.soundcloud.com' && /^\/tracks\/\d+$/.test(path))) return { ...song, source: 'soundcloud' as const, url: url.origin + path }
  } catch { /* Imported entries can lack a usable public URL. */ }
}

export function createListeningRecorder(device: Device, emit: (event: ListeningEvent) => void,
    now = Date.now, id: () => string = () => crypto.randomUUID()) {
  let track: ReturnType<typeof trackFor>
  let active: Session | undefined
  let play = ''
  let completedEntry: string | undefined
  let sessionId = ''
  let lastActivity: number | undefined
  let point: Point | undefined
  let span: Span | undefined
  let running = false
  let hasProgress = false
  let lastDuration = 0

  function emitEvent(kind: ListeningEvent['kind'], wall: number, segment?: Span, context = active, song = track) {
    if (!context?.current || !song) return
    if (!sessionId || lastActivity === undefined || wall - lastActivity >= maxIdle) sessionId = id()
    lastActivity = wall
    emit({
      event_id: id(), play_id: play, session_id: sessionId, device, source: song.source,
      kind, track_id: song.id, track_url: song.url,
      playlist_id: context.playlistId?.slice(0, 128) || null, shuffled: context.shuffle,
      started_at: new Date(segment?.start.wall ?? wall).toISOString(),
      ended_at: new Date(segment?.end.wall ?? wall).toISOString(),
      media_start_ms: segment?.start.media ?? 0, media_end_ms: segment?.end.media ?? 0,
      duration_ms: segment?.duration || lastDuration, heard_ms: segment?.heard ?? 0,
    })
  }
  function checkpoint() {
    if (span) emitEvent('progress', span.end.wall, span)
    span = undefined
  }
  function breakSpan() {
    checkpoint()
    point = undefined
  }
  function stop(kind?: 'end' | 'skip') {
    breakSpan()
    if (kind && hasProgress) emitEvent(kind, now())
    running = false
    if (kind) {
      completedEntry = active?.current?.id
      active = undefined
      track = undefined
      hasProgress = false
    }
  }
  function playSound(context: Session) {
    if (context.current?.song.source !== 'soundcloud') return
    if (context.current?.id !== active?.current?.id) {
      stop()
      track = trackFor(context)
      active = context
      const entry = context.current?.id ?? ''
      play = entry !== completedEntry && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(entry) ? entry : id()
      lastDuration = 0
      hasProgress = false
    }
    running = !!track
  }
  function progress(entryId: string, seconds: number, duration: number) {
    if (!running || active?.current?.id !== entryId || !Number.isFinite(seconds) || seconds < 0 || seconds > 2147483) return
    if (Number.isFinite(duration) && duration > 0 && duration < 2147483) lastDuration = Math.round(duration * 1000)
    const sample = { wall: now(), media: Math.round(seconds * 1000) }
    const previous = point
    if (previous) {
      const dt = sample.wall - previous.wall
      const moved = sample.media - previous.media
      if (dt > 0 && dt <= maxSampleGap && moved > 0 && moved <= dt + 250) {
        const heard = Math.min(moved, dt)
        span = span ? { ...span, end: sample, heard: Math.min(
          sample.media - span.start.media, sample.wall - span.start.wall), duration: lastDuration }
          : { start: previous, end: sample, heard, duration: lastDuration }
        hasProgress = true
        if (sample.wall - span.start.wall >= chunkLength) checkpoint()
      } else {
        checkpoint()
      }
    }
    point = sample
  }
  function reset() {
    active = undefined
    track = undefined
    point = undefined
    span = undefined
    running = false
    hasProgress = false
    sessionId = ''
    lastActivity = undefined
  }
  return { playSound, progress, stop, checkpoint, breakSpan, reset }
}
