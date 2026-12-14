export type Platform = 'youtube' | 'soundcloud'
export type Song = { source: Platform; id: string; url: string; origin?: string; publicPlaylist?: string }
export type Metadata = {
  title: string
  artist: string
  genre?: string
  image?: string
  duration: number
  status: 'ok' | 'preview' | 'unavailable'
  madeForKids?: boolean
}
export type SongInfo = { song: Song; metadata: Metadata }
export type Entry = { id: string; song: Song }
export type PlaylistImport = { url: string; seen: string[] }
export type Playlist = {
  id: string; name: string; description: string; cover: string; tracks: Entry[]; imports?: PlaylistImport[]; isPublic?: boolean
}
export type QueueEntry = Entry & { playlistEntryId?: string; manual?: boolean; recommendation?: boolean }
export type Session = {
  playlistId: string | null
  current: QueueEntry | null
  history: QueueEntry[]
  upcoming: QueueEntry[]
  position: number
  shuffle: boolean
  repeat: 'off' | 'all' | 'one'
  cleared: boolean
}
export type Settings = {
  language: 'pl' | 'en'; theme: 'dark' | 'midnight'; volume: number; muted: boolean
  restore: boolean; skip: boolean; autoplay: boolean
}
export type MusicState = { playlists: Playlist[]; settings: Settings; session: Session }

export const blankSession: Session = {
  playlistId: null, current: null, history: [], upcoming: [], position: 0,
  shuffle: false, repeat: 'off', cleared: false,
}

export const initial = (): MusicState => ({
  playlists: [],
  session: { ...blankSession },
  settings: { language: 'pl', theme: 'dark', volume: 75, muted: false, restore: true, skip: true, autoplay: false },
})

export const songKey = (song: Pick<Song, 'source' | 'id'>) => `${song.source}:${song.id}`
export const isPublicPlaylistId = (id: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)
export const makeEntry = (song: Song): Entry => ({ id: crypto.randomUUID(), song })
export const makePlaylist = (name: string, description = '', cover = ''): Playlist =>
  ({ id: crypto.randomUUID(), name, description, cover, tracks: [], imports: [] })
export const queueEntry = (entry: Entry): QueueEntry =>
  ({ ...makeEntry(entry.song), playlistEntryId: entry.id })

export function shuffle<T>(entries: T[], random = Math.random): T[] {
  const shuffled = entries.slice()
  for (let index = shuffled.length - 1; index > 0; index--) {
    const target = Math.floor(random() * (index + 1))
    ;[shuffled[index], shuffled[target]] = [shuffled[target], shuffled[index]]
  }
  return shuffled
}

export function startPlaylist(session: Session, playlist: Playlist, entryId?: string, shuffled = session.shuffle): Session {
  const order = playlist.tracks.map(queueEntry)
  const index = entryId ? order.findIndex(entry => entry.playlistEntryId === entryId) : 0
  if (index < 0 || !order.length) return session
  const current = shuffled && !entryId ? null : order[index]
  const rest = shuffled ? shuffle(order.filter(entry => entry !== current)) : order.slice(index + 1)
  return {
    ...session, playlistId: playlist.id, current: current ?? rest.shift() ?? null,
    history: session.current ? [...session.history, session.current].slice(-2000) : session.history,
    upcoming: rest, position: 0, shuffle: shuffled, cleared: false,
  }
}

export function queueSong(session: Session, song: Song, next: boolean): Session {
  const entry = { ...makeEntry(song), manual: true }
  return {
    ...session,
    upcoming: next ? [entry, ...session.upcoming] : [...session.upcoming, entry],
  }
}

export function selectQueue(session: Session, id: string): Session {
  if (session.current?.id === id) return session
  const upcoming = session.upcoming.find(entry => entry.id === id)
  const previous = session.history.find(entry => entry.id === id)
  if (!upcoming && !previous) return session
  return {
    ...session, position: 0,
    current: upcoming ?? { ...previous!, id: crypto.randomUUID() },
    history: session.current ? [...session.history, session.current].slice(-2000) : session.history,
    upcoming: session.upcoming.filter(entry => entry.id !== id),
  }
}

