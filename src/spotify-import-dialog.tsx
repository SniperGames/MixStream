import { Check, ChevronLeft, ChevronRight, Play, Search } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { formatTime, type SongInfo } from './model'
import { searchYouTubeTracks, spotifyPlaylists, spotifyTrack, spotifyUrl, trackQuery, type SpotifyList } from './spotify-import'
import { Cover, Dialog, type Translate } from './ui'
import './spotify-import.css'

type Props = {
  t: Translate
  initialLink?: string
  available: boolean
  close(): void
  apply(items: SongInfo[], name: string | undefined, keep: boolean): number
  message(error: unknown): string
}

export function SpotifyImportDialog({ t, initialLink, available, close, apply, message }: Props) {
  const [link, setLink] = useState(initialLink ?? '')
  const [listOptions, setListOptions] = useState<SpotifyList[]>([])
  const [listIndex, setListIndex] = useState(0)
  const [list, setList] = useState<SpotifyList>()
  const [index, setIndex] = useState(0)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Record<number, { query: string; items: SongInfo[] }>>({})
  const [chosen, setChosen] = useState<Record<number, SongInfo>>({})
  const [preview, setPreview] = useState<string>()
  const [keep, setKeep] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [added, setAdded] = useState<{ count: number; duplicates: number }>()
  const pending = useRef<AbortController | null>(null)
  const track = list?.tracks[index]
  const selectedCount = Object.keys(chosen).length
  const spotify = spotifyUrl(link)
  const previewParams = new URLSearchParams({ autoplay: '1', playsinline: '1', enablejsapi: '1', origin: location.origin })

  useEffect(() => {
    function dismissHiddenPreview() {
      if (document.hidden) setPreview(undefined)
    }
    document.addEventListener('visibilitychange', dismissHiddenPreview)
    return () => {
      pending.current?.abort()
      document.removeEventListener('visibilitychange', dismissHiddenPreview)
    }
  }, [])

  async function search(target: number, value: string) {
    const term = value.trim()
    if (term.length < 2) return
    pending.current?.abort()
    const task = new AbortController()
    pending.current = task
    setPreview(undefined)
    setBusy(true)
    setError('')
    try {
      const items = await searchYouTubeTracks(term, task.signal)
      if (!task.signal.aborted) setResults(previous => ({ ...previous, [target]: { query: term, items } }))
    } catch (failure) {
      if (!task.signal.aborted) setError(message(failure))
    } finally {
      if (!task.signal.aborted) setBusy(false)
    }
  }

  function startReview(value: SpotifyList) {
    setList(value)
    setIndex(0)
    const term = trackQuery(value.tracks[0])
    setQuery(term)
    setResults({})
    setChosen({})
    void search(0, term)
  }

  async function readLink(event: FormEvent) {
    event.preventDefault()
    if (spotify?.kind !== 'track' || busy) return
    const task = new AbortController()
    pending.current = task
    setBusy(true)
    setError('')
    try {
      const value = await spotifyTrack(spotify.id, spotify.url, task.signal)
      if (!task.signal.aborted) startReview({ name: '', tracks: [value] })
    } catch (failure) {
      if (!task.signal.aborted) setError(message(failure))
    } finally {
      if (pending.current === task && !task.signal.aborted) setBusy(false)
    }
  }

  async function readExport(file: File) {
    const task = new AbortController()
    pending.current = task
    setBusy(true)
    setError('')
    setListOptions([])
    try {
      if (file.size > 5 * 1024 * 1024) {
        setError(t('Wybierz pojedynczy plik playlist Spotify do 5 MB.', 'Choose an individual Spotify playlist file up to 5 MB.'))
        return
      }
      const options = spotifyPlaylists(await file.text())
      if (task.signal.aborted) return
      if (!options.length) throw new Error('Empty Spotify playlist export')
      setListOptions(options)
      setListIndex(0)
    } catch {
      if (!task.signal.aborted) setError(t('Wybierz plik Playlist.json z eksportu danych Spotify.', 'Choose a Playlist.json file from your Spotify data export.'))
    } finally {
      if (!task.signal.aborted) setBusy(false)
    }
  }

  function showTrack(target: number) {
    if (!list || !list.tracks[target]) return
    pending.current?.abort()
    setBusy(false)
    setError('')
    setPreview(undefined)
    setIndex(target)
    const previous = results[target]
    const term = previous?.query ?? trackQuery(list.tracks[target])
    setQuery(term)
    if (!previous) void search(target, term)
  }

  function select(item: SongInfo) {
    setChosen(previous => ({ ...previous, [index]: item }))
  }

  function save() {
    const items = list?.tracks.flatMap((_, position) => chosen[position] ?? []) ?? []
    if (!items.length || added) return
    pending.current?.abort()
    setPreview(undefined)
    setBusy(false)
    setError('')
    const count = apply(items, list?.name || undefined, keep)
    setAdded({ count, duplicates: items.length - count })
  }

  return <Dialog t={t} close={close} title={t('Importuj ze Spotify', 'Import from Spotify')}>
    <div className="spotify-import">
      {added ? <>
        <p role="status">{t('Dodano utwory', 'Tracks added')} · {added.count}
          {added.duplicates > 0 && <> · {t('Pominięte duplikaty', 'Duplicates skipped')} · {added.duplicates}</>}</p>
        <div className="dialog-actions"><button className="button primary" onClick={close}>{t('Gotowe', 'Done')}</button></div>
      </> : !list || !track ? <>
        {!available && <p className="muted">{t('Zaloguj się do MixStream, aby wyszukiwać utwory na YouTube.',
          'Sign in to MixStream to find tracks on YouTube.')}</p>}
        <form onSubmit={readLink}>
          <label>{t('Link do utworu Spotify', 'Spotify track link')}
            <input autoFocus type="url" placeholder="https://open.spotify.com/track/…" value={link} disabled={busy}
              onChange={event => setLink(event.target.value)} />
          </label>
          <button className="button subtle" disabled={busy || !available || spotify?.kind !== 'track'}>
            <Search size={16} />{t('Znajdź wersje na YouTube', 'Find versions on YouTube')}
          </button>
        </form>
        <div className="spotify-file">
          <label>{t('Playlista z eksportu danych Spotify', 'Playlist from your Spotify data export')}
            <input type="file" accept=".json,application/json" disabled={busy || !available} onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void readExport(file)
            }} />
          </label>
          <small className="muted">{t('Wybierz plik Playlist.json lub Playlist1.json z rozpakowanego eksportu.',
            'Choose Playlist.json or Playlist1.json from your extracted data export.')}{' '}
            <a href="https://support.spotify.com/article/understanding-your-data/" target="_blank" rel="noreferrer">
              {t('Jak pobrać dane Spotify', 'How to download your Spotify data')}
            </a>
          </small>
          {spotify?.kind === 'playlist' && <p className="muted">{t('Do wczytania playlisty użyj pliku z eksportu.',
            'Use an export file to load this playlist.')}</p>}
          {listOptions.length > 0 && <>
            <label>{t('Wybierz playlistę', 'Choose a playlist')}
              <select value={listIndex} onChange={event => setListIndex(Number(event.target.value))}>
                {listOptions.map((option, position) => <option key={position} value={position}>{option.name} ({option.tracks.length})</option>)}
              </select>
            </label>
            <button type="button" className="button primary" onClick={() => startReview(listOptions[listIndex])}>
              {t('Przejdź do wyboru utworów', 'Review tracks')}
            </button>
          </>}
        </div>
      </> : <>
        <div className="spotify-review-original">
          {list.name && <span className="muted">{list.name}</span>}
          <strong>{track.title}</strong>
          {track.artist && <span>{track.artist}</span>}
          {track.url && <a href={track.url} target="_blank" rel="noreferrer">{t('Otwórz oryginał w Spotify', 'Open original in Spotify')}</a>}
        </div>
        {list.tracks.length > 1 && <div className="spotify-review-nav">
          <button type="button" className="icon-button" disabled={index === 0} onClick={() => showTrack(index - 1)}
            aria-label={t('Poprzedni utwór do dopasowania', 'Previous track to match')}><ChevronLeft size={19} /></button>
          <label>{t('Utwór z playlisty', 'Playlist track')}
            <select value={index} onChange={event => showTrack(Number(event.target.value))}>
              {list.tracks.map((entry, position) => <option key={position} value={position}>
                {position + 1}. {entry.title}{chosen[position] ? ' ✓' : ''}
              </option>)}
            </select>
          </label>
          <button type="button" className="icon-button" disabled={index === list.tracks.length - 1} onClick={() => showTrack(index + 1)}
            aria-label={t('Następny utwór do dopasowania', 'Next track to match')}><ChevronRight size={19} /></button>
        </div>}
        <form className="spotify-search" onSubmit={event => { event.preventDefault(); void search(index, query) }}>
          <label>{t('Szukaj w YouTube', 'Search YouTube')}
            <input type="search" maxLength={200} value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <button className="button subtle" disabled={busy || query.trim().length < 2}><Search size={16} />{t('Szukaj', 'Search')}</button>
        </form>
        {chosen[index] && <p className="spotify-choice">
          {t('Wybrano', 'Selected')} · {chosen[index].metadata.title}
          <button className="button subtle" type="button" onClick={() => setChosen(previous => {
            const next = { ...previous }
            delete next[index]
            return next
          })}>{t('Cofnij wybór', 'Undo selection')}</button>
        </p>}
        {!busy && !error && results[index]?.items.length === 0 && <p role="status" className="muted">
          {t('Brak wyników do odtworzenia. Spróbuj podać tytuł i wykonawcę.', 'No playable matches. Try searching by track title and artist.')}</p>}
        <ul className="spotify-results">
          {results[index]?.items.map(item => {
            const id = item.song.id
            const opened = preview === id
            const selected = chosen[index]?.song.id === id
            return <li key={id}>
              <div className="spotify-result">
                <button className="spotify-preview-button" type="button" aria-expanded={opened}
                  aria-label={t('Odsłuchaj', 'Preview') + ' ' + item.metadata.title}
                  onClick={() => setPreview(opened ? undefined : id)}>
                  <Cover image={item.metadata.image} />
                  <span><strong>{item.metadata.title}</strong>
                    <small>{item.metadata.artist}{item.metadata.duration > 0 && ' · ' + formatTime(item.metadata.duration)}</small></span>
                  <Play size={16} />
                </button>
                <button type="button" className="button subtle" onClick={() => select(item)}
                  aria-label={t('Wybierz', 'Select') + ' ' + item.metadata.title} aria-pressed={selected}>
                  {selected ? <><Check size={16} />{t('Wybrano', 'Selected')}</> : t('Wybierz', 'Select')}
                </button>
              </div>
              {opened && <iframe className="spotify-preview" src={'https://www.youtube-nocookie.com/embed/' + id + '?' + previewParams}
                title={t('Podgląd YouTube', 'YouTube preview') + ' · ' + item.metadata.title}
                allow="autoplay; encrypted-media; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />}
            </li>
          })}
        </ul>
        <label className="check"><input type="checkbox" checked={keep} onChange={event => setKeep(event.target.checked)} />
          {t('Zachowaj duplikaty', 'Keep duplicates')}</label>
        <div className="dialog-actions">
          <button type="button" className="button subtle" onClick={close}>{t('Anuluj', 'Cancel')}</button>
          <button type="button" className="button primary" onClick={save} disabled={!selectedCount}>
            {t('Dodaj wybrane', 'Add selected')} ({selectedCount})
          </button>
        </div>
      </>}
      {busy && <p role="status" className="muted">{track ? t('Szukam wersji na YouTube…', 'Looking for versions on YouTube…') :
        t('Wczytuję dane Spotify…', 'Loading Spotify data…')}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
    </div>
  </Dialog>
}
