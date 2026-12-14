import { ArrowDownToLine, ArrowLeft, ArrowRight, Pause, Play, RotateCcw, Share2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IconButton, type Translate } from './ui'
import { clockText, type Report } from './listening-report'
import type { Song } from './model'
import type { Device } from './listening'

type Card = { label: string; value: string; detail?: string; list?: string[]; content?: ReactNode; sensitive?: 'track' | 'artist' | 'playlist' }
const tones = ['#55336e', '#653d55', '#3a386c', '#773b3d', '#2b5560', '#463269']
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

export function WrappedStory({ result, year, locale, t, title, listName, close, save, demo = false, live = false, coverage }: {
  result: Report; year: number; locale: string; t: Translate; title(song: Song): string; listName(id: string): string
  close(): void; save(): void; demo?: boolean; live?: boolean; coverage?: string
}) {
  const [index, setIndex] = useState(0)
  const [autoplay, setAutoplay] = useState(false)
  const [share, setShare] = useState(false)
  const [ratio, setRatio] = useState<Ratio>('9:16')
  const [redact, setRedact] = useState({ track: true, artist: true, playlist: true, detail: false })
  const [shareStatus, setShareStatus] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const touch = useRef<number | null>(null)
  const p = (n: number) => new Intl.NumberFormat(locale).format(n)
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
    { label: t('Twoja historia słuchania', 'Your listening story'), value: String(year), detail: coverage },
    { label: t('Czas słuchania', 'Time listened'), value: clockText(result.ms, locale), detail: 'SoundCloud' },
    { label: t('Zaliczone odtworzenia', 'Counted plays'), value: p(result.counted), detail: t('Utwory, które osiągnęły próg słuchania', 'Tracks that met the listening threshold') },
    { label: t('Dostępne źródło statystyk', 'Source covered'), value: 'SoundCloud', detail: t('Czas YouTube jest niedostępny', 'YouTube listening time is unavailable') },
    ...(top ? [{ label: t('Utwór roku', 'Track of the year'), value: title(top.song), detail: clockText(top.ms, locale), sensitive: 'track' as const }] : []),
    { label: t('Najchętniej słuchane utwory', 'Most listened tracks'), value: `TOP ${tracks.length}`, list: tracks, sensitive: 'track' },
    ...(artist ? [
      { label: t('Wykonawca roku', 'Artist of the year'), value: artist.key, detail: clockText(artist.ms, locale), sensitive: 'artist' as const },
      { label: t('Najchętniej słuchani wykonawcy', 'Most listened artists'), value: `TOP ${artists.length}`, list: artists, sensitive: 'artist' as const },
    ] : []),
    ...(playlist ? [{ label: t('Ulubiona playlista', 'Favourite playlist'), value: listName(playlist.key), detail: clockText(playlist.ms, locale), sensitive: 'playlist' as const }] : []),
    { label: t('Kalendarz muzyczny', 'Listening calendar'), value: t(`Dni słuchania · ${p(result.days.size)}`, `Days listened · ${p(result.days.size)}`),
      content: <ListeningCalendar days={result.days} t={t} locale={locale} /> },
    ...(result.bestDay ? [{ label: t('Rekordowy dzień', 'Biggest listening day'), value: clockText(result.bestDay[1], locale), detail: result.bestDay[0] }] : []),
    { label: t('Najdłuższa sesja', 'Longest session'), value: clockText(result.bestSession, locale) },
    ...(hours !== undefined ? [{ label: t('Ulubiona pora', 'Favourite hour'), value: `${String(hours).padStart(2, '0')}:00` }] : []),
    ...(result.bestDevice ? [{ label: t('Ulubione urządzenie', 'Most used device'), value: deviceName(result.bestDevice[0], t) }] : []),
    { label: t('Muzyczna osobowość', 'Listening personality'), value: personality },
    { label: t('Twoje podsumowanie', 'Your year in review'), value: clockText(result.ms, locale),
      detail: t(`${p(result.counted)} odtworzeń na SoundCloud · ${personality}`, `${p(result.counted)} SoundCloud plays · ${personality}`),
      content: <div className="wrapped-final-ranks"><ol>{tracks.map(name => <li key={name}>{name}</li>)}</ol>
        <ol>{artists.map(name => <li key={name}>{name}</li>)}</ol></div> },
  ]
  const finish = cards.length - 1
  const current = cards[index] ?? cards[finish]
  const tone = tones[index % tones.length]
  const next = () => setIndex(value => Math.min(finish, value + 1))
  const previous = () => setIndex(value => Math.max(0, value - 1))
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    if (!autoplay || share || index >= finish) return
    const nextCard = setTimeout(next, 9000)
    return () => clearTimeout(nextCard)
  }, [autoplay, share, index, finish])
  function exportedCard(): Card {
    if (redact.detail) return { label: 'MixStream', value: String(year) }
    if (current.sensitive && redact[current.sensitive]) return { label: current.label, value: String(year) }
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
      <IconButton label={t('Zamknij', 'Close')} onClick={close}><X size={21}/></IconButton>
    </header>
    <div className="wrapped-progress" aria-label={t('Wybierz planszę', 'Choose a slide')}>
      {cards.map((card, step) => <button key={card.label} type="button" aria-label={card.label} aria-current={step === index ? 'step' : undefined}
        data-viewed={step <= index} onClick={() => setIndex(step)} />)}
    </div>
    <section key={index} className="wrapped-slide" style={{ '--tone': tone } as React.CSSProperties} aria-live={autoplay ? 'off' : 'polite'}
      onTouchStart={event => { touch.current = event.touches[0]?.clientX ?? null }}
      onTouchEnd={event => {
        if (touch.current === null) return
        const difference = (event.changedTouches[0]?.clientX ?? touch.current) - touch.current
        touch.current = null
        if (difference < -50) next()
        if (difference > 50) previous()
      }}>
      <div className="wrapped-wave" aria-hidden="true">{waveform.map((value, step) =>
        <i key={step} style={{ height: `${value}%`, '--delay': `${step * 28}ms` } as React.CSSProperties} />)}</div>
      <div className="wrapped-caption">{current.label}</div>
      <h2>{current.value}</h2>
      {current.detail && <p>{current.detail}</p>}
      {current.list && <ol>{current.list.map((line, n) => <li key={n}>{line}</li>)}</ol>}
      {current.content}
    </section>
    <footer className="wrapped-controls">
      <IconButton label={t('Poprzednia plansza', 'Previous slide')} onClick={previous} disabled={index === 0}><ArrowLeft size={19}/></IconButton>
      <IconButton label={autoplay ? t('Wstrzymaj plansze', 'Pause slides') : t('Odtwarzaj plansze', 'Play slides')} onClick={() => setAutoplay(value => !value)}
        pressed={autoplay} disabled={index === finish}>{autoplay ? <Pause size={18}/> : <Play size={18}/>}</IconButton>
      <IconButton label={t('Następna plansza', 'Next slide')} onClick={next} disabled={index === finish}><ArrowRight size={19}/></IconButton>
      <button type="button" className="button subtle" onClick={() => setShare(value => !value)}><Share2 size={16}/>{t('Udostępnij', 'Share')}</button>
      {index === finish && <button type="button" className="button subtle" onClick={() => setIndex(0)}><RotateCcw size={16}/>{t('Obejrzyj ponownie', 'Replay')}</button>}
      {index === finish && !demo && <button type="button" className="button primary" onClick={save}>{t('Zapisz moje TOP 100', 'Save my Top 100')}</button>}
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
