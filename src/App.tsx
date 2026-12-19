import {
  Activity, BarChart3, Sparkles, ArrowDownToLine, ArrowLeft, ChevronDown, ChevronUp, CircleHelp, Clock3, Download, ExternalLink, Globe, Headphones,
  House, LibraryBig, ListEnd, ListMusic, ListPlus, LockKeyhole, Monitor, Music2, PanelRightOpen, Pause, Pencil, Play, Plus,
  RefreshCw, Repeat, Repeat1, Search, Settings2, Shuffle, SkipBack, SkipForward, Smartphone, Trash2, Upload, Volume2, VolumeX, WandSparkles,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { cloud, cloudRequest, forget, ServiceError, useAccount, useMusic } from './cloud'
import {
  appendPlaylistUpdates, formatTime, initial, jumpNext, jumpPrevious, makeEntry, makePlaylist, move, normalizeState,
  parseSource, playlistCover, playlistSource,
  queueSong, recordPlaylistImport, selectQueue, setShuffle, songKey, startPlaylist, type Entry, type Metadata, type Playlist,
  type QueueEntry, type Session, type Settings, type Song, type SongInfo,
} from './model'
import { type Capabilities, getPlaylistCover, importSource, refreshMetadata, similar } from './providers'
import { encodePlaylistCover } from './playlist-cover'
import { fetchPublicPlaylist, fetchPublicPlaylists, publicPlaylistPageSize, type PublicPlaylistCard } from './public-playlists'
import { SourcePlayer, type Adapter, type SourceStatus } from './player'
import { useListening } from './listening-cloud'
import { readTrackCache, writeTrackCache } from './track-cache'
import { APP_NAME, Cover, Dialog, DragHandle, IconButton, Menu, PlatformTag, QueuePanel,
  SongLabel, type Translate } from './ui'

import { SpotifyImportDialog } from './spotify-import-dialog'
import { spotifyUrl } from './spotify-import'

const ListeningView = lazy(() => import('./listening-ui'))

type Page = 'stats' | 'home' | 'library' | 'history' | 'settings' | 'playlist' | 'privacy' | 'public' | 'public-playlist'
type Modal = { type: 'playlist'; playlist?: Playlist } |
  { type: 'import'; destination?: string; queue?: boolean } |
  { type: 'spotify-import'; destination?: string; initialLink?: string } |
  { type: 'download' } |
  { type: 'transfer'; song: Song; playlist?: Playlist; entry?: Entry; move?: boolean } |
  { type: 'publish'; playlist: Playlist } |
  { type: 'delete'; playlist?: Playlist; local?: boolean }
type PlayerStatus = 'idle' | 'loading' | SourceStatus
const noCapabilities: Capabilities = { youtube: false, sound: false }
const playlistRefreshInterval = 15 * 60 * 1000
const appReleaseDownloads = 'https://github.com/SniperGames/MixStream-Apps/releases/download/'
const publicPlaylistsTitle = (t: Translate) => t('Publiczne playlisty', 'Public playlists')

function initialPage(): Page {
  const params = new URLSearchParams(location.search)
  if (params.get('view') === 'stats') return 'stats'
  if (params.get('view') === 'public') return params.get('playlist') ? 'public-playlist' : 'public'
  return params.get('view') === 'privacy' ? 'privacy' : 'home'
}

export default function App() {
  const { account, ready } = useAccount()
  if (!ready) return <div className="boot"><Activity /> MixStream</div>
  return <Workspace key={account?.user.id ?? 'guest'} accountId={account?.user.id} email={account?.user.email} />
}

function message(error: unknown, t: Translate) {
  switch (error instanceof ServiceError ? error.code : '') {
    case 'url': return t('Wklej poprawny link HTTPS z YouTube lub SoundCloud.', 'Enter a valid HTTPS link from YouTube or SoundCloud.')
    case 'quota': return t('Limit zapytań API został osiągnięty. Spróbuj później.', 'The API quota has been reached. Try again later.')
    case 'privateSound': return t('Import prywatnych linków SoundCloud wymaga autoryzacji SoundCloud.', 'Private SoundCloud links require SoundCloud authorization.')
    case 'cloudConfig': return t('Synchronizacja wymaga skonfigurowanego Supabase.', 'Sync requires a configured Supabase project.')
    case 'youtubeConfig': return t('Import YouTube wymaga włączonego YouTube Data API i zalogowania.', 'YouTube imports require YouTube Data API and sign-in.')
    case 'login': return t('Zaloguj się ponownie, aby korzystać z tej funkcji.', 'Sign in again to use this feature.')
    case 'embed': return t('Odtwarzacz źródłowy nie odpowiedział. Sprawdź połączenie lub blokowanie osadzonych treści.', 'The source player did not respond. Check your connection or embed blocking.')
    case 'unavailable': return t('Utwór lub playlista jest niedostępna.', 'This track or playlist is unavailable.')
    default: return t('Operacja się nie powiodła. Sprawdź połączenie i spróbuj ponownie.', 'Something went wrong. Check your connection and try again.')
  }
}

function Workspace({ accountId, email }: { accountId?: string; email?: string }) {
  const { state, stateRef, status, update, reload } = useMusic(accountId)
  const listening = useListening(accountId, 'web')
  const { session, playlists, settings } = state
  const t: Translate = (pl, en) => settings.language === 'pl' ? pl : en
  const [page, setPage] = useState<Page>(initialPage)
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('playlist') ?? undefined)
  const [publicDetails, setPublicDetails] = useState<{ id: string; playlist?: Playlist }>()
  const [visibilityPending, setVisibilityPending] = useState<string>()
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<Modal>()
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [caps, setCaps] = useState(noCapabilities)
  const cacheOwner = accountId ?? 'guest'
  const [metadata, setMetadata] = useState(() => readTrackCache(cacheOwner))
  const [refreshing, setRefreshing] = useState<string[]>([])
  const refreshRequests = useRef(new Map<string, AbortController>())
  const lastChecks = useRef(new Map<string, number>())
  const [notice, setNotice] = useState('')
  const [errorNotice, setErrorNotice] = useState(false)
  const [playerStatus, setPlayerStatus] = useState<PlayerStatus>('idle')
  const [position, setPosition] = useState(session.position)
  const [duration, setDuration] = useState(0)
  const [sourceOpen, setSourceOpen] = useState(settings.restore && !!session.current)
  const [sourceVersion, setSourceVersion] = useState(0)
  const reconnected = useRef<string | undefined>(undefined)
  const autoStart = useRef(false)
  const restoredSession = useRef(true)
  const adapter = useRef<Adapter | null>(null)
  const soundHost = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clock = useRef(session.position)
  const metadataRef = useRef(metadata)
  const fails = useRef(new Set<string>())
  const transition = useRef(0)
  const possibleRecommendation = caps.youtube || caps.sound
  const current = session.current
  const info = useCallback((song: Song) => metadata[songKey(song)]?.value, [metadata])
  const currentData = current ? info(current.song) : undefined
  const active = playerStatus === 'playing'
  const playlist = playlists.find(item => item.id === selected)
  const publicPlaylist = page === 'public-playlist' && publicDetails?.id === selected ? publicDetails?.playlist : undefined
  const last = useRef({ session, sourceOpen })
  last.current = { session, sourceOpen }

  function notify(value: string, error = false) {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setNotice(value)
    setErrorNotice(error)
    toastTimer.current = setTimeout(() => setNotice(''), error ? 10000 : 4500)
  }
  function publish(items: SongInfo[]) {
    if (!items.length) return
    const savedAt = Date.now()
    const entries = Object.fromEntries(items.map(item => [songKey(item.song), { value: item.metadata, savedAt }]))
    metadataRef.current = { ...metadataRef.current, ...entries }
    setMetadata(metadataRef.current)
  }
  function go(destination: Page, id?: string) {
    const address = new URL(location.href)
    address.searchParams.delete('playlist')
    if (destination === 'privacy' || destination === 'stats') address.searchParams.set('view', destination)
    else if (destination === 'public' || destination === 'public-playlist') {
      address.searchParams.set('view', 'public')
      if (destination === 'public-playlist' && id) address.searchParams.set('playlist', id)
    }
    else address.searchParams.delete('view')
    if (address.href !== location.href) history.replaceState(null, '', address)
    setSearch('')
    setSelected(id)
    setPage(destination)
    content.current?.scrollTo(0, 0)
  }
  function changeSetting<K extends keyof Settings>(key: K, value: Settings[K], immediate = true) {
    update(previous => ({ ...previous, settings: { ...previous.settings, [key]: value } }), immediate)
  }
  function amendSession(change: (value: Session) => Session) {
    return update(previous => {
      const next = change(previous.session)
      return next === previous.session ? previous : { ...previous, session: next }
    }).session
  }

  useEffect(() => {
    document.documentElement.lang = settings.language
    document.documentElement.dataset.theme = settings.theme
  }, [settings.language, settings.theme])

  useEffect(() => {
    if (page !== 'public-playlist' || !selected) return
    const request = new AbortController()
    setPublicDetails(undefined)
    void fetchPublicPlaylist(selected, request.signal).then(result => {
      if (!request.signal.aborted) setPublicDetails({ id: selected, playlist: result })
    }, () => {
      if (!request.signal.aborted) setPublicDetails({ id: selected })
    })
    return () => request.abort()
  }, [page, selected])

  useEffect(() => {
    if (status === 'synced' || status === 'conflict') setVisibilityPending(undefined)
  }, [status])

  useEffect(() => {
    if (!accountId) return
    const controller = new AbortController()
    void cloudRequest<Capabilities>('music', { action: 'capabilities' }, controller.signal).then(setCaps, () => {})
    return () => controller.abort()
  }, [accountId])

  useEffect(() => {
    if (status !== 'loading' && stateRef.current.settings.restore && !last.current.sourceOpen && playerStatus === 'idle' &&
      stateRef.current.session.current) {
      clock.current = stateRef.current.session.position
      setPosition(clock.current)
    }
  }, [status, playerStatus, stateRef])

  useEffect(() => {
    const write = () => writeTrackCache(cacheOwner, metadataRef.current)
    const timer = setTimeout(write, 700)
    window.addEventListener('pagehide', write)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', write)
    }
  }, [cacheOwner, metadata])

  useEffect(() => {
    const controller = new AbortController()
    const songRefs = new Map<string, Song>()
    const add = (song: Song) => { if (!metadataRef.current[songKey(song)]) songRefs.set(songKey(song), song) }
    if (current) add(current.song)
    if (page === 'playlist') playlist?.tracks.forEach(entry => add(entry.song))
    publicPlaylist?.tracks.forEach(entry => add(entry.song))
    session.upcoming.forEach(entry => add(entry.song))
    if (open || page === 'history') session.history.slice().reverse().forEach(entry => add(entry.song))
    playlists.forEach(list => { if (list.tracks[0]) add(list.tracks[0].song) })
    if (songRefs.size && soundHost.current) {
      void refreshMetadata([...songRefs.values()], soundHost.current, caps, publish, controller.signal).catch(() => {
        if (!controller.signal.aborted && current?.song.publicPlaylist && current.song.source === 'youtube' &&
            !metadataRef.current[songKey(current.song)]) setPlayerStatus('failed')
      })
    }
    return () => controller.abort()
  }, [caps, current, open, page, playlist, playlists, publicPlaylist, session.upcoming, session.history, sourceVersion])

  useEffect(() => {
    const save = () => {
      if (!last.current.sourceOpen || !last.current.session.current) return
      const value = clock.current
      if (Math.abs(value - last.current.session.position) >= 0.1) amendSession(old => ({ ...old, position: value }))
    }
    const timer = setInterval(() => { if (active) save() }, 5000)
    const visibility = () => {
      if (document.visibilityState !== 'hidden') return
      save()
    }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [active, accountId])

  function trackTime(value: number, total?: number) {
    if (Number.isFinite(value)) {
      clock.current = value
      setPosition(value)
    }
    if (total && Number.isFinite(total)) setDuration(total)
  }
  function savePosition(value: number) {
    trackTime(value)
    amendSession(old => Math.abs(old.position - value) < 0.05 ? old : { ...old, position: value })
  }
  function seek(value: number) {
    listening.breakSpan()
    adapter.current?.seek(value)
    savePosition(value)
  }

  function activate(next: Session, autoplay = true) {
    listening.stop()
    transition.current++
    const controls = adapter.current
    controls?.pause()
    if (controls && !adapter.current) setSourceVersion(version => version + 1)
    restoredSession.current = false
    autoStart.current = autoplay
    amendSession(() => next)
    trackTime(next.position)
    setDuration(info(next.current!.song)?.duration ?? 0)
    setSourceOpen(true)
    setPlayerStatus('loading')
  }

  function playFrom(list: Playlist, entryId?: string, shuffled?: boolean) {
    if (!list.tracks.length) return
    fails.current.clear()
    activate(startPlaylist(stateRef.current.session, list, entryId, shuffled))
  }

  function queueTrack(song: Song, next = false) {
    amendSession(old => queueSong(old, song, next))
    notify(next ? t('Utwór odtworzy się jako następny.', 'Track will play next.') : t('Dodano do kolejki.', 'Added to queue.'))
  }
  function queueSelect(id: string) {
    const live = stateRef.current.session
    fails.current.clear()
    if (live.current?.id === id) { togglePlayback(); return }
    const next = selectQueue(live, id)
    if (next !== live) activate(next)
  }

  function previous() {
    const live = stateRef.current.session
    fails.current.clear()
    if (clock.current > 3 && adapter.current) { seek(0); return }
    if (live.history.length) activate(jumpPrevious(live))
    else if (live.current) seek(0)
  }

  async function next(reason: 'manual' | 'finish' | 'unavailable') {
    const latest = stateRef.current
    const live = latest.session
    let list = latest.playlists.find(item => item.id === live.playlistId)
    if (reason === 'manual') {
      fails.current.clear()
      listening.stop('skip')
    }
    if (reason === 'finish' && live.repeat === 'one' && live.current && adapter.current) {
      seek(0)
      adapter.current.play()
      return
    }
    if (!list && reason !== 'unavailable' && !live.upcoming.length && !live.cleared &&
        live.repeat === 'all' && live.playlistId?.startsWith('public:')) {
      const request = ++transition.current
      list = await fetchPublicPlaylist(live.playlistId.slice('public:'.length)).catch(() => undefined)
      if (transition.current !== request || stateRef.current.session.current?.id !== live.current?.id) return
    }
    const upcoming = jumpNext(live, list, reason !== 'unavailable')
    if (upcoming !== live) { activate(upcoming); return }
    if (reason === 'finish' && latest.settings.autoplay && possibleRecommendation && live.current && !live.cleared) {
      const ownTransition = ++transition.current
      const recommendations = await similar(live.current.song, metadataRef.current[songKey(live.current.song)]?.value, caps)
      if (ownTransition !== transition.current || !stateRef.current.settings.autoplay) return
      const recent = new Set([live.current, ...live.history.slice(-100)].map(entry => songKey(entry.song)))
      const newTracks = recommendations.filter(item => !recent.has(songKey(item.song)))
      if (newTracks.length) {
        publish(newTracks)
        const entries: QueueEntry[] = newTracks.map(item => ({ ...makeEntry(item.song), recommendation: true }))
        const currentSession = stateRef.current.session
        const base = { ...currentSession, upcoming: [...currentSession.upcoming, ...entries] }
        activate(jumpNext(base))
        return
      }
      notify(t('Brak dostępnych podobnych utworów.', 'No similar playable tracks found.'))
    }
    if (reason === 'unavailable') setPlayerStatus('error')
    else if (reason === 'finish') {
      setPlayerStatus('ended')
      savePosition(0)
    }
  }

  function togglePlayback() {
    const live = stateRef.current.session
    if (active) { adapter.current?.pause(); return }
    if (!live.current) { void next('manual'); return }
    if (playerStatus === 'failed') {
      autoStart.current = true
      setSourceVersion(version => version + 1)
      setPlayerStatus('loading')
      return
    }
    if (playerStatus === 'error') {
      fails.current.clear()
      activate({ ...live, current: { ...live.current, id: crypto.randomUUID() } })
      return
    }
    if (!sourceOpen || !adapter.current) {
      autoStart.current = true
      setSourceOpen(true)
      setPlayerStatus('loading')
      return
    }
    if (playerStatus === 'ended') adapter.current.seek(0)
    adapter.current.play()
  }

  function onYouTubeTrack(id: string) {
    const live = stateRef.current.session
    if (live.current?.id === id) return
    const index = live.upcoming.findIndex(item => item.id === id)
    const previousIndex = live.history.findIndex(item => item.id === id)
    if (index < 0 && previousIndex < 0) return
    const next = index >= 0 ? { ...selectQueue(live, id), upcoming: live.upcoming.slice(index + 1) } : {
      ...live, current: live.history[previousIndex], position: 0,
      history: live.history.slice(0, previousIndex),
      upcoming: [...live.history.slice(previousIndex + 1), ...(live.current ? [live.current] : []), ...live.upcoming],
    }
    transition.current++
    restoredSession.current = false
    amendSession(() => next)
    trackTime(0)
    setDuration(info(next.current!.song)?.duration ?? 0)
  }

  function onPlayerStatus(value: SourceStatus) {
    if (stateRef.current.session.current?.song.source === 'soundcloud' && value !== 'playing') {
      listening.stop(value === 'ended' ? 'end' : undefined)
    }
    if (value === 'failed' && (playerStatus === 'loading' || playerStatus === 'ready') &&
        autoStart.current && !document.hidden) {
      const entryId = stateRef.current.session.current?.id
      if (entryId && reconnected.current !== entryId) {
        reconnected.current = entryId
        setSourceVersion(version => version + 1)
        setPlayerStatus('loading')
        return
      }
    }
    setPlayerStatus(value)
    if (value === 'playing') {
      reconnected.current = undefined
      fails.current.clear()
    }
    if (value === 'paused') savePosition(clock.current)
    if (value === 'ended') void next('finish')
    if (value === 'error') {
      const live = stateRef.current
      const entry = live.session.current
      if (!entry || fails.current.has(entry.id)) return
      fails.current.add(entry.id)
      notify(t('Utwór jest niedostępny w odtwarzaczu źródłowym.', 'The track is unavailable in the source player.'), true)
      if (live.settings.skip) void next('unavailable')
    }
  }

  const metadataBlocked = currentData?.status === 'unavailable'
  const youtubePending = current?.song.source === 'youtube' && !currentData
  function getYouTubeQueue(first: QueueEntry, remaining: QueueEntry[]) {
    if (first.song.source !== 'youtube') return []
    const queue = [first]
    if (session.repeat === 'one') return queue
    for (const entry of remaining) {
      const data = info(entry.song)
      if (entry.song.source !== 'youtube' || !data || data.status === 'unavailable') break
      queue.push(entry)
    }
    return queue
  }

  const following = active && session.repeat !== 'one' ? session.upcoming[0] : undefined
  const followingData = following ? info(following.song) : undefined
  const prepared = current && following && following.song.source !== current.song.source &&
    followingData?.status !== 'unavailable' && (following.song.source !== 'youtube' || followingData) ? following : undefined

  useEffect(() => {
    if (sourceOpen && metadataBlocked) onPlayerStatus('error')
  }, [sourceOpen, metadataBlocked, current?.id])
  const mediaControls = useRef({ togglePlayback, previous, next, seek })
  mediaControls.current = { togglePlayback, previous, next, seek }
  useEffect(() => {
    if (!('mediaSession' in navigator) || current?.song.source !== 'soundcloud' || !sourceOpen) return
    const media = navigator.mediaSession
    const register = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try { media.setActionHandler(action, handler) } catch { /* Optional operating-system integration. */ }
    }
    media.metadata = new MediaMetadata({
      title: currentData?.title ?? '', artist: currentData?.artist ?? '',
      artwork: currentData?.image ? [{ src: currentData.image }] : [],
    })
    register('play', () => adapter.current?.play())
    register('pause', () => adapter.current?.pause())
    register('nexttrack', () => void mediaControls.current.next('manual'))
    register('previoustrack', () => mediaControls.current.previous())
    register('seekto', detail => { if (typeof detail.seekTime === 'number') mediaControls.current.seek(detail.seekTime) })
    return () => {
      media.metadata = null
      ;(['play','pause','nexttrack','previoustrack','seekto'] as const).forEach(action => register(action, null))
    }
  }, [current?.id, current?.song.source, currentData, sourceOpen])
  useEffect(() => {
    if (!('mediaSession' in navigator) || current?.song.source !== 'soundcloud' || !sourceOpen) return
    const media = navigator.mediaSession
    media.playbackState = active ? 'playing' : 'paused'
    return () => { media.playbackState = 'none' }
  }, [current?.song.source, active, sourceOpen])

  async function refreshPlaylist(id: string, manual = false) {
    const list = stateRef.current.playlists.find(item => item.id === id)
    if (!list?.imports?.length || !soundHost.current || refreshRequests.current.has(id)) return
    const sources = list.imports.filter(source =>
      (caps.youtube || !source.url.startsWith('https://www.youtube.com/')) &&
      (manual || Date.now() - (lastChecks.current.get(id + source.url) ?? 0) >= playlistRefreshInterval),
    )
    if (!sources.length) {
      if (manual) notify(message(new ServiceError('youtubeConfig'), t), true)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    refreshRequests.current.set(id, controller)
    setRefreshing(ids => [...ids, id])
    let added = 0
    let failures = 0
    try {
      for (const source of sources) {
        if (signal.aborted) return
        lastChecks.current.set(id + source.url, Date.now())
        try {
          const result = await importSource(source.url, soundHost.current, caps, () => {}, signal, { known: new Set(source.seen) })
          if (signal.aborted) return
          const items = result.items.filter(item => item.metadata.status !== 'unavailable')
          publish(items)
          update(previous => {
            const before = previous.playlists.find(item => item.id === id)
            if (!before) return previous
            const after = appendPlaylistUpdates(before, source.url, items.map(item => item.song))
            if (after === before) return previous
            added += after.tracks.length - before.tracks.length
            return { ...previous, playlists: previous.playlists.map(item => item === before ? after : item) }
          })
        } catch { failures++ }
      }
      if (!signal.aborted && (manual || added)) {
        const summary = added ? t('Dodano nowe utwory: ', 'New tracks added: ') + added :
          t('Brak nowych utworów.', 'No new tracks.')
        notify(failures ? (added ? summary + '. ' : '') +
          t('Nie udało się sprawdzić wszystkich źródeł.', 'Some sources could not be checked.') : summary, failures > 0)
      }
    } finally {
      refreshRequests.current.delete(id)
      if (!signal.aborted) setRefreshing(ids => ids.filter(item => item !== id))
    }
  }

  const checkPlaylist = useRef(refreshPlaylist)
  checkPlaylist.current = refreshPlaylist
  useEffect(() => {
    if (page !== 'playlist' || !selected) return
    const check = () => { if (!document.hidden) void checkPlaylist.current(selected) }
    check()
    const timer = setInterval(check, playlistRefreshInterval)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [page, selected, caps])

  useEffect(() => () => {
    for (const request of refreshRequests.current.values()) request.abort()
  }, [])

  function savePlaylist(list: Playlist) {
    update(previous => ({
      ...previous,
      playlists: previous.playlists.some(item => item.id === list.id) ? previous.playlists.map(item => item.id === list.id ? list : item) :
        [...previous.playlists, list],
    }))
  }
  function modifyPlaylist(id: string, change: (value: Playlist) => Playlist) {
    update(previous => ({ ...previous, playlists: previous.playlists.map(list => list.id === id ? change(list) : list) }))
  }
  function setPlaylistVisibility(id: string, isPublic: boolean) {
    setVisibilityPending(id)
    modifyPlaylist(id, list => ({ ...list, isPublic }))
    setModal(undefined)
  }
  function changePlaylistVisibility(list: Playlist) {
    if (!accountId) { notify(t('Zaloguj się, aby opublikować playlistę.', 'Sign in to publish a playlist.'), true); return }
    if (list.isPublic) setPlaylistVisibility(list.id, false)
    else setModal({ type: 'publish', playlist: list })
  }
  function addImported(
    items: SongInfo[], destination: string | undefined, toQueue: boolean, keepDuplicates: boolean, playlistUrl?: string, name?: string,
  ) {
    publish(items)
    const incoming = items.map(item => makeEntry(item.song))
    if (!incoming.length) return 0
    if (toQueue) {
      const live = stateRef.current.session
      const keys = new Set(live.upcoming.map(entry => songKey(entry.song)))
      const newItems = deduplicate(incoming, keys, keepDuplicates)
      amendSession(old => ({ ...old, upcoming: [...old.upcoming, ...newItems.map(entry => ({ ...entry, manual: true }))] }))
      setOpen(true)
      return newItems.length
    }
    const list = stateRef.current.playlists.find(item => item.id === destination) ?? makePlaylist(name || t('Moja playlista','My playlist'))
    const added = deduplicate(incoming, new Set(list.tracks.map(entry => songKey(entry.song))), keepDuplicates)
    const updated = { ...list, tracks: [...list.tracks, ...added] }
    if (playlistUrl) lastChecks.current.set(list.id + playlistUrl, Date.now())
    savePlaylist(playlistUrl ? recordPlaylistImport(updated, playlistUrl, items.map(item => songKey(item.song))) : updated)
    go('playlist', list.id)
    return added.length
  }

  function transfer(song: Song, target: string, origin?: Playlist, entry?: Entry) {
    update(previous => ({
      ...previous,
      playlists: previous.playlists.map(list => {
        if (list.id === target) return { ...list, tracks: [...list.tracks, makeEntry(song)] }
        if (entry && list.id === origin?.id) return { ...list, tracks: list.tracks.filter(item => item.id !== entry.id) }
        return list
      }),
    }))
    setModal(undefined)
    notify(t('Zapisano w playliście.', 'Saved to playlist.'))
  }

  async function accountAction() {
    try {
      if (!cloud) throw new ServiceError('cloudConfig')
      if (accountId) {
        const { error } = await cloud.auth.signOut({ scope: 'local' })
        if (error) throw error
      } else {
        const { error } = await cloud.auth.signInWithOAuth({
          provider: 'google', options: { redirectTo: new URL('.', location.href).href },
        })
        if (error) throw error
      }
    } catch (error) { notify(message(error, t), true) }
  }
  async function deleteItem() {
    if (modal?.type !== 'delete') return
    const list = modal.playlist
    if (list) {
      update(previous => ({
        ...previous,
        playlists: previous.playlists.filter(item => item.id !== list.id),
        session: previous.session.playlistId === list.id ? { ...previous.session, playlistId: null } : previous.session,
      }))
      go('library')
    } else if (modal.local) {
      transition.current++
      adapter.current?.pause()
      setPlayerStatus('idle')
      setSourceOpen(false)
      setOpen(false)
      setExpanded(false)
      trackTime(0)
      setDuration(0)
      update(initial)
      metadataRef.current = {}
      setMetadata(metadataRef.current)
      forget('guest')
      go('home')
    } else if (accountId) {
      try {
        await cloudRequest('delete-account', { confirm: true })
        metadataRef.current = {}
        setMetadata(metadataRef.current)
        forget(accountId)
        await cloud?.auth.signOut({ scope: 'local' })
      } catch (error) { notify(message(error, t), true); return }
    }
    setModal(undefined)
  }

  function exportData() {
    const blob = new Blob([JSON.stringify({ version: 1, playlists: playlists.map(list => ({ ...list, isPublic: undefined })), settings }, null, 2)],
      { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'mixstream.json'; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function restoreData(file: File) {
    try {
      if (file.size > 16000000) throw new Error('size')
      const data = JSON.parse(await file.text())
      if (data.version !== 1 || !Array.isArray(data.playlists)) throw new Error('data')
      const imported = normalizeState(data)
      update(previous => ({
        ...previous, settings: imported.settings,
        playlists: [...previous.playlists, ...imported.playlists.map(list => ({
          ...list, id: crypto.randomUUID(), isPublic: undefined, tracks: list.tracks.map(entry => makeEntry(entry.song)),
        }))],
      }))
      notify(t('Zaimportowano playlisty i ustawienia.', 'Imported playlists and settings.'))
    } catch { notify(t('To nie jest poprawny plik eksportu MixStream.', 'This is not a valid MixStream export file.'), true) }
  }

  function primeListeningMetadata(songs: Song[], signal: AbortSignal) {
    if (soundHost.current) void refreshMetadata(songs, soundHost.current, caps, publish, signal).catch(() => undefined)
  }
  async function saveWrappedList(year: number, songs: Song[], cover: string) {
    if (!accountId || !songs.length) return
    const key = new TextEncoder().encode(`mixstream/wrapped/${accountId}/${year}`)
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', key))
    hash[6] = (hash[6] & 15) | 128
    hash[8] = (hash[8] & 63) | 128
    const hex = [...hash.slice(0, 16)].map(value => value.toString(16).padStart(2, '0')).join('')
    const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
    const existing = stateRef.current.playlists.find(item => item.id === id)
    if (!existing) {
      const title = t(`MixStream – Moje TOP 100 – ${year}`, `MixStream – My Top 100 – ${year}`)
      const list = { ...makePlaylist(title, '', cover), id, tracks: songs.map(makeEntry) }
      update(previous => previous.playlists.some(item => item.id === id) ? previous :
        { ...previous, playlists: [...previous.playlists, list] }, true)
      notify(t('Zapisano playlistę Wrapped.', 'Wrapped playlist saved.'))
    }
    go('playlist', id)
  }
  const listeningViewProps = {
    account: !!accountId, musicPlaying: active || playerStatus === 'loading', listening, playlists, t, locateSettings: () => go('settings'),
    info, prime: primeListeningMetadata, queue: (song: Song) => queueTrack(song),
    play: (song: Song) => {
      const list = { ...makePlaylist(''), tracks: [makeEntry(song)] }
      activate({ ...startPlaylist(stateRef.current.session, list), playlistId: null })
    },
    saveSong: (song: Song) => setModal({ type: 'transfer', song }),
    saveList: saveWrappedList,
  }
  const showWrappedBanner = !!(listening.preferences?.recording_since && listening.preferences.reminders) &&
    [0, 11].includes(new Date().getMonth())
  const openImport = (destination?: string, queue?: boolean) => setModal({ type: 'import', destination, queue })
  const toggleAuto = () => changeSetting('autoplay', !settings.autoplay)
  const playingLabel = playerStatus === 'failed' ? t('Spróbuj ponownie', 'Retry playback') :
    playerStatus === 'blocked' ? t('Wznów odtwarzanie', 'Resume playback') :
    active ? t('Wstrzymaj', 'Pause') : t('Odtwórz', 'Play')
  const effectiveVolume = settings.muted ? 0 : settings.volume
  const total = duration || currentData?.duration || 0
  const statusText = {
    local: t('Tryb lokalny', 'Local mode'), loading: t('Pobieranie danych', 'Loading account'),
    saving: t('Zapisywanie', 'Saving'), synced: t('Zsynchronizowano', 'Synced'),
    offline: t('Oczekuje na synchronizację', 'Waiting to sync'),
    conflict: t('Wczytano nowszy zapis z konta', 'Loaded newer account data'),
  }[status]

  const libraryCards = <div className="collection">
    {playlists.map(item => <button className="collection-card" key={item.id} onClick={() => go('playlist', item.id)}>
      <Cover image={item.cover || (item.tracks[0] && info(item.tracks[0].song)?.image)} />
      <strong>{item.name}</strong><small>{trackCount(item.tracks.length, settings.language)}</small>
    </button>)}
    <button className="collection-card new-card" onClick={() => setModal({ type: 'playlist' })}>
      <span className="blank-cover"><Plus size={27} /></span><strong>{t('Nowa playlista', 'New playlist')}</strong>
    </button>
  </div>

  return <div className={'shell' + (sourceOpen && current ? ' with-source' : '') + (open ? ' queue-open' : '') + (expanded ? ' expanded' : '')}>
    <aside className="sidebar">
      <button className="brand" onClick={() => go('home')}><span><Activity size={21} /></span>{APP_NAME}</button>
      <nav aria-label={t('Nawigacja', 'Navigation')}>
        <button className={page === 'home' ? 'selected' : ''} onClick={() => go('home')}><House size={18} /><span>{t('Strona główna', 'Home')}</span></button>
        <button className={page === 'library' ? 'selected' : ''} onClick={() => go('library')}><LibraryBig size={18} /><span>{t('Biblioteka', 'Library')}</span></button>
        <button className={page === 'history' ? 'selected' : ''} onClick={() => go('history')}><Clock3 size={18} /><span>{t('Ostatnio grane', 'Recently played')}</span></button>
        <button className={page === 'stats' ? 'selected' : ''} onClick={() => go('stats')}><BarChart3 size={18}/><span>{t('Statystyki', 'Stats')}</span></button>
        <button className={page === 'public' || page === 'public-playlist' ? 'selected' : ''} onClick={() => go('public')}>
          <Globe size={18} /><span>{publicPlaylistsTitle(t)}</span></button>
      </nav>
      <div className="sidebar-library">
        <div className="sidebar-heading"><h2>{t('Moje playlisty', 'My playlists')}</h2>
          <IconButton label={t('Nowa playlista', 'New playlist')} onClick={() => setModal({ type: 'playlist' })}><Plus size={17} /></IconButton>
        </div>
        {playlists.map(item => <button key={item.id} className={page === 'playlist' && selected === item.id ? 'selected' : ''}
          onClick={() => go('playlist', item.id)}><Music2 size={17} />{item.name}</button>)}
        {!playlists.length && <span className="sidebar-empty">{t('Tutaj znajdziesz swoje playlisty.', 'Your playlists appear here.')}</span>}
      </div>
      <button className={'settings-nav ' + (page === 'settings' ? 'selected' : '')} onClick={() => go('settings')}><Settings2 size={18} /><span>{t('Ustawienia', 'Settings')}</span></button>
    </aside>

    <header className="topbar">
      <div className="top-title"><span className="mobile-mark"><Activity size={18} /></span>{page === 'playlist' ? playlist?.name :
        page === 'public-playlist' ? publicPlaylist?.name ?? publicPlaylistsTitle(t) : page === 'public' ? publicPlaylistsTitle(t) :
        page === 'library' ? t('Biblioteka','Library') : page === 'history' ? t('Ostatnio grane','Recently played') :
        page === 'stats' ? t('Statystyki', 'Statistics') : page === 'settings' ? t('Ustawienia','Settings') : page === 'privacy' ? t('Prywatność','Privacy') : APP_NAME}</div>
      <div className="top-actions">
        <span className="sync-status" data-status={status}>{statusText}</span>
        <button className="button account" onClick={() => accountId ? go('settings') : void accountAction()}>
          <LockKeyhole size={15} />{accountId ? t('Konto','Account') : t('Zaloguj przez Google', 'Sign in with Google')}
        </button>
      </div>
    </header>

    <main ref={content} className="content">
      {page === 'stats' && <Suspense fallback={<p role="status">{t('Wczytywanie…', 'Loading…')}</p>}>
        <ListeningView {...listeningViewProps} mode="stats"/>
      </Suspense>}
      {page === 'home' && <>
        {showWrappedBanner && <button className="button subtle wrapped-banner" onClick={() => go('stats')}>
          <Sparkles size={17}/>{t('Odkryj swój MixStream Wrapped', 'Discover your MixStream Wrapped')}
        </button>}
        <section className="hero home-hero">
          <div className="artwork home-art" aria-hidden="true">
            <div className="art-grid"></div><div className="art-orbit orbit-1"></div><div className="art-orbit orbit-2"></div>
            <div className="art-orbit orbit-3"></div><div className="art-light"></div>
            <div className="art-wave">{[22, 38, 57, 78, 111, 143, 97, 132, 83, 106, 64, 46, 31].map((height, index) =>
              <i key={index} style={{ height }} />)}</div>
          </div>
          <div className="hero-copy">
            <div className="source-chips"><PlatformTag source="youtube" /><span>+</span><PlatformTag source="soundcloud" /></div>
            <h1>{t('Jedna kolejka.\nDwa źródła.', 'One queue.\nTwo sources.')}</h1>
            <p>{t('Połącz playlisty z YouTube i SoundCloud i słuchaj ich w dowolnej kolejności.',
              'Combine YouTube and SoundCloud playlists and listen in any order.')}</p>
            <div className="button-row home-actions">
              <button className="button primary" onClick={() => setModal({ type: 'playlist' })}>
                <Plus size={18} />{t('Stwórz playlistę', 'Create playlist')}</button>
              <button className="button subtle" onClick={() => openImport()}>
                <ArrowDownToLine size={18} />{t('Importuj z linku', 'Import from link')}</button>
            </div>
            <button type="button" className="button text home-download" aria-haspopup="dialog"
              onClick={() => setModal({ type: 'download' })}>
              <Download size={17} aria-hidden="true" />{t('Pobierz aplikację', 'Download app')}
            </button>
          </div>
        </section>
        <section className="collection-section"><div className="section-heading">
          <h2>{t('Moje playlisty','My playlists')}</h2>
          {playlists.length > 0 && <button className="button text" onClick={() => go('library')}>{t('Otwórz bibliotekę','Open library')}</button>}
        </div>{libraryCards}</section>
        <a className="privacy-link" href="?view=privacy" onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          go('privacy')
        }}>{t('Prywatność i warunki', 'Privacy and terms')}</a>
      </>}
      {page === 'library' && <section className="collection-section standalone">
        <div className="section-heading"><h1>{t('Moje playlisty','My playlists')}</h1>
          <button className="button primary" onClick={() => setModal({ type: 'playlist' })}><Plus size={17} />{t('Nowa playlista','New playlist')}</button>
        </div>{libraryCards}
      </section>}
      {page === 'playlist' && playlist && <PlaylistView playlist={playlist} t={t} search={search} setSearch={setSearch}
        activeEntry={current?.playlistEntryId} info={info}
        color={settings.language} play={id => playFrom(playlist, id)}
        shuffle={() => playFrom(playlist, undefined, true)} queueTrack={queueTrack}
        manage={{
          importList: () => openImport(playlist.id),
          refresh: () => void refreshPlaylist(playlist.id, true), refreshing: refreshing.includes(playlist.id),
          edit: () => setModal({ type: 'playlist', playlist }), removeList: () => setModal({ type: 'delete', playlist }),
          transfer: (entry, shouldMove) => setModal({ type: 'transfer', song: entry.song, playlist, entry, move: shouldMove }),
          removeTrack: id => modifyPlaylist(playlist.id, list => ({ ...list, tracks: list.tracks.filter(entry => entry.id !== id) })),
          reorder: (id, index) => modifyPlaylist(playlist.id, list => ({ ...list, tracks: move(list.tracks, id, index) })),
          changeVisibility: () => changePlaylistVisibility(playlist), visibilityPending: visibilityPending === playlist.id,
        }} />}
      {page === 'public' && <PublicCatalog t={t} language={settings.language} open={id => go('public-playlist', id)} />}
      {page === 'public-playlist' && <>
        <button className="button text public-back" onClick={() => go('public')}><ArrowLeft size={17} />{publicPlaylistsTitle(t)}</button>
        {publicPlaylist ? <PlaylistView playlist={publicPlaylist} t={t} search={search} setSearch={setSearch}
          activeEntry={current?.playlistEntryId} info={info} color={settings.language}
          play={id => playFrom(publicPlaylist, id)} shuffle={() => playFrom(publicPlaylist, undefined, true)} queueTrack={queueTrack} /> :
          <p className="muted" role="status">{publicDetails?.id === selected ?
            t('Ta playlista publiczna jest niedostępna.', 'This public playlist is unavailable.') :
            t('Wczytywanie playlisty…', 'Loading playlist…')}</p>}
      </>}
      {page === 'history' && <section className="standalone">
        <div className="section-heading"><h1>{t('Ostatnio grane','Recently played')}</h1></div>
        {!session.history.length && <p className="muted">{t('Historia tej sesji jest pusta.', 'This session has no history yet.')}</p>}
        <ol className="history-list">{session.history.slice().reverse().map(entry =>
          <li key={entry.id}><button className="queue-track" onClick={() => queueSelect(entry.id)}>
            <Cover image={info(entry.song)?.image} /><SongLabel song={entry.song} metadata={info(entry.song)} /><PlatformTag source={entry.song.source} />
          </button></li>)}</ol>
      </section>}
      {page === 'settings' && <section className="standalone settings-page">
        <h1>{t('Ustawienia', 'Settings')}</h1>
        <div className="settings-card"><h2>{t('Konto i synchronizacja', 'Account and sync')}</h2>
          <p className="muted">{email ?? (cloud ? t('Zaloguj się, aby zapisywać bibliotekę i kolejkę na koncie.', 'Sign in to sync your library and queue.') :
            t('Logowanie wymaga podłączenia Supabase.', 'Sign-in requires a Supabase connection.'))}</p>
          <div className="button-row">
            <button className="button subtle" disabled={!cloud} onClick={() => void accountAction()}>{email ? t('Wyloguj', 'Sign out') : t('Zaloguj przez Google', 'Sign in with Google')}</button>
            {accountId && (status === 'offline' || status === 'conflict') && <button className="button subtle" onClick={() => void reload()}>{t('Sprawdź zapis na koncie', 'Check account data')}</button>}
            {accountId && <button className="button danger" onClick={() => setModal({ type: 'delete' })}>{t('Usuń konto i dane','Delete account and data')}</button>}
            {!accountId && (playlists.length > 0 || current || session.upcoming.length > 0) &&
              <button className="button danger" onClick={() => setModal({ type: 'delete', local: true })}>{t('Usuń dane lokalne','Delete local data')}</button>}
          </div>
        </div>
        <div className="settings-card">
          <h2>{t('Wygląd i odtwarzanie','Appearance and playback')}</h2>
          <label className="setting-row">{t('Język','Language')}<select value={settings.language}
            onChange={event => changeSetting('language', event.target.value === 'en' ? 'en' : 'pl')}>
            <option value="pl">Polski</option><option value="en">English</option></select></label>
          <label className="setting-row">{t('Motyw','Theme')}<select value={settings.theme}
            onChange={event => changeSetting('theme', event.target.value === 'midnight' ? 'midnight' : 'dark')}>
            <option value="dark">{t('Grafitowy','Graphite')}</option><option value="midnight">{t('Głęboka czerń','Midnight')}</option></select></label>
          <label className="setting-row">{t('Głośność','Volume')}<input type="range" min="0" max="100" value={settings.volume}
            onChange={event => changeSetting('volume', Number(event.target.value), false)} /></label>
          <label className="setting-row">{t('Przygotuj ostatni utwór po otwarciu', 'Prepare last track on launch')}
            <input type="checkbox" checked={settings.restore} onChange={event => changeSetting('restore', event.target.checked)} /></label>
          <label className="setting-row">{t('Pomijaj niedostępne utwory', 'Skip unavailable tracks')}
            <input type="checkbox" checked={settings.skip} onChange={event => changeSetting('skip', event.target.checked)} /></label>
          <label className="setting-row">{t('Odtwarzaj podobne utwory', 'Play similar tracks')}
            <input type="checkbox" checked={settings.autoplay} disabled={!possibleRecommendation} onChange={toggleAuto} /></label>
          {possibleRecommendation && <small className="muted">{t('Na podstawie podobnych utworów SoundCloud lub wyszukiwania wykonawcy w YouTube.',
            'Uses related SoundCloud tracks or artist search on YouTube.')}</small>}
        </div>
        <Suspense fallback={null}><ListeningView {...listeningViewProps} mode="privacy"/></Suspense>
        <div className="settings-card"><h2>{t('Kopia danych', 'Data backup')}</h2>
          <div className="button-row">
            <button className="button subtle" onClick={exportData}><ArrowDownToLine size={16} />{t('Eksportuj JSON','Export JSON')}</button>
            <label className="button subtle file-button"><Upload size={15} />{t('Importuj JSON','Import JSON')}
              <input aria-label={t('Importuj JSON','Import JSON')} type="file" accept=".json,application/json" onChange={event => {
                const file = event.target.files?.[0]
                if (file) void restoreData(file)
                event.target.value = ''
              }} /></label>
          </div>
        </div>
        <button className="button text" onClick={() => go('privacy')}><CircleHelp size={17} />{t('Prywatność i warunki', 'Privacy and terms')}</button>
      </section>}
      {page === 'privacy' && <section className="standalone privacy">
        <button className="button text" onClick={() => go('settings')}><ArrowLeft size={17} />{t('Ustawienia','Settings')}</button>
        <h1>{t('Prywatność i warunki','Privacy and terms')}</h1>
        <p>{t('MixStream korzysta z YouTube API Services oraz oficjalnych odtwarzaczy YouTube i SoundCloud. Osadzone odtwarzacze mogą przesyłać informacje o połączeniu i odtwarzaniu do tych usług.',
          'MixStream uses YouTube API Services and the official YouTube and SoundCloud players. Embedded players may send connection and playback data to these providers.')}</p>
        <p>{t('Dane konta obejmują profil logowania oraz Twoje playlisty, kolejkę, historię sesji i ustawienia. Możesz usunąć konto MixStream i jego dane w ustawieniach. Dane zapisane przez YouTube lub SoundCloud podlegają zasadom tych usług.',
          'Account data includes sign-in profile information, your playlists, queue, session history and settings. Delete your MixStream account and its data in Settings. Data held by YouTube or SoundCloud is governed by those services.')}</p>
        <ul><li><a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube — {t('warunki korzystania','Terms of Service')}</a></li>
          <li><a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google — {t('polityka prywatności','Privacy Policy')}</a></li>
          <li><a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google — {t('zarządzaj dostępem aplikacji','Manage app access')}</a></li>
          <li><a href="https://soundcloud.com/pages/privacy" target="_blank" rel="noreferrer">SoundCloud — {t('polityka prywatności','Privacy Policy')}</a></li></ul>
      </section>}
    </main>

    <aside className="right-rail" aria-label={t('Odtwarzacz i kolejka','Player and queue')}>
      <div className="now-card">
        <div className="now-heading"><h2>{t('Teraz odtwarzane','Now playing')}</h2><Activity size={17} /></div>
        {current && sourceOpen && !youtubePending && !metadataBlocked && playerStatus !== 'failed' ?
          (['soundcloud', 'youtube'] as const).map(source => {
            const isCurrent = current.song.source === source
            const entry = isCurrent ? current : prepared?.song.source === source ? prepared : undefined
            if (!entry) return null
            return <div key={source} hidden={!isCurrent}>
              <SourcePlayer key={sourceVersion} entry={entry} active={isCurrent} start={isCurrent ? session.position : 0}
                restored={isCurrent && restoredSession.current}
                auto={isCurrent && autoStart.current} volume={effectiveVolume}
                youtubeQueue={getYouTubeQueue(entry, isCurrent ? session.upcoming : session.upcoming.slice(1))}
                onYouTubeTrack={onYouTubeTrack} adapter={adapter} onStatus={onPlayerStatus} onTime={trackTime}
                onSeek={savePosition} onInfo={item => publish([item])}
                onSoundProgress={(entryId, seconds, duration) => listening.progress(stateRef.current.session, entryId, seconds, duration)}
                onSoundDiscontinuity={listening.breakSpan} />
            </div>
          }) : <Cover className="now-cover" image={currentData?.image} />}
        {current && <div className={'now-meta' + (playerStatus === 'failed' || playerStatus === 'blocked' ? ' show-playback-status' : '')}>
          <SongLabel song={current.song} metadata={currentData} />
          <div className="now-links"><PlatformTag source={current.song.source} />
            <a href={current.song.url} target="_blank" rel="noopener noreferrer" title={t('Otwórz oryginał','Open original')}
              aria-label={t('Otwórz oryginał','Open original')}><ExternalLink size={16} /></a>
          </div>
          {youtubePending && playerStatus !== 'failed' && <p className="muted">{caps.youtube || current.song.publicPlaylist ?
            t('Pobieranie danych YouTube…','Loading YouTube data…') :
            t('Wymaga połączonego YouTube Data API.', 'Requires a connected YouTube Data API.')}</p>}
          {currentData?.status === 'preview' && <p className="muted">{t('Dostępny jest fragment utworu.','A preview of this track is available.')}</p>}
          {(playerStatus === 'blocked' || !sourceOpen) && <button className="button primary resume" onClick={togglePlayback}><Play size={16} />
            {t('Wznów odtwarzanie','Resume playback')}</button>}
          {playerStatus === 'failed' && <>
            <p className="muted" role="status">{t('Nie udało się połączyć z odtwarzaczem YouTube.', 'Could not connect to the YouTube player.')}</p>
            <button className="button primary resume" onClick={togglePlayback}><RefreshCw size={16} />{playingLabel}</button>
          </>}
          {playerStatus === 'error' && <p className="muted">{t('Odtwarzanie niedostępne.','Playback unavailable.')}</p>}
        </div>}
        {!current && <div className="now-meta"><strong>{t('Nic nie gra','Nothing playing')}</strong>
          <p className="muted">{t('Wybierz utwór lub rozpocznij odtwarzanie playlisty.','Select a track or start a playlist.')}</p></div>}
      </div>
      {open ? <QueuePanel t={t} close={() => setOpen(false)}
        clear={() => {
          transition.current++
          amendSession(old => ({ ...old, upcoming: [], cleared: true }))
          notify(t('Wyczyszczono nadchodzące utwory.','Upcoming tracks cleared.'))
        }}
        history={session.history} current={current} upcoming={session.upcoming} info={info} activate={queueSelect}
        reorder={(id, index) => amendSession(old => ({ ...old, upcoming: move(old.upcoming, id, index) }))}
        remove={id => amendSession(old => ({ ...old, upcoming: old.upcoming.filter(entry => entry.id !== id) }))}
        playNext={id => amendSession(old => ({ ...old, upcoming: move(old.upcoming, id, 0) }))}
        saveSong={song => setModal({ type: 'transfer', song })}
        add={() => openImport(undefined, true)} auto={settings.autoplay} supports={possibleRecommendation} toggleAuto={toggleAuto} /> :
        <section className="queue-peek"><div className="now-heading"><h2>{t('Następne w kolejce','Up next')}</h2>
          <IconButton label={t('Otwórz kolejkę','Open queue')} onClick={() => setOpen(true)}><PanelRightOpen size={17} /></IconButton>
        </div>
          {session.upcoming.slice(0,3).map(entry => <button className="queue-track" key={entry.id} onClick={() => queueSelect(entry.id)}>
            <Cover image={info(entry.song)?.image} /><SongLabel song={entry.song} metadata={info(entry.song)} />
          </button>)}
          {!session.upcoming.length && <p className="muted">{t('Kolejka jest pusta.','Your queue is empty.')}</p>}
        </section>}
    </aside>

    <footer className="player" aria-label={t('Sterowanie odtwarzaniem','Playback controls')}>
      <button className="player-song" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
        aria-label={t('Rozwiń odtwarzacz','Expand player')}>
        <Cover image={currentData?.image} />
        {current ? <SongLabel song={current.song} metadata={currentData} /> :
          <span className="song-label"><strong>{t('Nic nie gra','Nothing playing')}</strong><small>{APP_NAME}</small></span>}
      </button>
      <div className="player-main">
        <div className="player-buttons">
          <IconButton label={t('Losowo','Shuffle')} active={session.shuffle} pressed={session.shuffle} onClick={() =>
            amendSession(old => setShuffle(old, stateRef.current.playlists.find(list => list.id === old.playlistId) ??
              (publicPlaylist?.id === old.playlistId ? publicPlaylist : undefined)))}><Shuffle size={18} /></IconButton>
          <IconButton label={t('Poprzedni utwór','Previous track')} disabled={!current} onClick={previous}><SkipBack size={20} fill="currentColor" /></IconButton>
          <IconButton label={playingLabel} disabled={!current && !session.upcoming.length} onClick={togglePlayback} className="main-play">
            {active ? <Pause size={21} fill="currentColor" /> : <Play size={21} fill="currentColor" />}</IconButton>
          <IconButton label={t('Następny utwór','Next track')} disabled={!session.upcoming.length && (session.repeat !== 'all' || !session.playlistId)}
            onClick={() => void next('manual')}><SkipForward size={20} fill="currentColor" /></IconButton>
          <IconButton label={session.repeat === 'off' ? t('Powtarzanie wyłączone','Repeat off') :
            session.repeat === 'all' ? t('Powtarzaj playlistę','Repeat playlist') : t('Powtarzaj utwór','Repeat track')}
            active={session.repeat !== 'off'} onClick={() => amendSession(old => ({
              ...old, repeat: old.repeat === 'off' ? 'all' : old.repeat === 'all' ? 'one' : 'off',
            }))}>{session.repeat === 'one' ? <Repeat1 size={19} /> : <Repeat size={19} />}</IconButton>
        </div>
        <div className="timeline"><time>{formatTime(position)}</time><input type="range" min="0" max={total || 1} step="0.1"
          aria-label={t('Pozycja odtwarzania','Playback position')} value={Math.min(position, total || 1)}
          disabled={!total || !sourceOpen} onChange={event => seek(Number(event.target.value))}
          style={{ '--percent': (total ? Math.min(100, position / total * 100) : 0) + '%' } as React.CSSProperties} />
          <time>{formatTime(total)}</time>
        </div>
      </div>
      <div className="player-options">
        <IconButton label={t('Podobne utwory','Similar tracks')} active={settings.autoplay}
          pressed={settings.autoplay} disabled={!possibleRecommendation} onClick={toggleAuto}><WandSparkles size={17} /></IconButton>
        <div className="volume"><IconButton label={settings.muted ? t('Włącz dźwięk','Unmute') : t('Wycisz','Mute')}
          onClick={() => changeSetting('muted', !settings.muted)}>{effectiveVolume ? <Volume2 size={19} /> : <VolumeX size={19} />}</IconButton>
          <input type="range" aria-label={t('Głośność odtwarzacza','Player volume')} min="0" max="100" value={effectiveVolume}
            onChange={event => update(previous => ({
              ...previous, settings: { ...previous.settings, muted: false, volume: Number(event.target.value) },
            }), false)} style={{ '--percent': effectiveVolume + '%' } as React.CSSProperties} />
        </div>
        <IconButton label={t('Kolejka odtwarzania','Playback queue')} expanded={open} active={open} onClick={() => setOpen(!open)}><ListMusic size={22} /></IconButton>
      </div>
    </footer>

    <div className="metadata-probe" ref={soundHost} aria-hidden="true" inert />
    {notice && <div role={errorNotice ? 'alert' : 'status'} className={'toast ' + (errorNotice ? 'error' : '')}>{notice}</div>}
    {modal?.type === 'playlist' && <PlaylistDialog t={t} playlist={modal.playlist} playlists={playlists}
      defaultCover={modal.playlist?.tracks[0] && info(modal.playlist.tracks[0].song)?.image} close={() => setModal(undefined)}
      save={(name, description, cover) => {
        const list = { ...(modal.playlist ?? makePlaylist(name)), name, description, cover }
        savePlaylist(list); go('playlist',list.id); setModal(undefined)
      }} />}
    {modal?.type === 'import' && <ImportDialog caps={caps} t={t} destination={modal.destination} queue={modal.queue} close={() => setModal(undefined)}
      openSpotify={modal.queue ? undefined : initialLink => setModal({ type: 'spotify-import', destination: modal.destination, initialLink })}
      apply={(items, keep, url) => addImported(items, modal.destination, !!modal.queue, keep, url)} />}
    {modal?.type === 'spotify-import' && <SpotifyImportDialog t={t} initialLink={modal.initialLink} available={caps.youtube}
      close={() => setModal(undefined)} message={failure => message(failure, t)}
      apply={(items, name, keep) => addImported(items, modal.destination, false, keep, undefined, name)} />}
    {modal?.type === 'download' && <Dialog t={t} close={() => setModal(undefined)}
      title={t('Pobierz aplikację MixStream', 'Download the MixStream app')}>
      <div className="app-download-options">
        <a className="button subtle app-download-option"
          href={appReleaseDownloads + 'windows-preview-1.0.7/MixStream-Windows-Setup-1.0.7.exe'}>
          <Monitor size={21} aria-hidden="true" />
          <span><strong>Windows</strong><small>{t('Windows 10 i 11 · 64-bit', 'Windows 10 and 11 · 64-bit')}</small></span>
          <Download size={17} aria-hidden="true" />
        </a>
        <a className="button subtle app-download-option"
          href={appReleaseDownloads + 'android-1.0.7/MixStream-Android-1.0.7.apk'}>
          <Smartphone size={21} aria-hidden="true" />
          <span><strong>Android</strong><small>Android 7+ · APK</small></span>
          <Download size={17} aria-hidden="true" />
        </a>
      </div>
    </Dialog>}
    {modal?.type === 'transfer' && <TransferDialog t={t} song={modal.song} info={info(modal.song)}
      lists={playlists.filter(list => !modal.move || list.id !== modal.playlist?.id)} close={() => setModal(undefined)}
      move={modal.move} submit={id => transfer(modal.song, id, modal.playlist, modal.move ? modal.entry : undefined)} />}
    {modal?.type === 'publish' && <Dialog t={t} close={() => setModal(undefined)}
      title={t('Opublikować playlistę?', 'Publish this playlist?')}>
      <p>{t('Każdy będzie mógł zobaczyć nazwę, opis, okładkę i utwory tej playlisty oraz ją odtworzyć.',
        'Anyone will be able to see the name, description, cover and tracks of this playlist and play it.')}</p>
      <div className="dialog-actions">
        <button className="button subtle" onClick={() => setModal(undefined)}>{t('Anuluj', 'Cancel')}</button>
        <button className="button primary" onClick={() => setPlaylistVisibility(modal.playlist.id, true)}>
          {t('Opublikuj', 'Publish')}</button>
      </div>
    </Dialog>}
    {modal?.type === 'delete' && <Dialog t={t} title={modal.playlist ? t('Usuń playlistę','Delete playlist') : modal.local ? t('Usuń dane lokalne','Delete local data') : t('Usuń konto','Delete account')}
      close={() => setModal(undefined)}>
      <p>{modal.playlist ? t('Usunąć playlistę „','Delete playlist “') + modal.playlist.name + '”?'
        : modal.local ? t('Usunąć playlisty, kolejkę i ustawienia zapisane w tej przeglądarce?',
          'Delete playlists, queue and settings saved in this browser?')
        : t('Trwale usunąć konto MixStream, playlisty, kolejkę i ustawienia?',
          'Permanently delete your MixStream account, playlists, queue and settings?')}</p>
      <div className="dialog-actions"><button className="button subtle" onClick={() => setModal(undefined)}>{t('Anuluj','Cancel')}</button>
        <button className="button danger" onClick={() => void deleteItem()}>{t('Usuń','Delete')}</button></div>
    </Dialog>}
  </div>
}

function deduplicate(entries: Entry[], keys: Set<string>, keep: boolean) {
  if (keep) return entries
  return entries.filter(entry => {
    const key = songKey(entry.song)
    if (keys.has(key)) return false
    keys.add(key)
    return true
  })
}

function trackCount(value: number, language: Settings['language']) {
  return value + ' ' + new Intl.PluralRules(language).select(value).replace(/^(one|few|many|other)$/, key =>
    language === 'en' ? key === 'one' ? 'track' : 'tracks' : key === 'one' ? 'utwór' : key === 'few' ? 'utwory' : 'utworów')
}

function PublicCatalog({ t, language, open }: { t: Translate; language: Settings['language']; open(id: string): void }) {
  const [cards, setCards] = useState<PublicPlaylistCard[]>([])
  const [request, setRequest] = useState({ offset: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(false)
    void fetchPublicPlaylists(request.offset, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setCards(previous => [...previous, ...result.filter(row => !previous.some(item => item.id === row.id))])
      setHasMore(result.length === publicPlaylistPageSize)
      setLoading(false)
    }, () => {
      if (controller.signal.aborted) return
      setError(true)
      setLoading(false)
    })
    return () => controller.abort()
  }, [request])
  return <section className="collection-section standalone">
    <div className="section-heading"><h1>{publicPlaylistsTitle(t)}</h1></div>
    {!loading && !error && !cards.length && <p className="muted">{t('Nie ma jeszcze publicznych playlist.', 'There are no public playlists yet.')}</p>}
    {cards.length > 0 && <div className="collection">
      {cards.map(card => <button className="collection-card" key={card.id} onClick={() => open(card.id)}>
        <Cover image={card.cover} /><strong>{card.name}</strong><small>{trackCount(card.track_count, language)}</small>
      </button>)}
    </div>}
    {loading && <p className="muted" role="status">{t('Wczytywanie publicznych playlist…', 'Loading public playlists…')}</p>}
    {error && <div className="button-row public-catalog-actions">
      <p className="muted" role="alert">{t('Nie udało się wczytać playlist.', 'Could not load playlists.')}</p>
      <button className="button subtle" onClick={() => setRequest({ ...request })}>{t('Spróbuj ponownie', 'Retry')}</button>
    </div>}
    {hasMore && !loading && !error && <button className="button subtle public-catalog-actions"
      onClick={() => setRequest({ offset: request.offset + publicPlaylistPageSize })}>{t('Pokaż więcej', 'Show more')}</button>}
  </section>
}

type PlaylistActions = {
  importList(): void; refresh(): void; refreshing: boolean; edit(): void; removeList(): void
  transfer(entry: Entry, move?: boolean): void; removeTrack(id: string): void; reorder(id: string, index: number): void
  changeVisibility(): void; visibilityPending: boolean
}

function PlaylistView({ playlist, t, search, setSearch, activeEntry, info, color, play, shuffle, queueTrack, manage }: {
  playlist: Playlist; t: Translate; search: string; setSearch(value: string): void; activeEntry?: string
  info(song: Song): Metadata | undefined; color: Settings['language']; play(id?: string): void; shuffle(): void
  queueTrack(song: Song, next?: boolean): void; manage?: PlaylistActions
}) {
  const total = playlist.tracks.reduce((acc, entry) => acc + (info(entry.song)?.duration ?? 0), 0)
  const group = 'application/x-mixstream-playlist'
  const query = search.trim().toLocaleLowerCase()
  const tracks = playlist.tracks.map((entry, index) => ({ entry, index, data: info(entry.song) }))
    .filter(({ entry, data }) => !query || [data?.title, data?.artist, entry.song.url, entry.song.source].some(
      value => value?.toLocaleLowerCase().includes(query),
    ))
  return <>
    <section className="hero playlist-hero">
      <Cover className="playlist-cover" image={playlist.cover || (playlist.tracks[0] && info(playlist.tracks[0].song)?.image)} />
      <div className="hero-copy">
        <h1>{playlist.name}</h1>
        {playlist.description && <p>{playlist.description}</p>}
        <p>{trackCount(playlist.tracks.length, color)} {total > 0 && <span>· {formatTime(total)}</span>}</p>
        <div className="button-row">
          <button className="button primary" disabled={!playlist.tracks.length} onClick={() => play()}><Play size={17} fill="currentColor" />{t('Odtwórz','Play')}</button>
          <button className="button subtle" disabled={!playlist.tracks.length} onClick={shuffle}><Shuffle size={17} />{t('Losowo','Shuffle')}</button>
          {manage && <>
            <button type="button" className="button subtle playlist-visibility" onClick={manage.changeVisibility}>
              {playlist.isPublic ? <LockKeyhole size={16} /> : <Globe size={16} />}
              {playlist.isPublic ? t('Ustaw jako prywatną', 'Make private') : t('Ustaw jako publiczną', 'Make public')}
            </button>
            {!!playlist.imports?.length && <IconButton
              label={manage.refreshing ? t('Sprawdzam źródła', 'Checking sources') : t('Odśwież ze źródeł', 'Refresh from sources')}
              disabled={manage.refreshing} onClick={manage.refresh}><RefreshCw size={17} /></IconButton>}
            <Menu label={t('Opcje playlisty','Playlist options')} align="left" items={[
              { label: t('Edytuj playlistę','Edit playlist'), action: manage.edit, icon: <Pencil size={16} /> },
              { label: t('Usuń playlistę','Delete playlist'), action: manage.removeList, icon: <Trash2 size={16} /> },
            ]} />
          </>}
        </div>
        {manage?.visibilityPending && <p className="muted" role="status">
          {t('Zmiana widoczności oczekuje na synchronizację.', 'The visibility change is waiting to sync.')}</p>}
      </div>
    </section>
    <div className="track-tools">
      <label className="search"><Search size={17} /><input type="search" aria-label={t('Szukaj utworów','Search tracks')}
        placeholder={t('Szukaj utworów…','Search tracks…')} value={search} onChange={event => setSearch(event.target.value)} /></label>
      {manage && <button className="button subtle" onClick={manage.importList}><Plus size={17} />{t('Importuj','Import')}</button>}
    </div>
    {tracks.length ? <>
      <div className="track-columns" aria-hidden="true"><span>#</span><span>{t('Utwór','Track')}</span><span>{t('Źródło','Source')}</span><Clock3 size={15} /><span /></div>
      <ol className="track-list">{tracks.map(({ entry, index, data }) =>
        <li key={entry.id} className={'track-row ' + (activeEntry === entry.id ? 'current' : '')}
          data-reorder-group={group} data-reorder-index={index}>
          <div className="index"><span>{index + 1}</span>{manage && <DragHandle group={group} onMove={to => manage.reorder(entry.id, to)}
            label={t('Przeciągnij, aby zmienić kolejność','Drag to reorder')} />}</div>
          <button className="track-title" aria-current={activeEntry === entry.id ? 'true' : undefined} onClick={() => play(entry.id)}>
            <Cover image={data?.image} /><SongLabel song={entry.song} metadata={data} />
          </button>
          <PlatformTag source={entry.song.source} />
          <span className="duration">{data?.duration ? formatTime(data.duration) : '–'}</span>
          <Menu label={t('Opcje utworu','Track options')} items={[
            { label: t('Odtwórz jako następny','Play next'), action: () => queueTrack(entry.song, true), icon: <ListEnd size={16} /> },
            { label: t('Dodaj do kolejki','Add to queue'), action: () => queueTrack(entry.song), icon: <ListPlus size={16} /> },
            ...(manage ? [
              { label: t('Przesuń wyżej','Move up'), action: () => manage.reorder(entry.id,index - 1), disabled: index === 0, icon: <ChevronUp size={16} /> },
              { label: t('Przesuń niżej','Move down'), action: () => manage.reorder(entry.id,index + 1), disabled: index === playlist.tracks.length - 1, icon: <ChevronDown size={16} /> },
              { label: t('Kopiuj do playlisty','Copy to playlist'), action: () => manage.transfer(entry), icon: <ListPlus size={16} /> },
              { label: t('Przenieś do playlisty','Move to playlist'), action: () => manage.transfer(entry, true), icon: <ListMusic size={16} /> },
              { label: t('Usuń z playlisty','Remove from playlist'), action: () => manage.removeTrack(entry.id), icon: <Trash2 size={16} /> },
            ] : []),
          ]} />
        </li>)}
      </ol>
    </> : <div className="empty-list"><Headphones size={27} />
      <p>{query ? t('Brak pasujących utworów.', 'No matching tracks.') : manage ?
        t('Zaimportuj playlistę lub dodaj utwór z linku.', 'Import a playlist or add a track from a link.') :
        t('Ta playlista jest pusta.', 'This playlist is empty.')}</p>
    </div>}
  </>
}

function importedCoverOptions(playlists: Playlist[]) {
  const options = new Map<string, { name: string; platform: string; detail: string }>()
  for (const list of playlists) {
    const add = (url: string, confirmed = false) => {
      const link = playlistSource(url, confirmed)
      const source = link && parseSource(link)
      if (!link || !source || options.has(link)) return
      const isYouTube = source.source === 'youtube'
      const detail = isYouTube ? source.id.slice(-8) : new URL(link).pathname.split('/').at(-1)?.replaceAll('-', ' ') ?? ''
      options.set(link, { name: list.name, platform: isYouTube ? 'YouTube' : 'SoundCloud', detail })
    }
    for (const source of list.imports ?? []) add(source.url, true)
    for (const entry of list.tracks) if (entry.song.origin) add(entry.song.origin)
  }
  return [...options]
}

function PlaylistDialog({ t, playlist, playlists, defaultCover, close, save }: {
  t: Translate; playlist?: Playlist; playlists: Playlist[]; defaultCover?: string
  close(): void; save(name: string, desc: string, cover: string): void
}) {
  const [name, setName] = useState(playlist?.name ?? '')
  const [description, setDescription] = useState(playlist?.description ?? '')
  const [cover, setCover] = useState(playlist?.cover ?? '')
  const [busy, setBusy] = useState(false)
  const [coverError, setCoverError] = useState('')
  const [coverNote, setCoverNote] = useState('')
  const pending = useRef<AbortController | null>(null)
  const sources = useMemo(() => importedCoverOptions(playlists), [playlists])
  const sourceLink = playlistSource(cover)
  const preview = (sourceLink ? '' : playlistCover(cover)) || defaultCover
  useEffect(() => () => pending.current?.abort(), [])

  function chooseCover(value: string) {
    setCover(value)
    setCoverError('')
    setCoverNote('')
  }

  async function loadSourceCover(url: string) {
    if (!url || busy) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true); setCoverError(''); setCoverNote('')
    try {
      const result = await getPlaylistCover(url, controller.signal)
      if (!controller.signal.aborted) {
        setCover(result.image)
        if (result.thumbnail) setCoverNote(t('YouTube udostępnił miniaturę odtwarzacza.', 'YouTube provided its embedded player thumbnail.'))
      }
    } catch {
      if (!controller.signal.aborted) setCoverError(t('Nie udało się pobrać okładki tej playlisty.', 'Could not load the cover for this playlist.'))
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }

  async function upload(file?: File) {
    if (!file || busy) return
    setBusy(true); setCoverError(''); setCoverNote('')
    try { setCover(await encodePlaylistCover(file)) }
    catch { setCoverError(t('Wybierz poprawny obraz, np. JPG, PNG lub WebP, do 20 MB.',
      'Choose a valid image, such as JPG, PNG or WebP, up to 20 MB.')) }
    finally { setBusy(false) }
  }

  return <Dialog t={t} close={close} title={playlist ? t('Edytuj playlistę','Edit playlist') : t('Nowa playlista','New playlist')}>
    <form onSubmit={event => {
      event.preventDefault()
      if (name.trim() && !busy && !sourceLink) save(name.trim(), description.trim(), playlistCover(cover))
    }}>
      <label>{t('Nazwa','Name')}<input autoFocus required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>{t('Opis','Description')}<textarea maxLength={1200} value={description} onChange={event => setDescription(event.target.value)} /></label>
      <fieldset className="cover-editor">
        <legend>{t('Okładka playlisty', 'Playlist cover')}</legend>
        <div className="cover-editor-upload">
          <Cover className="cover-preview" image={preview} />
          <div className="cover-editor-file">
            <label className="button subtle file-button"><Upload size={15} />{t('Wgraj własną okładkę', 'Upload your own cover')}
              <input type="file" accept="image/*" disabled={busy} onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                void upload(file)
              }} />
            </label>
            {cover && <button className="button subtle" disabled={busy} type="button" onClick={() => chooseCover('')}>
              {t('Przywróć domyślną', 'Restore default')}</button>}
          </div>
        </div>
        {sources.length > 0 && <label>{t('Okładka z zaimportowanej playlisty', 'Cover from an imported playlist')}
          <select value="" disabled={busy} onChange={event => void loadSourceCover(event.target.value)}>
            <option value="">{t('Wybierz playlistę źródłową', 'Choose a source playlist')}</option>
            {sources.map(([url, { name, platform, detail }]) =>
              <option key={url} value={url}>{name} · {platform}{detail && ' · ' + detail}</option>)}
          </select>
        </label>}
        <label>{t('Adres obrazu lub playlisty (HTTPS)', 'Image or playlist URL (HTTPS)')}
          <input type="url" pattern="https://.+" disabled={busy} value={cover.startsWith('data:') ? '' : cover}
            onChange={event => chooseCover(event.target.value)} />
        </label>
        {sourceLink && <button className="button subtle" type="button" disabled={busy} onClick={() => void loadSourceCover(sourceLink)}>
          {t('Pobierz okładkę', 'Get cover')}</button>}
        {busy && <p role="status" className="muted">{t('Wczytywanie okładki…', 'Loading cover…')}</p>}
        {coverNote && <p className="muted" role="status">{coverNote}</p>}
        {coverError && <p className="form-error" role="alert">{coverError}</p>}
      </fieldset>
      <div className="dialog-actions"><button type="button" className="button subtle" onClick={close}>{t('Anuluj','Cancel')}</button>
        <button className="button primary" disabled={!name.trim() || busy || !!sourceLink}>{t('Zapisz','Save')}</button></div>
    </form>
  </Dialog>
}