export function jumpNext(session: Session, playlist?: Playlist, regenerate = true): Session {
  if (session.upcoming.length) return selectQueue(session, session.upcoming[0].id)
  if (regenerate && !session.cleared && session.repeat === 'all' && playlist?.tracks.length) {
    return startPlaylist(session, playlist)
  }
  return session
}

export function jumpPrevious(session: Session): Session {
  const previous = session.history.at(-1)
  if (!previous) return { ...session, position: 0 }
  return {
    ...session, current: previous, position: 0, history: session.history.slice(0, -1),
    upcoming: session.current ? [session.current, ...session.upcoming] : session.upcoming,
  }
}

export function setShuffle(session: Session, playlist?: Playlist): Session {
  const enabled = !session.shuffle
  const manual = session.upcoming.filter(entry => !entry.playlistEntryId)
  const playlistEntries = session.upcoming.filter(entry => entry.playlistEntryId)
  const indices = new Map(playlist?.tracks.map((entry, index) => [entry.id, index]))
  const ordered = enabled ? shuffle(playlistEntries) : playlistEntries.sort(
    (a, b) => (indices.get(a.playlistEntryId!) ?? Infinity) - (indices.get(b.playlistEntryId!) ?? Infinity),
  )
  let position = 0
  const upcoming = session.upcoming.map(entry => entry.playlistEntryId ? ordered[position++] : entry)
  return { ...session, shuffle: enabled, upcoming: playlistEntries.length ? upcoming : manual }
}

export function move<T extends { id: string }>(entries: T[], id: string, to: number): T[] {
  const index = entries.findIndex(entry => entry.id === id)
  if (index < 0 || to < 0 || to >= entries.length || index === to) return entries
  const moved = entries.slice()
  const [entry] = moved.splice(index, 1)
  moved.splice(to, 0, entry)
  return moved
}

