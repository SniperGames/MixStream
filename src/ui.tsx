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
    {image && <img key={image} src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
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
  const dismiss = () => {
    ref.current?.close()
    close()
  }
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); dismiss() }}>
    <header className="dialog-heading">
      <h2>{title}</h2><IconButton label={t('Zamknij', 'Close')} onClick={dismiss}><X size={20} /></IconButton>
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

export function DragHandle({ group, label, onMove }: {
  group: string; label: string; onMove(index: number): void
}) {
  type Drag = { x: number; y: number; pointer: number; moved: boolean; scroll: HTMLElement | null }
  const drag = useRef<Drag | null>(null)
  const target = useRef<HTMLElement | null>(null)
  const animation = useRef(0)
  function findTarget(x: number, y: number) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-reorder-group]')
    const candidate = row?.dataset.reorderGroup === group ? row : null
    if (candidate === target.current) return
    target.current?.classList.remove('drop-target')
    target.current = candidate
    candidate?.classList.add('drop-target')
  }
  function stop() {
    cancelAnimationFrame(animation.current)
    target.current?.classList.remove('drop-target')
    target.current = null
    drag.current = null
  }
  useEffect(() => stop, [])
  function follow() {
    const moving = drag.current
    if (!moving) return
    const box = moving.scroll?.getBoundingClientRect()
    if (box && moving.y >= box.top - 10 && moving.y <= box.bottom + 10) {
      if (moving.y < box.top + 27) moving.scroll!.scrollTop -= 9
      if (moving.y > box.bottom - 27) moving.scroll!.scrollTop += 9
    }
    findTarget(moving.x, moving.y)
    animation.current = requestAnimationFrame(follow)
  }
  return <span className="drag-handle" title={label} aria-hidden="true"
    onPointerDown={event => {
      if (event.button !== 0 || drag.current) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = {
        x: event.clientX, y: event.clientY, pointer: event.pointerId, moved: false,
        scroll: event.currentTarget.closest('.queue-scroll, .content'),
      }
    }}
    onPointerMove={event => {
      const current = drag.current
      if (!current || current.pointer !== event.pointerId) return
      if (!current.moved && Math.hypot(current.x - event.clientX, current.y - event.clientY) < 5) return
      current.x = event.clientX
      current.y = event.clientY
      if (!current.moved) { current.moved = true; follow() }
    }}
    onPointerUp={event => {
      const current = drag.current
      if (!current || current.pointer !== event.pointerId) return
      if (current.moved) findTarget(event.clientX, event.clientY)
      const index = target.current ? Number(target.current.dataset.reorderIndex) : -1
      stop()
      if (Number.isInteger(index) && index >= 0) onMove(index)
    }}
    onPointerCancel={stop} onLostPointerCapture={stop}>
    <GripVertical size={17} />
  </span>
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
      className={'queue-row ' + (active ? 'current' : '')}
      data-reorder-group={index >= 0 ? group : undefined} data-reorder-index={index >= 0 ? index : undefined}>
      {index >= 0 && <DragHandle group={group} onMove={to => reorder(entry.id, to)} label={t('Przeciągnij, aby zmienić kolejność', 'Drag to reorder')} />}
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
