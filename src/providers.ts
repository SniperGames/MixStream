import { cloud, cloudRequest, ServiceError } from './cloud'
import { coverUrl, parseSource, playlistSource, songKey, type Metadata, type Song, type SongInfo } from './model'

export type Capabilities = { youtube: boolean; sound: boolean }
export type Progress = (loaded: number, total?: number) => void
type Page = { items?: SongInfo[]; playlist?: string; skipped?: number; next?: string; total?: number }

export type SoundRow = {
  urn?: string; id?: number | string; title?: string; genre?: string; user?: { username?: string; avatar_url?: string }
  duration?: number; full_duration?: number; permalink_url?: string; artwork_url?: string
  policy?: string; access?: string; playable?: boolean; track_count?: number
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
  cuePlaylist(videoIds: string[], index: number, startSeconds: number): void
  loadPlaylist(videoIds: string[], index: number, startSeconds: number): void
  getPlaylist(): string[] | undefined
  getPlaylistIndex(): number
  seekTo(seconds: number, allowSeekAhead: boolean): void; setVolume(volume: number): void
  getCurrentTime(): number; getDuration(): number; destroy(): void
}
type YtEvent = { target: YtPlayer; data: number }
type YtOptions = {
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

function soundId(row: SoundRow | null) {
  const id = String(row?.urn ?? row?.id ?? '').split(':').at(-1)
  return id && /^[0-9]{1,24}$/.test(id) ? id : null
}

export function soundInfo(row: SoundRow | null, origin?: string): SongInfo | null {
  if (!row) return null
  const parsed = row.permalink_url ? parseSource(row.permalink_url) : null
  const rawId = soundId(row)
  if (!rawId || !row.title || parsed?.source !== 'soundcloud') return null
  return {
    song: { source: 'soundcloud', id: 'soundcloud:tracks:' + rawId, url: parsed.url, origin },
    metadata: {
      title: row.title, artist: row.user?.username ?? '',
      genre: typeof row.genre === 'string' ? row.genre.trim().slice(0, 80) || undefined : undefined,
      image: coverUrl(row.artwork_url ?? row.user?.avatar_url),
      duration: Number(row.duration ?? 0) / 1000,
      status: row.policy === 'BLOCK' || row.access === 'blocked' || row.playable === false ? 'unavailable' :
        row.policy === 'SNIP' || row.access === 'preview' ? 'preview' : 'ok',
    },
  }
}

async function readSoundWidget(url: string, host: HTMLElement, signal?: AbortSignal, single = false) {
  await loadSoundCloud()
  signal?.throwIfAborted()
  const frame = document.createElement('iframe')
  frame.src = soundFrame(url)
  frame.title = 'SoundCloud'
  frame.width = '100%'
  frame.height = '166'
  if (single) {
    frame.hidden = true
    frame.inert = true
  }
  host.append(frame)
  const widget = window.SC!.Widget(frame)
  const events = window.SC!.Widget.Events
  try {
    return await new Promise<(SoundRow | null)[]>((resolve, reject) => {
      const finish = (data?: (SoundRow | null)[], error?: Error) => {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', aborted)
        error ? reject(error) : resolve(data ?? [])
      }
      const aborted = () => finish(undefined, new DOMException('Aborted', 'AbortError'))
      const timeout = setTimeout(() => finish(undefined, new ServiceError('embed')), 15000)
      signal?.addEventListener('abort', aborted, { once: true })
      widget.bind(events.ERROR, () => finish(undefined, new ServiceError('unavailable')))
      widget.bind(events.READY, () => {
        if (single) widget.getCurrentSound(data => finish(data ? [data] : []))
        else widget.getSounds(data => finish(Array.isArray(data) ? data : []))
      })
    })
  } finally {
    widget.unbind(events.READY)
    widget.unbind(events.ERROR)
    frame.remove()
  }
}

type ImportResult = { items: SongInfo[]; skipped: number; widget?: boolean; playlistUrl?: string }
type ImportOptions = {
  known?: ReadonlySet<string>
  requested?: ReadonlySet<string>
  publish?: (items: SongInfo[]) => void
}
async function widgetImport(url: string, host: HTMLElement, progress: Progress,
  signal?: AbortSignal, options?: ImportOptions): Promise<ImportResult> {
  const rows = await readSoundWidget(url, host, signal)
  signal?.throwIfAborted()
  if (!rows.length) throw new ServiceError('unavailable')
  const total = Math.max(rows.length, ...rows.map(row => row?.track_count ?? 0))
  const omit = rows.map(row => {
    const id = soundId(row)
    if (!id) return false
    const key = songKey({ source: 'soundcloud', id: 'soundcloud:tracks:' + id })
    return options?.known?.has(key) || (options?.requested && !options.requested.has(key))
  })
  const resolved = rows.map((row, index) => omit[index] ? null : soundInfo(row, url))
  options?.publish?.(resolved.filter(item => item !== null))
  const pending = rows.flatMap((row, index) => {
    const id = soundId(row)
    if (!id || omit[index] || resolved[index] || row?.playable === false ||
      row?.policy === 'BLOCK' || row?.access === 'blocked') return []
    return [{ id, index }]
  })

  // Playlist widgets can expose only a track ID for entries outside their initial page.
  // Read each public track through the documented single-track widget with autoplay disabled.
  let checked = rows.length - pending.length
  let cursor = 0
  progress(checked, total)
  async function loadMissing() {
    while (cursor < pending.length) {
      signal?.throwIfAborted()
      const { id, index } = pending[cursor++]
      try {
        const [row] = await readSoundWidget('https://api.soundcloud.com/tracks/' + id, host, signal, true)
        const item = soundInfo(row ?? null, url)
        if (item?.song.id === 'soundcloud:tracks:' + id && !signal?.aborted) {
          resolved[index] = item
          options?.publish?.([item])
        }
      } catch {
        signal?.throwIfAborted()
      }
      progress(++checked, total)
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, pending.length) }, loadMissing))
  const items = resolved.filter(item => item !== null)
  return {
    items, skipped: total - items.length - omit.filter(Boolean).length,
    widget: true, playlistUrl: playlistSource(url, total > 1),
  }
}