export function formatTime(seconds: number): string {
  const time = Math.max(0, Math.floor(seconds || 0))
  const hours = Math.floor(time / 3600)
  const minutes = Math.floor(time / 60) % 60
  const ending = String(time % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${ending}` : `${minutes}:${ending}`
}

export function parseSource(value: string) {
  let url: URL
  try { url = new URL(value.trim()) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  if (['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) {
    const list = url.searchParams.get('list')
    if (list && /^[\w-]{2,100}$/.test(list)) return { source: 'youtube' as const, type: 'playlist' as const, id: list }
    const match = url.pathname.match(/^\/(?:shorts\/|embed\/|live\/)?([\w-]{11})\/?$/)
    const id = (host === 'youtu.be' ? match?.[1] : url.searchParams.get('v') ?? match?.[1])
    return id && /^[\w-]{11}$/.test(id) ? { source: 'youtube' as const, type: 'track' as const, id } : null
  }
  if (['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com', 'snd.sc'].includes(host)) {
    if (['m.soundcloud.com', 'www.soundcloud.com'].includes(host)) url.hostname = 'soundcloud.com'
    return { source: 'soundcloud' as const, type: 'resolve' as const, url: url.href }
  }
  return null
}

export function playlistSource(value: string, soundPlaylistConfirmed = false): string | undefined {
  const source = parseSource(value)
  if (source?.source === 'youtube' && source.type === 'playlist') {
    return 'https://www.youtube.com/playlist?list=' + source.id
  }
  if (source?.source !== 'soundcloud') return
  const url = new URL(source.url)
  if (url.searchParams.has('secret_token') || /\/s-[\w-]+/.test(url.pathname)) return
  if (!soundPlaylistConfirmed && !/\/sets\/[^/]+/.test(url.pathname)) return
  return url.origin + url.pathname.replace(/\/+$/, '')
}

export function recordPlaylistImport(playlist: Playlist, url: string, keys: string[]): Playlist {
  const imports = playlist.imports ?? []
  const source = imports.find(item => item.url === url)
  const seen = [...new Set([...(source?.seen ?? []), ...keys])]
  if (source?.seen.length === seen.length) return playlist
  return { ...playlist, imports: source ? imports.map(item => item === source ? { url, seen } : item) : [...imports, { url, seen }] }
}

export function appendPlaylistUpdates(playlist: Playlist, url: string, songs: Song[]): Playlist {
  const source = playlist.imports?.find(item => item.url === url)
  if (!source) return playlist
  const seen = new Set(source.seen)
  const existing = new Set(playlist.tracks.map(entry => songKey(entry.song)))
  const added: Entry[] = []
  const checked: string[] = []
  for (const song of songs) {
    const key = songKey(song)
    if (seen.has(key)) continue
    seen.add(key)
    checked.push(key)
    if (!existing.has(key)) added.push(makeEntry(song))
  }
  const updated = recordPlaylistImport(playlist, url, checked)
  return added.length ? { ...updated, tracks: [...updated.tracks, ...added] } : updated
}

type Dict = Record<string, unknown>
const object = (value: unknown): Dict => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Dict
const str = (value: unknown, max = 500) => typeof value === 'string' ? value.slice(0, max) : ''
const list = (value: unknown) => Array.isArray(value) ? value.slice(0, 10000) : []
export function coverUrl(value: unknown): string {
  try {
    const parsed = new URL(str(value, 2048))
    return parsed.protocol === 'https:' ? parsed.href : ''
  } catch { return '' }
}

export const maxPlaylistCoverLength = 150_000
export function playlistCover(value: unknown): string {
  if (typeof value !== 'string' || value.length > maxPlaylistCoverLength) return ''
  if (/^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value
  return value.length <= 2048 ? coverUrl(value) : ''
}

export function normalizeState(raw: unknown): MusicState {
  const data = object(raw)
  const session = object(data.session)
  const settings = object(data.settings)
  const readEntry = (rawEntry: unknown): QueueEntry | null => {
    const entry = object(rawEntry)
    const song = object(entry.song)
    const parsedUrl = str(song.url, 2048)
    const source = parseSource(parsedUrl)
    if (!source || song.source !== source.source || !entry.id) return null
    if (source.source === 'youtube' && (source.type !== 'track' || source.id !== song.id)) return null
    const id = str(song.id, 2048)
    if (!id) return null
    const origin = parseSource(str(song.origin, 2048))
    const url = source.source === 'soundcloud' ? source.url : parsedUrl
    return {
      id: str(entry.id, 100),
      song: { source: source.source, id, url, origin: origin?.source === 'soundcloud' ? origin.url : undefined,
        publicPlaylist: typeof song.publicPlaylist === 'string' && isPublicPlaylistId(song.publicPlaylist)
          ? song.publicPlaylist : undefined },
      playlistEntryId: str(entry.playlistEntryId, 100) || undefined,
      manual: entry.manual === true || undefined,
      recommendation: entry.recommendation === true || undefined,
    }
  }
  const readEntries = (value: unknown) => list(value).flatMap(entry => readEntry(entry) ?? [])
  return {
    playlists: list(data.playlists).map(item => {
      const row = object(item)
      const tracks = readEntries(row.tracks)
      const imported = new Map<string, Set<string>>()
      for (const item of list(row.imports)) {
        const source = object(item)
        const url = playlistSource(str(source.url, 2048), true)
        if (!url) continue
        const seen = imported.get(url) ?? new Set<string>()
        for (const key of list(source.seen)) if (typeof key === 'string' && key.length <= 2048) seen.add(key)
        imported.set(url, seen)
      }
      const imports = [...imported].map(([url, seen]) => ({ url, seen: [...seen] }))
      return { id: str(row.id, 100), name: str(row.name, 120), description: str(row.description, 1200),
        cover: playlistCover(row.cover), tracks, imports, isPublic: row.isPublic === true || undefined }
    }).filter(row => row.id && row.name),
    session: {
      playlistId: str(session.playlistId, 100) || null, current: readEntry(session.current),
      upcoming: readEntries(session.upcoming), history: readEntries(session.history).slice(-2000),
      position: typeof session.position === 'number' && Number.isFinite(session.position) ? Math.max(0, session.position) : 0,
      shuffle: session.shuffle === true, cleared: session.cleared === true,
      repeat: session.repeat === 'all' || session.repeat === 'one' ? session.repeat : 'off',
    },
    settings: {
      language: settings.language === 'en' ? 'en' : 'pl',
      theme: settings.theme === 'midnight' ? 'midnight' : 'dark',
      volume: typeof settings.volume === 'number' && Number.isFinite(settings.volume) ?
        Math.min(100, Math.max(0, settings.volume)) : 75,
      muted: settings.muted === true, restore: settings.restore !== false,
      skip: settings.skip !== false, autoplay: settings.autoplay === true,
    },
  }
}
