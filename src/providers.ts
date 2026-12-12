import { cloudRequest, ServiceError } from './cloud'
import { coverUrl, parseSource, songKey, type Metadata, type Song, type SongInfo } from './model'

export type Capabilities = { youtube: boolean; sound: boolean }
export type Progress = (loaded: number, total?: number) => void
type Page = { items?: SongInfo[]; playlist?: string; skipped?: number; next?: string; total?: number }

export type SoundRow = {
  urn?: string; id?: number | string; title?: string; user?: { username?: string; avatar_url?: string }
  duration?: number; full_duration?: number; permalink_url?: string; artwork_url?: string
  policy?: string; access?: string; track_count?: number
}
export interface SoundWidget {
  bind(event: string, callback: (data: { currentPosition: number }) => void): void
  unbind(event: string): void
  getSounds(callback: (tracks: SoundRow[]) => void): void
  getCurrentSound(callback: (sound: SoundRow) => void): void
  getDuration(callback: (ms: number) => void): void
  getPosition(callback: (ms: number) => void): void
  play(): void
  pause(): void
  seekTo(ms: number): void
  setVolume(volume: number): void
}
export interface YtPlayer {
  playVideo(): void; pauseVideo(): void; cueVideoById(args: { videoId: string; startSeconds: number }): void
  loadVideoById(args: { videoId: string; startSeconds: number }): void
  seekTo(seconds: number, allowSeekAhead: boolean): void; setVolume(volume: number): void
  getCurrentTime(): number; getDuration(): number; destroy(): void
}
type YtEvent = { target: YtPlayer; data: number }
type YtOptions = {
  host?: string; videoId?: string; width: string; height: string
  playerVars: Record<string, string | number>
  events: Record<string, (event: YtEvent) => void>
}
declare global {
  interface Window {
    SC?: { Widget: ((element: HTMLIFrameElement) => SoundWidget) & { Events: Record<string, string> } }
    YT?: { Player: new (element: HTMLElement, options: YtOptions) => YtPlayer }
  }
}

const scripts = new Map<string, Promise<void>>()
function script(url: string, ready: () => boolean) {
  if (ready()) return Promise.resolve()
  const active = scripts.get(url)
  if (active) return active
  const result = new Promise<void>((resolve, reject) => {
    const node = document.createElement('script')
    node.src = url
    node.async = true
    const start = Date.now()
    const poll = window.setInterval(() => {
      if (ready()) { window.clearInterval(poll); resolve() }
      else if (Date.now() - start > 12000) {
        window.clearInterval(poll)
        node.remove()
        reject(new ServiceError('embed'))
      }
    }, 75)
    node.onerror = () => {
      window.clearInterval(poll); node.remove(); reject(new ServiceError('embed'))
    }
    document.head.append(node)
  })
  scripts.set(url, result)
  void result.catch(() => scripts.delete(url))
  return result
}
export const loadYouTube = () => script('https://www.youtube.com/iframe_api', () => Boolean(window.YT?.Player))
export const loadSoundCloud = () => script('https://w.soundcloud.com/player/api.js', () => Boolean(window.SC?.Widget))

export function soundFrame(url: string, autoplay = false) {
  return 'https://w.soundcloud.com/player/?' + new URLSearchParams({
    url, auto_play: String(autoplay), color: '#ff8755', show_reposts: 'false',
  })
}

export function soundInfo(row: SoundRow | null, origin?: string): SongInfo | null {
  if (!row) return null
  const parsed = row.permalink_url ? parseSource(row.permalink_url) : null
  const rawId = String(row.urn ?? row.id ?? '').split(':').at(-1)
  if (!/^[0-9]{1,24}$/.test(rawId ?? '') || !row.title || parsed?.source !== 'soundcloud') return null
  return {
    song: { source: 'soundcloud', id: 'soundcloud:tracks:' + rawId, url: parsed.url, origin },
    metadata: {
      title: row.title, artist: row.user?.username ?? '',
      image: coverUrl(row.artwork_url ?? row.user?.avatar_url),
      duration: Number(row.duration ?? 0) / 1000,
      status: row.policy === 'BLOCK' || row.access === 'blocked' ? 'unavailable' :
        row.policy === 'SNIP' || row.access === 'preview' ? 'preview' : 'ok',
    },
  }
}

