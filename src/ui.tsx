import {
  AudioLines, ChevronDown, ChevronUp, Cloud, GripVertical, ListMusic, ListPlus, MoreHorizontal,
  Play, Trash2, X, PlaySquare,
} from 'lucide-react'
import { useEffect, useRef, type PropsWithChildren, type ReactNode } from 'react'
import { formatTime, type Metadata, type Platform, type QueueEntry, type Song } from './model'

export type Translate = (pl: string, en: string) => string
export const APP_NAME = 'MixStream'

export function Cover({ image, className = '' }: { image?: string; className?: string }) {
  return <div className={'cover ' + className}>
    {image && <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer"
      onError={event => { event.currentTarget.hidden = true }} />}
    <AudioLines aria-hidden="true" />
  </div>
}

export function PlatformTag({ source }: { source: Platform }) {
  return <span className={'platform ' + source}>
    {source === 'youtube' ? <PlaySquare size={15} /> : <Cloud size={15} />}
    {source === 'youtube' ? 'YouTube' : 'SoundCloud'}
  </span>
}

export function IconButton({ label, children, onClick, active, disabled, className = '', pressed, expanded }:
  PropsWithChildren<{ label: string; onClick: () => void; active?: boolean; disabled?: boolean;
    className?: string; pressed?: boolean; expanded?: boolean }>) {
  return <button type="button" className={'icon-button ' + (active ? 'active ' : '') + className}
    title={label} aria-label={label} onClick={onClick} disabled={disabled}
    aria-pressed={pressed} aria-expanded={expanded}>{children}</button>
}

export function Dialog({ title, close, children, t }: PropsWithChildren<{ title: string; close: () => void; t: Translate }>) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); close() }}>
    <header className="dialog-heading">
      <h2>{title}</h2><IconButton label={t('Zamknij', 'Close')} onClick={close}><X size={20} /></IconButton>
    </header>
    {children}
  </dialog>
}

export type MenuItem = { label: string; action: () => void; icon?: ReactNode; disabled?: boolean }
export function Menu({ items, label, align = 'right' }: { items: MenuItem[]; label: string; align?: 'right' | 'left' }) {
  const ref = useRef<HTMLDetailsElement>(null)
  return <details ref={ref} className={'menu ' + align} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
  }} onKeyDown={event => {
    if (event.key === 'Escape' && ref.current?.open) {
      ref.current.open = false
      ref.current.querySelector('summary')?.focus()
      event.stopPropagation()
    }
  }}>
    <summary className="icon-button" aria-label={label} title={label}><MoreHorizontal size={19} /></summary>
    <div className="menu-items">
      {items.map(item => <button key={item.label} type="button" disabled={item.disabled} onClick={() => {
        ref.current!.open = false
        item.action()
      }}>{item.icon}{item.label}</button>)}
    </div>
  </details>
}

export function SongLabel({ song, metadata }: { song: Song; metadata?: Metadata }) {
  const path = new URL(song.url).pathname.split('/').filter(Boolean).at(-1)
  let fallback = path || song.id
  try { fallback = decodeURIComponent(fallback) } catch { /* Use the original URL segment. */ }
  return <span className="song-label">
    <strong>{metadata?.title || fallback.replaceAll('-', ' ')}</strong>
    {metadata?.artist && <small>{metadata.artist}</small>}
  </span>
}

export function dragProps(id: string, group: string, drop: (entry: string) => void) {
  return {
    onDragOver: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes(group)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
    },
    onDrop: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes(group)) return
      event.preventDefault()
      const from = event.dataTransfer.getData(group)
      if (from && from !== id) drop(from)
    },
  }
}
export function DragHandle({ id, group, label }: { id: string; group: string; label: string }) {
  return <span className="drag-handle" title={label} draggable onDragStart={event => {
    event.dataTransfer.setData(group, id)
    event.dataTransfer.effectAllowed = 'move'
  }}><GripVertical size={17} aria-hidden="true" /></span>
}

