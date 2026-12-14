import { BarChart3, CalendarDays, ChartNoAxesColumn, Clock3, Headphones, ListPlus, Play, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type Device, type ListeningEvent } from './listening'
import type { Listening } from './listening-cloud'
import { clockText, localDay, periods, report, timeRange, yearRange, type Period, type Report, type TimeRange } from './listening-report'
import { songKey, type Metadata, type Playlist, type Song } from './model'
import { Cover, Dialog, IconButton, PlatformTag, type Translate } from './ui'
import { DashboardChart, deviceName, ListeningCalendar, prepareWrappedSoundtrack, wrappedCover, WrappedStory } from './wrapped-story'
import { selectWrappedTheme } from './wrapped-soundtrack'
import './listening.css'

type Props = {
  account: boolean; musicPlaying: boolean; listening: Listening; playlists: Playlist[]; t: Translate; locateSettings(): void
  info(song: Song): Metadata | undefined; prime(songs: Song[], signal: AbortSignal): void
  play(song: Song): void; queue(song: Song): void; saveSong(song: Song): void
  saveList(year: number, songs: Song[], cover: string): Promise<void>
  mode: 'stats' | 'privacy'
}
const dayZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const dateString = (value?: number) => value === undefined ? undefined : new Date(value).toISOString()
const demos = [
  ['Neonowy deszcz', 'Nocny Tramwaj'], ['Ostatnia stacja', 'Kolektyw Światło'], ['Bez pośpiechu', 'Ciepłe Fale'],
  ['O północy', 'Kolektyw Światło'], ['Między blokami', 'Nocny Tramwaj'], ['Świt nad rzeką', 'Lena Północ'],
] as const
const demoInfo = (song: Song): Metadata => {
  const track = Number(song.id)
  const [title, artist] = demos[track] ?? demos[0]
  const genre = ['Techno', 'House', 'Rap', 'Ambient', 'Dance', 'Indie Rock'][track]
  return { title, artist, genre, duration: 180, status: 'ok' }
}
function demoEvents(year: number): ListeningEvent[] {
  const rotation = [0, 1, 0, 2, 1, 0, 3, 2, 0, 1, 4, 0, 2, 1, 5, 0, 3, 2]
  return Array.from({ length: 60 }, (_, index) => {
    const start = Date.UTC(year, index % 12, 1 + index % 25, index % 7 + 16)
    return {
      event_id: String(index), play_id: String(index), session_id: String(Math.floor(index / 4)),
      device: index % 4 === 0 ? 'windows' : index % 4 === 1 ? 'web' : 'android',
      source: 'soundcloud', kind: 'progress', track_id: String(rotation[index % rotation.length]),
      track_url: '', playlist_id: 'demo', shuffled: index % 3 === 0,
      started_at: new Date(start).toISOString(), ended_at: new Date(start + 45000).toISOString(),
      media_start_ms: 0, media_end_ms: 45000, duration_ms: 180000, heard_ms: 45000,
    }
  })
}
function nameFromUrl(song: Song) {
  try {
    const tail = new URL(song.url).pathname.split('/').filter(Boolean).at(-1)
    if (tail) return decodeURIComponent(tail).replaceAll('-', ' ')
  } catch { /* Missing upstream metadata. */ }
  return song.id
}
function download(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const anchor = Object.assign(document.createElement('a'), { href: url, download: name })
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function useEvents(listening: Listening, enabled: boolean, range: TimeRange) {
  const read = useRef(listening.read)
  read.current = listening.read
  const [state, setState] = useState<{ events: ListeningEvent[]; pending: boolean; failed: boolean }>({ events: [], pending: false, failed: false })
  const { start, end } = range
  useEffect(() => {
    if (!enabled) return
    const handle = new AbortController()
    setState(value => ({ ...value, pending: true, failed: false }))
    read.current(dateString(start), dateString(end), handle.signal).then(events => {
      if (!handle.signal.aborted) setState({ events, pending: false, failed: false })
    }, () => {
      if (!handle.signal.aborted) setState({ events: [], pending: false, failed: true })
    })
    return () => handle.abort()
  }, [enabled, start, end, listening.version])
  return state
}

export default function ListeningView(props: Props) {
  return props.mode === 'privacy' ? <Privacy {...props} /> : <Statistics {...props} />
}

function Privacy({ listening, account, t }: Props) {
  const { preferences, privateMode, setPrivacy } = listening
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [zone, setZone] = useState(preferences?.time_zone ?? dayZone())
  useEffect(() => { if (preferences) setZone(preferences.time_zone) }, [preferences?.time_zone])
  const enabled = !!preferences?.enabled
  const reminders = preferences?.reminders ?? true
  const act = async (operation: () => Promise<unknown>) => {
    setPending(true)
    setNotice('')
    try { await operation() } catch { setNotice(t('Zapis nie powiódł się. Sprawdź połączenie.', 'Could not save. Check your connection.')) }
    finally { setPending(false) }
  }
  return <section className="settings-card listening-settings">
    <h2>{t('Statystyki i prywatność', 'Listening stats and privacy')}</h2>
    <p className="muted">{t('Po włączeniu MixStream zapisuje na Twoim koncie rzeczywisty postęp SoundCloud, utwór, urządzenie i playlistę. Historia jest prywatna.',
      'When enabled, MixStream saves verified SoundCloud progress, track, device and playlist to your account. Your history is private.')}</p>
    {!account && <p className="muted">{t('Zaloguj się, aby włączyć historię słuchania.', 'Sign in to enable listening history.')}</p>}
    <label className="setting-row">{t('Zapisuj historię i statystyki słuchania', 'Save listening history and stats')}
      <input type="checkbox" checked={enabled} disabled={!account || pending}
        onChange={event => void act(() => listening.save(event.target.checked, zone, reminders))}/></label>
    <label className="setting-row">{t('Prywatna sesja na tym urządzeniu', 'Private session on this device')}
      <input type="checkbox" checked={privateMode} disabled={!enabled} onChange={event => setPrivacy(event.target.checked)}/></label>
    <label className="setting-row">{t('Pokaż baner rocznego podsumowania', 'Show yearly summary banner')}
      <input type="checkbox" checked={reminders} disabled={!account || pending}
        onChange={event => void act(() => listening.save(enabled, zone, event.target.checked))}/></label>
    <div className="setting-row listening-zone">
      <label htmlFor="listening-zone">{t('Strefa czasowa raportów', 'Reporting time zone')}</label>
      <input id="listening-zone" type="text" value={zone} maxLength={64} disabled={!account || pending}
        onChange={event => setZone(event.target.value)} />
      <button className="button subtle" disabled={!account || pending || !zone || zone === preferences?.time_zone}
        onClick={() => void act(() => listening.save(enabled, zone.trim(), reminders))}>{t('Zapisz', 'Save')}</button>
    </div>
    <div className="button-row">
      <button className="button subtle" disabled={!account || pending} onClick={() => void act(async () => {
        await listening.synchronize()
        const events = await listening.read()
        download('MixStream-historia-sluchania.json', events.map(({ event_id, session_id, play_id, ...event }) => event))
      })}>{t('Eksportuj własne statystyki', 'Export my statistics')}</button>
      <button className="button danger" disabled={!account || pending} onClick={() => setConfirm(true)}>
        {t('Usuń wszystkie statystyki', 'Delete all statistics')}</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {confirm && <Dialog title={t('Usunąć całą historię słuchania?', 'Delete all listening history?')} close={() => setConfirm(false)} t={t}>
      <p>{t('Spowoduje to również usunięcie danych z rocznych podsumowań na Twoich urządzeniach.',
        'This also clears the data behind yearly summaries on your devices.')}</p>
      <button className="button danger" disabled={pending} onClick={() => void act(async () => {
        await listening.clear()
        setConfirm(false)
      })}>{t('Usuń dane', 'Delete data')}</button>
      {notice && <p role="status">{notice}</p>}
    </Dialog>}
  </section>
}

function Statistics({ t, account, musicPlaying, listening, playlists, info, prime, play, queue, saveSong, saveList, locateSettings }: Props) {
  const [period, setPeriod] = useState<Period>('year')
  const [custom, setCustom] = useState<[string, string]>(['', ''])
  const [filteredDevice, setDevice] = useState<Device | ''>('')
  const [filteredPlaylist, setPlaylist] = useState('')
  const [source, setSource] = useState<'all' | 'soundcloud' | 'youtube'>('all')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(10)
  const [historyLimit, setHistoryLimit] = useState(30)
  const [story, setStory] = useState<{
    demo: boolean; result: Report; year: number; soundtrack: ReturnType<typeof prepareWrappedSoundtrack>
  }>()
  const [compare, setCompare] = useState(false)
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [remove, setRemove] = useState<{ play?: string; start?: string; end?: string }>()
  const zone = listening.preferences?.time_zone ?? dayZone()
  const today = localDay(Date.now(), zone)
  const currentYear = Number(today.slice(0, 4))
  const [year, setYear] = useState(currentYear)
  const locale = t('pl-PL', 'en-GB')
  const count = (value: number) => new Intl.NumberFormat(locale).format(value)
  const time = (ms: number) => clockText(ms, locale)
  const canRead = account && !!listening.preferences?.recording_since
  const firstDay = canRead ? localDay(Date.parse(listening.preferences!.recording_since!), zone) : today
  const minYear = Number(firstDay.slice(0, 4))
  const years = Array.from({ length: Math.max(1, currentYear - minYear + 1) }, (_, index) => currentYear - index)
  const customReady = period !== 'custom' || (!!custom[0] && !!custom[1] && custom[0] <= custom[1])
  const selected = timeRange(period, zone, custom)
  const annual = yearRange(year, zone)
  const previous = yearRange(year - 1, zone)
  const sameYear = selected.start === annual.start && selected.end === annual.end && source !== 'youtube'
  const spanData = useEvents(listening, canRead && customReady && source !== 'youtube', selected)
  const annualData = useEvents(listening, canRead && !sameYear, annual)
  const lastYear = useEvents(listening, canRead && compare && year > minYear, previous)
  const yearData = sameYear ? spanData : annualData
  const filters = useMemo(() => ({ device: filteredDevice || undefined, playlist: filteredPlaylist || undefined }), [filteredDevice, filteredPlaylist])
  const result = useMemo(() => report(source === 'youtube' || !customReady ? [] : spanData.events, zone, selected, filters, info),
    [spanData.events, zone, selected.start, selected.end, filters, info, source, customReady])
  const yearReport = useMemo(() => report(yearData.events, zone, annual, {}, info), [yearData.events, zone, year, info])
  const compareReport = useMemo(() => report(lastYear.events, zone, previous, {}, info), [lastYear.events, zone, year, info])
  const sample = useMemo(() => report(demoEvents(currentYear), zone, {}, {}, demoInfo), [currentYear, zone])
  const keys = new Map<string, Song>()
  for (const { song } of [...result.tracks.slice(0, 100), ...yearReport.tracks.slice(0, 100), ...compareReport.tracks.slice(0, 20)]) {
    if (!info(song)) keys.set(songKey(song), song)
  }
  const metadataKeys = [...keys.keys()].join('\n')
  const primeRef = useRef(prime)
  primeRef.current = prime
  useEffect(() => {
    if (!metadataKeys) return
    const controller = new AbortController()
    primeRef.current([...keys.values()], controller.signal)
    return () => controller.abort()
  }, [metadataKeys])
  useEffect(() => { if (canRead) void listening.synchronize() }, [canRead])
  const title = (song: Song) => info(song)?.title ?? nameFromUrl(song)
  const listName = (id: string) => playlists.find(list => list.id === id)?.name ?? t('Playlista', 'Playlist')
  const date = (timestamp: number) => new Intl.DateTimeFormat(locale, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)
  const matchingHistory = result.history.filter(row => `${title(row.song)} ${info(row.song)?.artist ?? ''}`.toLocaleLowerCase(locale).includes(search.trim().toLocaleLowerCase(locale)))
  const hasAnnual = yearReport.ms > 0 && !yearData.pending && !yearData.failed
  const coverInfo = minYear === year && !firstDay.endsWith('01-01')
    ? t(`Historia od ${firstDay}`, `History from ${firstDay}`) : undefined
  const visiblePlaylists = new Set(spanData.events.map(row => row.playlist_id).filter(id => id !== null))

  function openStory(demo: boolean) {
    const storyReport = demo ? sample : yearReport
    const theme = selectWrappedTheme(storyReport, demo ? demoInfo : info)
    setStory({ demo, result: storyReport, year: demo ? currentYear : year,
      soundtrack: prepareWrappedSoundtrack(theme, musicPlaying) })
  }

  async function save() {
    if (saving || (!hasAnnual && !story)) return
    const reportToSave = story?.result ?? yearReport
    const songs = reportToSave.tracks.filter(row => row.plays > 0).slice(0, 100).map(row => row.song)
    if (!songs.length) { setNotice(t('Brakuje zaliczonych odtworzeń do utworzenia playlisty.', 'A playlist needs at least one counted play.')); return }
    setSaving(true)
    const playlistYear = story?.year ?? year
    try { await saveList(playlistYear, songs, wrappedCover(playlistYear)); setStory(undefined) }
    catch { setNotice(t('Nie udało się zapisać playlisty.', 'Could not save playlist.')) }
    finally { setSaving(false) }
  }

  return <section className="standalone listening-page">
    <div className="listening-title"><div><h1>{t('Statystyki', 'Statistics')}</h1>
      <p className="muted">{t('Historia słuchania SoundCloud w MixStream', 'SoundCloud listening history in MixStream')}</p></div>
      <button className="button subtle" onClick={locateSettings}>{t('Prywatność statystyk', 'Stats privacy')}</button></div>
    {!canRead && <div className="settings-card">
      <p>{account ? t('Włącz historię słuchania, aby zobaczyć tutaj swoje wyniki.', 'Enable listening history to see your stats here.') :
        t('Zaloguj się, aby zbierać historię słuchania na wszystkich urządzeniach.', 'Sign in to collect listening history across your devices.')}</p>
      <button className="button primary" onClick={locateSettings}>{t('Przejdź do ustawień', 'Open settings')}</button>
    </div>}
    <section className="wrapped-entry">
      <Sparkles aria-hidden="true"/>
      <div><h2>MixStream Wrapped</h2>
        <p>{year === currentYear ? t('Podgląd bieżącego roku', 'Current-year preview') : t('Archiwum podsumowań', 'Summary archive')}
          {coverInfo ? ' · ' + coverInfo : ''}</p>
      </div>
      <div className="button-row">
        <select aria-label={t('Rok podsumowania', 'Summary year')} value={year} onChange={event => setYear(Number(event.target.value))}>
          {years.map(value => <option key={value}>{value}</option>)}</select>
        <button className="button primary" disabled={!hasAnnual} onClick={() => openStory(false)}>{t('Odkryj swój Wrapped', 'Open your Wrapped')}</button>
        <button className="button subtle" onClick={() => openStory(true)}>{t('Zobacz demonstrację', 'View demo')}</button>
        {hasAnnual && <button className="button subtle" disabled={saving} onClick={() => void save()}>{t('Zapisz moje TOP 100', 'Save my Top 100')}</button>}
        {year > minYear && <button className="button subtle" onClick={() => setCompare(value => !value)}>{t('Porównaj lata', 'Compare years')}</button>}
      </div>
    </section>
    {compare && year > minYear && <section className="settings-card">
      <h2>{year - 1} / {year}</h2>
      {lastYear.pending ? <p>{t('Wczytywanie…', 'Loading…')}</p> : lastYear.failed ? <p>{t('Nie udało się pobrać danych.', 'Unable to load statistics.')}</p> :
        <table className="listening-comparison"><thead><tr><th scope="col">{t('Wskaźnik', 'Metric')}</th><th scope="col">{year - 1}</th><th scope="col">{year}</th></tr></thead>
          <tbody>{[
            [t('Czas SoundCloud', 'SoundCloud listening'), time(compareReport.ms), time(yearReport.ms)],
            [t('Odtworzenia', 'Plays'), count(compareReport.counted), count(yearReport.counted)],
            [t('Unikalne utwory', 'Unique tracks'), count(compareReport.tracks.length), count(yearReport.tracks.length)],
            [t('Utwór roku', 'Track of the year'), compareReport.tracks[0] ? title(compareReport.tracks[0].song) : '—', yearReport.tracks[0] ? title(yearReport.tracks[0].song) : '—'],
            [t('Wykonawca roku', 'Artist of the year'), compareReport.artists[0]?.key ?? '—', yearReport.artists[0]?.key ?? '—'],
            [t('Urządzenie', 'Device'), compareReport.bestDevice ? deviceName(compareReport.bestDevice[0], t) : '—', yearReport.bestDevice ? deviceName(yearReport.bestDevice[0], t) : '—'],
            [t('Najdłuższa sesja', 'Longest session'), time(compareReport.bestSession), time(yearReport.bestSession)],
          ].map(([label, a, b]) => <tr key={label}><th scope="row">{label}</th><td>{a}</td><td>{b}</td></tr>)}</tbody></table>}
      {year - 1 === minYear && !firstDay.endsWith('01-01') && <p className="muted">{t(`Zapis rozpoczął się ${firstDay}.`, `Recording started on ${firstDay}.`)}</p>}
    </section>}
    {canRead && <>
      <div className="listening-filters">
        <label>{t('Okres', 'Period')}<select value={period} onChange={event => setPeriod(event.target.value as Period)}>
          {periods.map((key, index) => <option key={key} value={key}>{[
            t('Dzisiaj','Today'), t('Wczoraj','Yesterday'), t('Ostatnie 7 dni','Last 7 days'), t('Ostatnie 30 dni','Last 30 days'),
            t('Bieżący miesiąc','This month'), t('Poprzedni miesiąc','Last month'), t('Ostatnie 3 miesiące','Last 3 months'),
            t('Ostatnie 6 miesięcy','Last 6 months'), t('Bieżący rok','This year'), t('Poprzedni rok','Last year'),
            t('Cały okres','All time'), t('Własny zakres','Custom range'),
          ][index]}</option>)}</select></label>
        <label>{t('Źródło', 'Source')}<select value={source} onChange={event => setSource(event.target.value as typeof source)}>
          <option value="all">{t('Wszystkie dostępne', 'All available')}</option><option value="soundcloud">SoundCloud</option>
          <option value="youtube">YouTube</option></select></label>
        <label>{t('Urządzenie', 'Device')}<select value={filteredDevice} onChange={event => setDevice(event.target.value as Device | '')}>
          <option value="">{t('Wszystkie', 'All')}</option>{(['web', 'windows', 'android'] as const).map(device =>
            <option key={device} value={device}>{deviceName(device, t)}</option>)}</select></label>
        <label>{t('Playlista', 'Playlist')}<select value={filteredPlaylist} onChange={event => setPlaylist(event.target.value)}>
          <option value="">{t('Wszystkie', 'All')}</option>{[...new Set([...visiblePlaylists, ...playlists.map(list => list.id)])].map(id =>
            <option key={id} value={id}>{listName(id)}</option>)}</select></label>
        {period === 'custom' && <>
          <label>{t('Od', 'From')}<input type="date" value={custom[0]} onChange={event => setCustom([event.target.value, custom[1]])}/></label>
          <label>{t('Do', 'To')}<input type="date" value={custom[1]} min={custom[0] || undefined} onChange={event => setCustom([custom[0], event.target.value])}/></label>
        </>}
      </div>
      {source === 'youtube' ? <p>{t('Rzeczywisty czas słuchania z YouTube jest niedostępny w MixStream.',
        'Verified YouTube listening time is unavailable in MixStream.')}</p> : !customReady ? <p>{t('Wybierz prawidłowy zakres dat.', 'Choose a valid date range.')}</p> :
        spanData.pending ? <p role="status">{t('Wczytywanie statystyk…', 'Loading statistics…')}</p> :
          spanData.failed ? <p role="alert">{t('Nie udało się pobrać statystyk.', 'Could not load statistics.')}</p> :
            !result.started ? <p className="muted">{t('Brak potwierdzonego odsłuchu w tym okresie.', 'No verified listening in this period.')}</p> : <>
        <div className="listening-grid">{[
          [t('Czas słuchania', 'Time listened'), time(result.ms)], [t('Zaliczone odtworzenia', 'Counted plays'), count(result.counted)],
          [t('Unikalne utwory', 'Unique tracks'), count(result.tracks.length)], [t('Rozpoczęte', 'Started'), count(result.started)],
          [t('Ukończone', 'Completed'), count(result.finished)], [t('Pominięte', 'Skipped'), count(result.skipped)],
          [t('Ponowne odsłuchy', 'Repeat listens'), count(result.repeats)],
        ].map(([label, value]) => <article key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
        <section className="settings-card"><h2><BarChart3 size={19}/>{t('Aktywność w czasie', 'Listening over time')}</h2>
          <DashboardChart values={[...result.months.entries()].sort()} label={t('Minuty w miesiącach', 'Time by month')} describe={(key, ms) => `${key} · ${time(ms)}`}/>
          <ListeningCalendar days={result.days} t={t} locale={locale}/>
          <DashboardChart values={[...result.hours.entries()].sort(([a],[b]) => a - b).map(([hour, ms]) => [String(hour).padStart(2, '0'), ms])}
            label={t('Pory słuchania', 'Hours listened')} describe={(key, ms) => `${key}:00 · ${time(ms)}`}/>
        </section>
        <section className="settings-card"><h2><CalendarDays size={19}/>{t('Rekordy', 'Records')}</h2>
          <dl className="listening-records">
            <dt>{t('Najdłuższa sesja', 'Longest session')}</dt><dd>{time(result.bestSession)}</dd>
            <dt>{t('Najdłuższa seria dni', 'Longest day streak')}</dt><dd>{count(result.streak)}</dd>
            <dt>{t('Najaktywniejszy dzień', 'Biggest listening day')}</dt><dd>{result.bestDay?.[0]} · {time(result.bestDay?.[1] ?? 0)}</dd>
            <dt>{t('Najaktywniejszy miesiąc', 'Biggest listening month')}</dt><dd>{result.bestMonth?.[0]} · {time(result.bestMonth?.[1] ?? 0)}</dd>
            <dt>{t('Czas według urządzeń', 'Time by device')}</dt><dd>{[...result.devices].map(([d, ms]) => `${deviceName(d, t)} · ${time(ms)}`).join(' / ')}</dd>
          </dl>
        </section>
        <section className="settings-card"><h2><ChartNoAxesColumn size={19}/>{t('Rankingi', 'Rankings')}</h2>
          <label className="setting-row">{t('Liczba pozycji', 'Ranking size')}<select value={limit} onChange={event => setLimit(Number(event.target.value))}>
            {[5, 10, 25, 50, 100].map(value => <option key={value}>{value}</option>)}</select></label>
          <h3>{t('Utwory', 'Tracks')}</h3>
          <ol className="listening-ranking">{result.tracks.slice(0, limit).map(row => <li key={songKey(row.song)}>
            <button type="button" className="button text" onClick={() => play(row.song)}><Play size={15}/>{title(row.song)}</button>
            <span>{count(row.plays)} · {time(row.ms)}</span>
          </li>)}</ol>
          <div className="listening-rank-columns">
            {([['artists', t('Wykonawcy', 'Artists')], ['playlists', t('Playlisty', 'Playlists')]] as const).map(([rank, label]) =>
              <div key={rank}><h3>{label}</h3><ol className="listening-ranking">{result[rank].slice(0, limit).map(row => <li key={row.key}>
                <span>{rank === 'artists' ? row.key : listName(row.key)}</span><span>{count(row.plays)} · {time(row.ms)}</span></li>)}</ol></div>)}
          </div>
        </section>
        <section className="settings-card"><h2><Clock3 size={19}/>{t('Historia słuchania', 'Listening history')}</h2>
          <input type="search" aria-label={t('Szukaj w historii', 'Search listening history')} placeholder={t('Szukaj utworów lub wykonawców', 'Find tracks or artists')}
            value={search} onChange={event => { setSearch(event.target.value); setHistoryLimit(30) }}/>
          <ol className="listening-history">{matchingHistory.slice(0, historyLimit).map(row => <li key={row.id}>
            <Cover image={info(row.song)?.image}/>
            <div><strong>{title(row.song)}</strong><small>{date(row.start)} · {time(row.ms)} · {deviceName(row.device, t)}</small>
              <small>{row.playlist ? listName(row.playlist) + ' · ' : ''}{info(row.song)?.artist}</small></div>
            <PlatformTag source={row.song.source}/>
            <div className="button-row">
              <IconButton label={t('Odtwórz', 'Play')} onClick={() => play(row.song)}><Play size={16}/></IconButton>
              <IconButton label={t('Dodaj do kolejki', 'Add to queue')} onClick={() => queue(row.song)}><Headphones size={16}/></IconButton>
              <IconButton label={t('Dodaj do playlisty', 'Add to playlist')} onClick={() => saveSong(row.song)}><ListPlus size={16}/></IconButton>
              <IconButton label={t('Usuń wpis z historii', 'Delete history entry')} onClick={() => setRemove({ play: row.id })}><Trash2 size={16}/></IconButton>
            </div>
          </li>)}</ol>
          {matchingHistory.length > historyLimit && <button className="button subtle" onClick={() => setHistoryLimit(value => value + 30)}>{t('Pokaż więcej', 'Show more')}</button>}
        </section>
      </>}
      <p className="muted">{t('Zapis liczy potwierdzony postęp SoundCloud, także gdy kolejka uruchomi następny utwór. Odtworzenie zalicza się po 30 s, a przy krótszych utworach po połowie długości.',
        'MixStream counts verified SoundCloud progress, including tracks started by the queue. A play counts after 30 seconds, or half the length of a shorter track.')}</p>
      {selected.start !== undefined && selected.end !== undefined && <button type="button" className="button danger"
        onClick={() => setRemove({ start: dateString(selected.start), end: dateString(selected.end) })}>
        {t('Usuń statystyki z wybranego okresu', 'Delete stats for this period')}</button>}
    </>}
    {notice && <p role="status">{notice}</p>}
    {story && <WrappedStory result={story.result} year={story.year} t={t} locale={locale}
      title={story.demo ? song => demoInfo(song).title : title} listName={story.demo ? () => 'Po zmroku' : listName}
      topImage={!story.demo && story.result.tracks[0] ? info(story.result.tracks[0].song)?.image : undefined}
      coverage={story.demo ? t('Przykładowe dane', 'Sample data') : coverInfo}
      soundtrack={story.soundtrack} musicPlaying={musicPlaying}
      close={() => setStory(undefined)} save={() => void save()} demo={story.demo} live={story.year === currentYear}/>}
    {remove && <Dialog title={t('Usunąć te odsłuchy?', 'Delete this listening activity?')} close={() => setRemove(undefined)} t={t}>
      <p>{t('Usunięte odtworzenia znikną również z rankingów i podsumowań.', 'Deleted plays will also disappear from rankings and summaries.')}</p>
      <button className="button danger" disabled={saving} onClick={async () => {
        setSaving(true)
        setNotice('')
        try { await listening.clear(remove); setRemove(undefined) }
        catch { setNotice(t('Nie udało się usunąć historii.', 'Could not delete listening activity.')) }
        finally { setSaving(false) }
      }}>{t('Usuń', 'Delete')}</button>
      {notice && <p role="status">{notice}</p>}
    </Dialog>}
  </section>
}