async function widgetImport(url: string, host: HTMLElement, signal?: AbortSignal) {
  await loadSoundCloud()
  signal?.throwIfAborted()
  const frame = document.createElement('iframe')
  frame.src = soundFrame(url)
  frame.title = 'SoundCloud'
  frame.width = '100%'
  frame.height = '166'
  frame.allow = 'autoplay'
  host.append(frame)
  const widget = window.SC!.Widget(frame)
  const events = window.SC!.Widget.Events
  try {
    const rows = await new Promise<SoundRow[]>((resolve, reject) => {
      const finish = (data?: SoundRow[], error?: Error) => {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', aborted)
        error ? reject(error) : resolve(data ?? [])
      }
      const aborted = () => finish(undefined, new DOMException('Aborted', 'AbortError'))
      const timeout = setTimeout(() => finish(undefined, new ServiceError('embed')), 15000)
      signal?.addEventListener('abort', aborted, { once: true })
      widget.bind(events.ERROR, () => finish(undefined, new ServiceError('unavailable')))
      widget.bind(events.READY, () => widget.getSounds(data => finish(Array.isArray(data) ? data : [])))
    })
    const items = rows.flatMap(row => soundInfo(row, url) ?? [])
    if (!rows.length) throw new ServiceError('unavailable')
    const total = Math.max(rows.length, ...rows.map(row => row?.track_count ?? 0))
    return { items, skipped: total - items.length, widget: true }
  } finally {
    widget.unbind(events.READY)
    widget.unbind(events.ERROR)
    frame.remove()
  }
}

const api = (body: Record<string, unknown>, signal?: AbortSignal) => cloudRequest<Page>('music', body, signal)

export async function importSource(value: string, host: HTMLElement, caps: Capabilities, progress: Progress, signal?: AbortSignal) {
  const parsed = parseSource(value)
  if (!parsed) throw new ServiceError('url')
  if (parsed.source === 'soundcloud') {
    const link = new URL(parsed.url)
    if (link.searchParams.has('secret_token') || /\/s-[\w-]+/.test(link.pathname)) throw new ServiceError('privateSound')
    if (!caps.sound) return widgetImport(parsed.url, host, signal)
    try {
      const resolved = await api({ action: 'soundResolve', url: parsed.url }, signal)
      if (!resolved.playlist) return { items: resolved.items ?? [], skipped: 0 }
      const result = await pages({ action: 'soundList', id: resolved.playlist }, progress, signal)
      return { ...result, items: result.items.map(item => ({ ...item, song: { ...item.song, origin: parsed.url } })) }
    } catch (error) {
      if (signal?.aborted || (error instanceof ServiceError && error.code === 'quota')) throw error
      return widgetImport(parsed.url, host, signal)
    }
  }
  if (!caps.youtube) throw new ServiceError('youtubeConfig')
  if (parsed.type === 'track') {
    const { items = [] } = await api({ action: 'youtubeVideos', ids: [parsed.id] }, signal)
    return { items, skipped: items.length ? 0 : 1 }
  }
  return pages({ action: 'youtubeList', id: parsed.id }, progress, signal)
}

async function pages(request: Record<string, unknown>, progress: Progress, signal?: AbortSignal) {
  const items: SongInfo[] = []
  const seen = new Set<string>()
  let next: string | undefined
  let skipped = 0
  do {
    const page = await api({ ...request, next }, signal)
    items.push(...(page.items ?? []))
    skipped += page.skipped ?? 0
    progress(items.length + skipped, page.total)
    next = page.next
    if (next && seen.has(next)) throw new ServiceError('upstream')
    if (next) seen.add(next)
  } while (next)
  return { items, skipped }
}

export async function refreshMetadata(songs: Song[], host: HTMLElement, caps: Capabilities, publish: (items: SongInfo[]) => void, signal: AbortSignal) {
  const ids = [...new Set(songs.filter(song => song.source === 'youtube').map(song => song.id))]
  const sources = [...new Set(songs.filter(song => song.source === 'soundcloud').map(song => song.origin ?? song.url))]
  const refreshYouTube = async () => {
    if (!caps.youtube) return
    for (let index = 0; index < ids.length && !signal.aborted; index += 50) {
      const batch = ids.slice(index, index + 50)
      const { items = [] } = await api({ action: 'youtubeVideos', ids: batch }, signal)
      const found = new Set(items.map(item => item.song.id))
      const gone = songs.filter(song => song.source === 'youtube' && batch.includes(song.id) && !found.has(song.id))
      publish([...items, ...gone.map(song => ({
        song, metadata: { title: song.id, artist: '', duration: 0, status: 'unavailable' as const },
      }))])
    }
  }
  const refreshSoundCloud = async () => {
    for (const source of sources) {
      if (signal.aborted) break
      try {
        const { items } = await importSource(source, host, caps, () => {}, signal)
        publish(items)
      } catch { /* Individual items can still be resolved when playback starts. */ }
    }
  }
  await Promise.all([refreshYouTube(), refreshSoundCloud()])
}

export async function similar(song: Song, info: Metadata | undefined, caps: Capabilities) {
  const results = await Promise.allSettled([
    caps.sound && song.source === 'soundcloud' ? api({ action: 'similarSound', id: song.id }) : Promise.resolve({ items: [] }),
    caps.youtube && info?.artist ? api({ action: 'similarYouTube', artist: info.artist }) : Promise.resolve({ items: [] }),
  ])
  const tracks = new Map<string, SongInfo>()
  for (const result of results) {
    if (result.status === 'fulfilled') for (const item of result.value.items ?? []) tracks.set(songKey(item.song), item)
  }
  return [...tracks.values()].filter(item => item.metadata.status === 'ok')
}
