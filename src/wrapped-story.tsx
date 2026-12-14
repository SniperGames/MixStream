import {
  ArrowDownToLine, ArrowLeft, ArrowRight, AudioLines, CalendarDays, Clock3, Cloud, Disc3, Headphones,
  ListMusic, Monitor, Music2, Pause, Play, RotateCcw, Share2, Smartphone, Sparkles, Volume2, VolumeX, X,
} from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Cover, IconButton, type Translate } from './ui'
import { clockText, type Report } from './listening-report'
import type { Song } from './model'
import type { Device } from './listening'
import { wrappedThemeTitle, type WrappedTheme } from './wrapped-soundtrack'

type Look = 'intro' | 'meter' | 'source' | 'cover' | 'ranking' | 'calendar' | 'clock' | 'device' | 'identity' | 'final'
type Counter = { amount: number; format(value: number): string }
type Card = {
  label: string; value: string; look: Look; detail?: string; list?: string[]; scores?: number[];
  content?: ReactNode; emblem?: ReactNode; image?: string; counter?: Counter; sensitive?: 'track' | 'artist' | 'playlist'
}
const accents = {
  intro: ['#441b61', '#f795b5'], meter: ['#211857', '#d2a3ff'], source: ['#6b282c', '#ffc489'],
  cover: ['#391a60', '#f1a4fc'], ranking: ['#512024', '#ffbc8f'], calendar: ['#172e4d', '#a8dfff'],
  clock: ['#27234f', '#b8b2ff'], device: ['#0d403e', '#97eadc'], identity: ['#672943', '#ffd08a'],
  final: ['#4c2146', '#ffd09a'],
}
const soundtrackPreference = 'mixstream.wrapped.sound'
type Soundtrack = { audio: HTMLAudioElement; enabled: boolean; title: string }

export function prepareWrappedSoundtrack(theme: WrappedTheme, musicPlaying: boolean): Soundtrack {
  let enabled = true
  try { enabled = localStorage.getItem(soundtrackPreference) !== 'off' } catch { /* Playback is independent of storage. */ }
  const audio = new Audio()
  audio.preload = 'none'
  const source = {
    pulse: new URL('./assets/wrapped-pulse.mp3', import.meta.url).href,
    transit: new URL('./assets/wrapped-theme.mp3', import.meta.url).href,
    quiet: new URL('./assets/wrapped-after-hours.mp3', import.meta.url).href,
  }
  audio.src = source[theme]
  audio.loop = true
  audio.volume = 0.33
  if (enabled && !musicPlaying && !document.hidden) void audio.play().catch(() => undefined)
  return { audio, enabled, title: wrappedThemeTitle(theme) }
}
const ratios = { '9:16': [1080, 1920], '1:1': [1080, 1080], '16:9': [1920, 1080] } as const
type Ratio = keyof typeof ratios
const waveform = [28, 42, 63, 47, 82, 105, 73, 92, 56, 75, 43, 26]

export function deviceName(device: Device, t: Translate) {
  return device === 'android' ? 'Android' : device === 'windows' ? 'Windows' : t('Strona internetowa', 'Website')
}

export function wrappedCover(year: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 540
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  background(ctx, 540, 540, '#55336e')
  ctx.fillStyle = '#fff6ff'
  ctx.font = 'bold 42px sans-serif'
  ctx.fillText('MixStream Wrapped', 48, 390, 448)
  ctx.font = 'bold 74px sans-serif'
  ctx.fillText(String(year), 48, 482)
  return canvas.toDataURL('image/png')
}