export function QueuePanel({ t, close, clear, history, current, upcoming, info, activate, reorder, remove,
  playNext, saveSong, add, auto, supports, toggleAuto }: {
  t: Translate; close(): void; clear(): void; history: QueueEntry[]; current: QueueEntry | null
  upcoming: QueueEntry[]; info(song: Song): Metadata | undefined; activate(id: string): void
  reorder(id: string, index: number): void; remove(id: string): void; playNext(id: string): void
  saveSong(song: Song): void; add(): void; auto: boolean; supports: boolean; toggleAuto(): void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const now = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!now.current || !scroll.current) return
    const panel = scroll.current
    panel.scrollTop += now.current.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientHeight / 3
  }, [current?.id])

  const group = 'application/x-mixstream-queue'
  function queueRow(entry: QueueEntry, index = -1, active = false) {
    const data = info(entry.song)
    return <li key={entry.id} ref={active ? now : undefined} aria-current={active ? 'true' : undefined}
      className={'queue-row ' + (active ? 'current' : '')} {...(index >= 0 ? dragProps(entry.id, group, id => reorder(id, index)) : {})}>
      {index >= 0 && <DragHandle id={entry.id} group={group} label={t('Przeciągnij, aby zmienić kolejność', 'Drag to reorder')} />}
      <button className="queue-track" onClick={() => activate(entry.id)}>
        <Cover image={data?.image} />
        <span className="queue-label"><SongLabel song={entry.song} metadata={data} />
          <PlatformTag source={entry.song.source} />
        </span>
        <span className="queue-duration">{data?.duration ? formatTime(data.duration) : '–'}</span>
      </button>
      {active ? <Play size={15} className="now-icon" /> : <Menu label={t('Opcje w kolejce', 'Queue options')} items={[
        ...(index >= 0 ? [
          { label: t('Odtwórz jako następny', 'Play next'), action: () => playNext(entry.id), icon: <ListPlus size={16} /> },
          { label: t('Przesuń wyżej', 'Move up'), action: () => reorder(entry.id, index - 1), disabled: index === 0, icon: <ChevronUp size={16} /> },
          { label: t('Przesuń niżej', 'Move down'), action: () => reorder(entry.id, index + 1), disabled: index === upcoming.length - 1, icon: <ChevronDown size={16} /> },
          { label: t('Usuń z kolejki', 'Remove from queue'), action: () => remove(entry.id), icon: <Trash2 size={16} /> },
        ] : []),
        { label: t('Zapisz w playliście', 'Save to playlist'), action: () => saveSong(entry.song), icon: <ListMusic size={16} /> },
      ]} />}
    </li>
  }
  return <section className="queue-panel" id="queue" role="region" aria-label={t('Kolejka odtwarzania', 'Playback queue')}>
    <header className="queue-header">
      <h2>{t('Kolejka odtwarzania', 'Playback queue')}</h2>
      <IconButton label={t('Zamknij kolejkę', 'Close queue')} onClick={close}><X size={19} /></IconButton>
    </header>
    <div className="queue-actions"><button className="button subtle" onClick={add}><ListPlus size={16} />{t('Dodaj z linku', 'Add from link')}</button>
      <button className="button text" onClick={clear} disabled={!upcoming.length}>{t('Wyczyść', 'Clear')}</button>
    </div>
    <div className="queue-scroll" ref={scroll}>
      {!!history.length && <>
        <h3>{t('Wcześniej odtwarzane', 'Previously played')}</h3>
        <ol className="queue-list past">{history.map(entry => queueRow(entry))}</ol>
      </>}
      {current && <><h3>{t('Teraz odtwarzane', 'Now playing')}</h3><ol className="queue-list">{queueRow(current, -1, true)}</ol></>}
      <h3>{t('Następne w kolejce', 'Up next')} <span>{upcoming.length}</span></h3>
      {upcoming.length ? <ol className="queue-list">{upcoming.map((entry, index) => queueRow(entry, index))}</ol> :
        <p className="muted">{t('Kolejka jest pusta.', 'Your queue is empty.')}</p>}
    </div>
    <label className="switch-row">
      <span>{t('Podobne utwory po zakończeniu', 'Similar tracks when the queue ends')}
        {!supports && <small>{t('Wymaga połączonego API.', 'Requires a connected API.')}</small>}</span>
      <input type="checkbox" role="switch" checked={auto} disabled={!supports} onChange={toggleAuto} />
    </label>
  </section>
}