function ImportDialog({ t, close, caps, destination, queue, openSpotify, apply }: {
  t: Translate; close(): void; caps: Capabilities; destination?: string; queue?: boolean; openSpotify?(url?: string): void
  apply(items: SongInfo[], keep: boolean, playlistUrl?: string): number
}) {
  const [link, setLink] = useState('')
  const [keep, setKeep] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ loaded: number; total?: number }>({ loaded: 0 })
  const [success, setSuccess] = useState('')
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (openSpotify && spotifyUrl(link)) { openSpotify(link); return }
    const task = new AbortController()
    controller.current = task
    setBusy(true); setError(''); setSuccess(''); setProgress({ loaded: 0 })
    try {
      const result = await importSource(link, host.current!, caps, (loaded, total) => setProgress({ loaded, total }), task.signal)
      if (task.signal.aborted) return
      const playable = result.items.filter(item => item.metadata.status !== 'unavailable')
      const added = apply(playable, keep, result.playlistUrl)
      const skipped = result.skipped + result.items.length - playable.length
      setSuccess(t('Dodano: ', 'Added: ') + added + '. ' +
        t('Duplikaty pominięte: ', 'Duplicates skipped: ') + (playable.length - added) + '. ' +
        t('Niedostępne lub pominięte przez źródło: ', 'Unavailable or omitted by the source: ') + skipped + '.' +
        (result.widget && skipped ? t(' Pełną listę może zwrócić SoundCloud API.', ' SoundCloud API may return a complete list.') : ''))
      setLink('')
    } catch (failure) {
      if (!task.signal.aborted) setError(message(failure, t))
    } finally { if (!task.signal.aborted) setBusy(false) }
  }
  return <Dialog close={close} t={t} title={queue ? t('Dodaj do kolejki', 'Add to queue') : t('Importuj playlistę lub utwór','Import a playlist or track')}>
    <form onSubmit={submit}>
      <p className="muted">{queue ? t('Utwory trafią na koniec kolejki.', 'Tracks will be appended to the queue.') :
        destination ? t('Utwory dopiszemy do otwartej playlisty.', 'Tracks will be appended to the open playlist.') :
          t('Utwory zapiszemy w nowej playliście.', 'Tracks will be saved in a new playlist.')}</p>
      <label>{t('Link do YouTube lub SoundCloud','YouTube or SoundCloud link')}
        <input autoFocus type="url" required placeholder="https://…" value={link} disabled={busy}
          onChange={event => setLink(event.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={keep} disabled={busy} onChange={event => setKeep(event.target.checked)} />
        {t('Zachowaj duplikaty','Keep duplicates')}</label>
      {openSpotify && <button className="button subtle" type="button" disabled={busy}
        onClick={() => openSpotify(spotifyUrl(link) ? link : undefined)}>{t('Importuj ze Spotify', 'Import from Spotify')}</button>}
      <div ref={host} className="import-widget" />
      {busy && <div role="status" className="import-progress"><progress value={progress.total ? progress.loaded : undefined} max={progress.total} />
        {progress.loaded ? t('Sprawdzono: ','Checked: ') + progress.loaded + (progress.total ? ' / ' + progress.total : '') :
          t('Pobieranie listy…','Fetching tracks…')}</div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {success && <p className="form-success" role="status">{success}</p>}
      {!caps.youtube && <p className="muted hint">{t('Import YouTube wymaga połączonego konta i YouTube Data API.',
        'YouTube imports require a connected account and YouTube Data API.')}</p>}
      <div className="dialog-actions"><button type="button" className="button subtle" onClick={close}>
        {busy ? t('Anuluj','Cancel') : t('Zamknij','Close')}</button>
        <button className="button primary" disabled={busy || !link.trim()}>{t('Importuj','Import')}</button></div>
    </form>
  </Dialog>
}

function TransferDialog({ t, song, info, lists, close, move, submit }: {
  t: Translate; song: Song; info?: Metadata; lists: Playlist[]; close(): void; move?: boolean; submit(id: string): void
}) {
  const [target, setTarget] = useState(lists[0]?.id ?? '')
  return <Dialog t={t} close={close} title={move ? t('Przenieś do playlisty','Move to playlist') : t('Zapisz w playliście','Save to playlist')}>
    <SongLabel song={song} metadata={info} />
    {lists.length ? <form onSubmit={event => { event.preventDefault(); if (target) submit(target) }}>
      <label>{t('Playlista docelowa','Destination playlist')}
        <select value={target} onChange={event => setTarget(event.target.value)}>
          {lists.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="dialog-actions"><button type="button" className="button subtle" onClick={close}>{t('Anuluj','Cancel')}</button>
        <button className="button primary">{t('Zapisz','Save')}</button></div>
    </form> : <p className="muted">{t('Najpierw utwórz playlistę docelową.','Create a destination playlist first.')}</p>}
  </Dialog>
}