function background(ctx: CanvasRenderingContext2D, width: number, height: number, color: string) {
  const sky = ctx.createLinearGradient(0, 0, width, height)
  sky.addColorStop(0, color)
  sky.addColorStop(1, '#151022')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, width, height)
  const size = Math.min(width, height)
  ctx.save()
  ctx.translate(width * 0.79, height * 0.22)
  ctx.rotate(-0.2)
  ctx.strokeStyle = '#ffe4ff30'
  for (const fraction of [0.12, 0.2, 0.29, 0.4]) {
    ctx.beginPath()
    ctx.arc(0, 0, size * fraction, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.fillStyle = '#ffae83'
  waveform.forEach((value, index) => {
    const h = value / 105 * size * 0.21
    ctx.beginPath()
    ctx.roundRect((index - 5.5) * size * 0.029, -h / 2, size * 0.017, h, size * 0.01)
    ctx.fill()
  })
  ctx.restore()
}

function drawCard(card: Card, year: number, ratio: Ratio, tone: string, demo: boolean) {
  const [width, height] = ratios[ratio]
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  background(ctx, width, height, tone)
  const margin = 96
  const max = width - margin * 2
  ctx.fillStyle = '#ffbd9d'
  ctx.font = 'bold 46px sans-serif'
  ctx.fillText(`MixStream Wrapped ${year}${demo ? ' · Demo' : ''}`, margin, 122, max)
  ctx.fillStyle = '#fff6ff'
  ctx.font = 'bold 48px sans-serif'
  ctx.fillText(card.label, margin, height * 0.37, max)
  ctx.font = 'bold 100px sans-serif'
  ctx.fillText(card.value, margin, height * 0.49, max)
  ctx.font = '44px sans-serif'
  ctx.fillStyle = '#f1dcf0'
  if (card.detail) ctx.fillText(card.detail, margin, height * 0.56, max)
  card.list?.slice(0, 5).forEach((value, index) => {
    ctx.fillText(`${index + 1}. ${value}`, margin, height * (0.63 + index * 0.057), max)
  })
  ctx.font = '32px sans-serif'
  ctx.fillText('snipergames.github.io/MixStream', margin, height - 58, max)
  return canvas.toDataURL('image/png')
}

export function DashboardChart({ values, label, describe }: {
  values: [string, number][]; label: string; describe(key: string, value: number): string
}) {
  const [selected, setSelected] = useState('')
  const max = Math.max(1, ...values.map(([, value]) => value))
  return <div className="listening-chart" aria-label={label}>
    <div className="listening-bars">{values.map(([key, value]) => <button key={key} type="button"
      aria-label={describe(key, value)} aria-pressed={selected === key} title={describe(key, value)}
      style={{ '--bar': `${Math.max(3, value / max * 100)}%` } as React.CSSProperties}
      onClick={() => setSelected(key)}><i /><small>{key.slice(-2)}</small></button>)}</div>
    <p className="muted" aria-live="polite">{values.find(([key]) => key === selected)
      ? describe(selected, values.find(([key]) => key === selected)![1]) : label}</p>
  </div>
}

export function ListeningCalendar({ days, t, locale }: { days: Map<string, number>; t: Translate; locale: string }) {
  const [day, selectDay] = useState('')
  const values = [...days.entries()].sort(([a], [b]) => a.localeCompare(b))
  if (!values.length) return null
  const maximum = Math.max(...days.values())
  return <div className="listening-calendar">
    <div>{values.map(([date, value]) => <button type="button" key={date} title={`${date} · ${clockText(value, locale)}`}
      style={{ '--level': 0.24 + 0.76 * value / maximum } as React.CSSProperties}
      aria-label={`${date} · ${clockText(value, locale)}`} aria-pressed={date === day} onClick={() => selectDay(date)}>
      {date.slice(-2)}</button>)}</div>
    <small className="muted" aria-live="polite">{days.has(day) ? `${day} · ${clockText(days.get(day)!, locale)}` : t('Wybierz dzień', 'Select a day')}</small>
  </div>
}

function StoryHeadline({ value, counter }: { value: string; counter?: Counter }) {
  const visual = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const node = visual.current
    if (!node || !counter || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const start = performance.now()
    let animation = 0
    const tick = (now: number) => {
      const fraction = Math.min(1, (now - start) / 1250)
      node.textContent = counter.format(Math.round(counter.amount * (1 - (1 - fraction) ** 3)))
      if (fraction < 1) animation = requestAnimationFrame(tick)
    }
    node.textContent = counter.format(0)
    animation = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(animation)
  }, [value, counter?.amount])
  return <h2 aria-label={value}><span aria-hidden="true" ref={visual}>{value}</span></h2>
}