const api = (body: Record<string, unknown>, signal?: AbortSignal) => cloudRequest<Page>('music', body, signal)

export async function getPlaylistCover(value: string, signal: AbortSignal) {
  const url = playlistSource(value, true)
  const source = url && parseSource(url)
  if (!url || !source) throw new ServiceError('url')
  if (source.source === 'youtube') {
    try {
      const lookup = AbortSignal.any([signal, AbortSignal.timeout(6000)])
      const result = await cloudRequest<{ cover?: string }>('music', { action: 'youtubePlaylistCover', id: source.id }, lookup)
      const image = coverUrl(result.cover)
      if (image) return { image, thumbnail: false }
    } catch { signal.throwIfAborted() }
  }
  const endpoint = new URL(source.source === 'youtube' ? 'https://www.youtube.com/oembed' : 'https://soundcloud.com/oembed')
  endpoint.search = new URLSearchParams({ url, format: 'json' }).toString()
  const response = await fetch(endpoint, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) })
  if (!response.ok) throw new ServiceError('unavailable')
  const data = await response.json()
  const image = coverUrl(data.thumbnail_url)
  if (!image) throw new ServiceError('unavailable')
  return { image, thumbnail: source.source === 'youtube' }
}

export async function importSource(
  value: string, host: HTMLElement, caps: Capabilities, progress: Progress, signal?: AbortSignal, options?: ImportOptions,
): Promise<ImportResult> {
  const parsed = parseSource(value)
  if (!parsed) throw new ServiceError('url')
  if (parsed.source === 'soundcloud') {
    const link = new URL(parsed.url)
    if (link.searchParams.has('secret_token') || /\/s-[\w-]+/.test(link.pathname)) throw new ServiceError('privateSound')
    if (!caps.sound) return widgetImport(parsed.url, host, progress, signal, options)
    try {
      const resolved = await api({ action: 'soundResolve', url: parsed.url }, signal)
      if (!resolved.playlist) return { items: resolved.items ?? [], skipped: 0 }
      const result = await pages({ action: 'soundList', id: resolved.playlist }, progress, signal)
      return { ...result, playlistUrl: playlistSource(parsed.url, true),
        items: result.items.map(item => ({ ...item, song: { ...item.song, origin: parsed.url } })) }
    } catch (error) {
      if (signal?.aborted || (error instanceof ServiceError && error.code === 'quota')) throw error
      return widgetImport(parsed.url, host, progress, signal, options)
    }
  }
  if (!caps.youtube) throw new ServiceError('youtubeConfig')
  if (parsed.type === 'track') {
    const { items = [] } = await api({ action: 'youtubeVideos', ids: [parsed.id] }, signal)
    return { items, skipped: items.length ? 0 : 1 }
  }
  const result = await pages({ action: 'youtubeList', id: parsed.id }, progress, signal)
  return { ...result, playlistUrl: playlistSource(value) }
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
  const youtubeSongs = songs.filter(song => song.source === 'youtube')
  const publicYouTube = new Map<string, Song[]>()
  const sources = new Map<string, Set<string>>()
  for (const song of songs) {
    if (song.source === 'youtube' && !caps.youtube && song.publicPlaylist) {
      const tracks = publicYouTube.get(song.publicPlaylist) ?? []
      tracks.push(song)
      publicYouTube.set(song.publicPlaylist, tracks)
    }
    if (song.source !== 'soundcloud') continue
    const url = song.origin ?? song.url
    const requested = sources.get(url) ?? new Set<string>()
    requested.add(songKey(song))
    sources.set(url, requested)
  }
  const refreshYouTube = async (tracks: Song[], publicPlaylist?: string) => {
    for (let index = 0; index < tracks.length && !signal.aborted; index += 50) {
      const batch = tracks.slice(index, index + 50)
      const ids = batch.map(song => song.id)
      let items: SongInfo[]
      if (publicPlaylist && cloud) {
        const { data, error } = await cloud.functions.invoke<Page>('music', {
          body: { action: 'publicPlaylistVideos', playlist: publicPlaylist, ids }, signal,
        })
        if (error) throw new ServiceError('upstream')
        items = data?.items ?? []
      } else {
        items = (await api({ action: 'youtubeVideos', ids }, signal)).items ?? []
      }
      if (signal.aborted) return
      const found = new Set(items.map(item => item.song.id))
      const gone = batch.filter(song => !found.has(song.id))
      publish([...items, ...gone.map(song => ({
        song, metadata: { title: song.id, artist: '', duration: 0, status: 'unavailable' as const },
      }))])
    }
  }
  const refreshSoundCloud = async () => {
    const groups = sources.entries()
    async function readGroup() {
      for (const [source, requested] of groups) {
        if (signal.aborted) return
        try {
          const { items, widget } = await importSource(source, host, caps, () => {}, signal, { requested, publish })
          if (!widget && !signal.aborted) publish(items.filter(item => requested.has(songKey(item.song))))
        } catch { /* Individual items can still be resolved when playback starts. */ }
      }
    }
    const parallel = songs.some(song => song.source === 'soundcloud' && song.publicPlaylist) ? 3 : 1
    await Promise.all(Array.from({ length: Math.min(parallel, sources.size) }, readGroup))
  }
  const refreshGuestYouTube = async () => {
    if (!cloud) return
    for (const [playlist, tracks] of publicYouTube) await refreshYouTube(tracks, playlist)
  }
  await Promise.all([caps.youtube ? refreshYouTube(youtubeSongs) : refreshGuestYouTube(), refreshSoundCloud()])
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