function StoryArt({ look }: { look: Look }) {
  return <div className="wrapped-art" aria-hidden="true">
    <div className="wrapped-orbits"><i/><i/><i/></div>
    <div className="wrapped-wave">{waveform.map((value, step) => <i key={step}
      style={{ '--height': `${value}%`, '--delay': `${step * -115}ms` } as CSSProperties}/>)}</div>
    {look === 'final' && <div className="wrapped-confetti">{Array.from({ length: 20 }, (_, step) =>
      <i key={step} style={{ '--x': `${5 + step * 4.7}%`, '--fall': `${0.65 + step % 5 * .19}s`,
        '--spin': `${120 + step * 29}deg` } as CSSProperties}/>)}</div>}
  </div>
}

export function WrappedStory({ result, year, locale, t, title, listName, close, save, soundtrack, musicPlaying,
  topImage, demo = false, live = false, coverage }: {
  result: Report; year: number; locale: string; t: Translate; title(song: Song): string; listName(id: string): string
  close(): void; save(): void; soundtrack: Soundtrack; musicPlaying: boolean; topImage?: string
  demo?: boolean; live?: boolean; coverage?: string
}) {
  const [index, setIndex] = useState(0)
  const [autoplay, setAutoplay] = useState(true)
  const [pageVisible, setPageVisible] = useState(() => !document.hidden)
  const [soundEnabled, setSoundEnabled] = useState(soundtrack.enabled)
  const [soundPlaying, setSoundPlaying] = useState(!soundtrack.audio.paused)
  const [share, setShare] = useState(false)
  const [ratio, setRatio] = useState<Ratio>('9:16')
  const [redact, setRedact] = useState({ track: true, artist: true, playlist: true, detail: false })
  const [shareStatus, setShareStatus] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const meter = useRef<HTMLElement>(null)
  const elapsed = useRef({ index: 0, ms: 0 })
  const touch = useRef<{ x: number; y: number } | null>(null)
  const audio = soundtrack.audio
  const p = (n: number) => new Intl.NumberFormat(locale).format(n)
  const time = (ms: number) => clockText(ms, locale)
  const hours = result.bestHour?.[0]
  const top = result.tracks[0]
  const artist = result.artists[0]
  const playlist = result.playlists[0]
  const personality = result.tracks.length > 35 && result.tracks.length > result.repeats * 2
    ? t('Odkrywca muzyki', 'Music explorer') : hours !== undefined && (hours >= 22 || hours < 5)
      ? t('Nocny słuchacz', 'Night listener') : result.bestSession >= 3600000
        ? t('Słuchacz długich sesji', 'Long-session listener') : t('Miłośnik powrotów', 'Repeat listener')
  const tracks = result.tracks.slice(0, 5).map(row => title(row.song))
  const artists = result.artists.slice(0, 5).map(row => row.key)
  const cards: Card[] = [
    { label: t('Twoja historia słuchania', 'Your listening story'), look: 'intro', value: String(year), detail: coverage, emblem: <Sparkles/> },
    { label: t('Czas słuchania', 'Time listened'), look: 'meter', value: time(result.ms), detail: 'SoundCloud',
      counter: { amount: result.ms, format: time }, emblem: <Headphones/> },
    { label: t('Zaliczone odtworzenia', 'Counted plays'), look: 'meter', value: p(result.counted),
      counter: { amount: result.counted, format: p }, emblem: <AudioLines/>,
      detail: t('Utwory, które osiągnęły próg słuchania', 'Tracks that met the listening threshold') },
    { label: t('Dostępne źródło statystyk', 'Source covered'), look: 'source', value: 'SoundCloud', emblem: <Cloud/>,
      detail: t('Czas YouTube jest niedostępny', 'YouTube listening time is unavailable') },
    ...(top ? [{ label: t('Utwór roku', 'Track of the year'), look: 'cover' as const, value: title(top.song), detail: time(top.ms),
      image: topImage, sensitive: 'track' as const, emblem: <Disc3/> }] : []),
    { label: t('Najchętniej słuchane utwory', 'Most listened tracks'), look: 'ranking', value: `TOP ${tracks.length}`,
      list: tracks, scores: result.tracks.slice(0, 5).map(row => row.plays), sensitive: 'track', emblem: <ListMusic/> },
    ...(artist ? [
      { label: t('Wykonawca roku', 'Artist of the year'), look: 'cover' as const, value: artist.key, detail: time(artist.ms),
        sensitive: 'artist' as const, emblem: <Music2/> },
      { label: t('Najchętniej słuchani wykonawcy', 'Most listened artists'), look: 'ranking' as const, value: `TOP ${artists.length}`,
        list: artists, scores: result.artists.slice(0, 5).map(row => row.plays), sensitive: 'artist' as const, emblem: <ListMusic/> },
    ] : []),
    ...(playlist ? [{ label: t('Ulubiona playlista', 'Favourite playlist'), look: 'cover' as const, value: listName(playlist.key),
      detail: time(playlist.ms), sensitive: 'playlist' as const, emblem: <ListMusic/> }] : []),
    { label: t('Kalendarz muzyczny', 'Listening calendar'), look: 'calendar', value: t(`Dni słuchania · ${p(result.days.size)}`, `Days listened · ${p(result.days.size)}`),
      emblem: <CalendarDays/>, content: <ListeningCalendar days={result.days} t={t} locale={locale} /> },
    ...(result.bestDay ? [{ label: t('Rekordowy dzień', 'Biggest listening day'), look: 'clock' as const,
      value: time(result.bestDay[1]), detail: result.bestDay[0], emblem: <CalendarDays/> }] : []),
    { label: t('Najdłuższa sesja', 'Longest session'), look: 'meter', value: time(result.bestSession),
      counter: { amount: result.bestSession, format: time }, emblem: <Clock3/> },
    ...(hours !== undefined ? [{ label: t('Ulubiona pora', 'Favourite hour'), look: 'clock' as const,
      value: `${String(hours).padStart(2, '0')}:00`, emblem: <Clock3/> }] : []),
    ...(result.bestDevice ? [{ label: t('Ulubione urządzenie', 'Most used device'), look: 'device' as const,
      value: deviceName(result.bestDevice[0], t), emblem: result.bestDevice[0] === 'android' ? <Smartphone/> : <Monitor/> }] : []),
    { label: t('Muzyczna osobowość', 'Listening personality'), look: 'identity', value: personality, emblem: <Sparkles/> },
    { label: t('Twoje podsumowanie', 'Your year in review'), look: 'final', value: time(result.ms), emblem: <Sparkles/>,
      detail: t(`${p(result.counted)} odtworzeń na SoundCloud · ${personality}`, `${p(result.counted)} SoundCloud plays · ${personality}`),
      content: <div className="wrapped-final-ranks">
        <div><h3>{t('Utwory', 'Tracks')}</h3><ol>{tracks.map((name, step) => <li key={step}>{name}</li>)}</ol></div>
        {artists.length > 0 && <div><h3>{t('Wykonawcy', 'Artists')}</h3><ol>{artists.map(name => <li key={name}>{name}</li>)}</ol></div>}
      </div> },
  ]
  const finish = cards.length - 1
  const current = cards[index] ?? cards[finish]
  const [tone, accent] = accents[current.look]
  const duration = current.look === 'intro' ? 5100 : current.look === 'ranking' || current.look === 'calendar' ? 11000 : 7800
  const advancing = autoplay && pageVisible && !share && index < finish
  const audioAllowed = pageVisible && !musicPlaying && !share && (autoplay || index === finish)
  const soundOn = soundEnabled && (!audioAllowed || soundPlaying)
  const next = () => setIndex(value => Math.min(finish, value + 1))
  const previous = () => setIndex(value => Math.max(0, value - 1))
  const highScore = Math.max(1, ...(current.scores ?? []))

  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    const changed = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', changed)
    return () => {
      node.close()
      document.removeEventListener('visibilitychange', changed)
    }
  }, [])

  useEffect(() => {
    if (elapsed.current.index !== index) elapsed.current = { index, ms: 0 }
    const position = elapsed.current
    const progress = meter.current
    if (!progress || !advancing) return
    const start = performance.now() - position.ms
    let frame = 0
    const tick = (now: number) => {
      if (document.hidden) return
      position.ms = Math.min(duration, now - start)
      progress.style.transform = `scaleX(${position.ms / duration})`
      if (position.ms >= duration) setIndex(index + 1)
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [advancing, index, duration])

  useEffect(() => {
    const playing = () => setSoundPlaying(true)
    const stopped = () => setSoundPlaying(false)
    audio.addEventListener('playing', playing)
    audio.addEventListener('pause', stopped)
    audio.addEventListener('error', stopped)
    return () => {
      audio.removeEventListener('playing', playing)
      audio.removeEventListener('pause', stopped)
      audio.removeEventListener('error', stopped)
      audio.pause()
    }
  }, [audio])

  useEffect(() => {
    if (soundEnabled && audioAllowed) void audio.play().catch(() => setSoundPlaying(false))
    else audio.pause()
  }, [audio, soundEnabled, audioAllowed])

  function toggleSound() {
    const enabled = !soundOn
    setSoundEnabled(enabled)
    try { localStorage.setItem(soundtrackPreference, enabled ? 'on' : 'off') } catch { /* The button still controls this story. */ }
    if (enabled && audioAllowed) void audio.play().catch(() => setSoundPlaying(false))
    else audio.pause()
  }

  function replay() {
    if (audio.readyState) audio.currentTime = 0
    setAutoplay(true)
    setIndex(0)
  }

  function exportedCard(): Card {
    if (redact.detail) return { look: current.look, label: 'MixStream', value: String(year) }
    if (current.sensitive && redact[current.sensitive]) return { look: current.look, label: current.label, value: String(year) }
    return { ...current, list: index === finish && !redact.track ? tracks : current.list }
  }
  const image = share ? drawCard(exportedCard(), year, ratio, tone, demo) : ''
  async function shareImage() {
    try {
      const file = new File([await (await fetch(image)).blob()], `MixStream-Wrapped-${year}.png`, { type: 'image/png' })
      if (!navigator.canShare?.({ files: [file] })) return
      await navigator.share({ files: [file], title: `MixStream Wrapped ${year}` })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setShareStatus(t('Zapisz grafikę, aby ją udostępnić.', 'Download the image to share it.'))
    }
  }

  return <dialog ref={dialog} className="wrapped-dialog" aria-label={`MixStream Wrapped ${year}`}
    onCancel={event => { event.preventDefault(); if (share) setShare(false); else close() }}
    onKeyDown={event => {
      if (share || event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        if (event.key === 'ArrowRight') next()
        else previous()
      }
    }}>
    <header className="wrapped-header">
      <div><strong>MixStream Wrapped</strong><small>{demo ? t('Demonstracja', 'Demo') : live ? t('Podgląd na żywo', 'Live preview') : year}</small></div>
      <div className="wrapped-header-actions">
        <IconButton
          label={musicPlaying ? t('Trwa odtwarzanie utworu z kolejki', 'A track is playing from your queue') : soundOn
            ? t(`Wycisz muzykę tła. ${soundtrack.title}`, `Mute soundtrack. ${soundtrack.title}`)
            : t(`Włącz muzykę tła. ${soundtrack.title}`, `Enable soundtrack. ${soundtrack.title}`)}
          onClick={toggleSound} disabled={musicPlaying}>
          {soundOn && !musicPlaying ? <Volume2 size={20}/> : <VolumeX size={20}/>}
        </IconButton>
        <IconButton label={t('Zamknij', 'Close')} onClick={close}><X size={21}/></IconButton>
      </div>
    </header>
    <div className="wrapped-progress" aria-label={t('Wybierz planszę', 'Choose a slide')}>
      {cards.map((card, step) => <button key={card.label} type="button" aria-label={card.label} aria-current={step === index ? 'step' : undefined}
        onClick={() => setIndex(step)}>
        {step < index || (step === index && index === finish) ? <i className="complete"/> :
          step === index ? <i key={index} ref={meter}/> : null}
      </button>)}
    </div>
    <section key={index} className="wrapped-slide" data-look={current.look} data-motion={pageVisible && autoplay && !share} style={{ '--tone': tone, '--accent-story': accent } as CSSProperties}
      aria-live={advancing ? 'off' : 'polite'}
      onTouchStart={event => {
        const first = event.touches[0]
        if (first) touch.current = { x: first.clientX, y: first.clientY }
      }}
      onTouchCancel={() => { touch.current = null }}
      onTouchEnd={event => {
        const start = touch.current
        const end = event.changedTouches[0]
        touch.current = null
        if (!start || !end || share) return
        const difference = end.clientX - start.x
        if (Math.abs(difference) < 48 || Math.abs(difference) < 1.25 * Math.abs(end.clientY - start.y)) return
        if (difference < 0) next()
        else previous()
      }}>
      <StoryArt look={current.look}/>
      {current.image && <div className="wrapped-cover-art" aria-hidden="true"><Cover image={current.image}/></div>}
      <div className="wrapped-card-body">
        {current.emblem && <div className="wrapped-emblem" aria-hidden="true">{current.emblem}</div>}
        <div className="wrapped-caption">{current.label}</div>
        <StoryHeadline value={current.value} counter={current.counter}/>
        {current.detail && <p>{current.detail}</p>}
        {current.list && <ol className="wrapped-ranking">{current.list.map((line, step) => <li key={step}
          style={{ '--rank-width': `${Math.max(10, (current.scores?.[step] ?? 0) / highScore * 100)}%`,
            '--rank-delay': `${100 + step * 105}ms` } as CSSProperties}><span>{line}</span></li>)}</ol>}
        {current.content}
      </div>
    </section>
    <footer className="wrapped-controls">
      <IconButton label={t('Poprzednia plansza', 'Previous slide')} onClick={previous} disabled={index === 0 || share}><ArrowLeft size={19}/></IconButton>
      <IconButton label={autoplay ? t('Wstrzymaj plansze', 'Pause slides') : t('Odtwarzaj plansze', 'Play slides')} onClick={() => setAutoplay(value => !value)}
        pressed={autoplay} disabled={index === finish || share}>{autoplay ? <Pause size={18}/> : <Play size={18}/>}</IconButton>
      <IconButton label={t('Następna plansza', 'Next slide')} onClick={next} disabled={index === finish || share}><ArrowRight size={19}/></IconButton>
      <button type="button" className="button subtle" aria-expanded={share} onClick={() => setShare(value => !value)}>
        <Share2 size={16}/>{t('Udostępnij', 'Share')}</button>
      {index === finish && <button type="button" className="button subtle" onClick={replay} disabled={share}><RotateCcw size={16}/>{t('Obejrzyj ponownie', 'Replay')}</button>}
      {index === finish && !demo && <button type="button" className="button primary" onClick={save} disabled={share}>{t('Zapisz moje TOP 100', 'Save my Top 100')}</button>}
    </footer>
    {share && <section className="wrapped-share">
      <h3>{t('Podgląd grafiki', 'Image preview')}</h3>
      <div className="wrapped-share-grid">
        {image && <img src={image} alt={t('Podgląd karty do udostępnienia', 'Share card preview')}/>}
        <div>
          <label className="setting-row">{t('Proporcje', 'Aspect ratio')} <select value={ratio} onChange={event => setRatio(event.target.value as Ratio)}>
            {Object.keys(ratios).map(value => <option key={value}>{value}</option>)}</select></label>
          {([['track', t('Ukryj utwory', 'Hide tracks')], ['artist', t('Ukryj wykonawców', 'Hide artists')],
            ['playlist', t('Ukryj playlistę', 'Hide playlist')], ['detail', t('Ukryj statystyki', 'Hide stats')]] as const).map(([field, label]) =>
            <label key={field} className="setting-row">{label}<input type="checkbox" checked={redact[field]}
              onChange={event => setRedact({ ...redact, [field]: event.target.checked })}/></label>)}
          <div className="button-row">
            <a className="button primary" href={image || undefined} download={`MixStream-Wrapped-${year}.png`}><ArrowDownToLine size={17}/> PNG</a>
            {typeof navigator.canShare === 'function' && <button className="button subtle" onClick={() => void shareImage()}>{t('Udostępnij plik', 'Share image')}</button>}
          </div>
          <p role="status">{shareStatus}</p>
        </div>
      </div>
    </section>}
  </dialog>
}
