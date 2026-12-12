import { useEffect, useRef, type RefObject } from 'react'
import { type QueueEntry } from './model'
import { loadSoundCloud, loadYouTube, soundFrame, soundInfo } from './providers'
import type { SongInfo } from './model'

export type Adapter = {
  play(): void
  pause(): void
  seek(seconds: number): void
  volume(value: number): void
}
type Props = {
  entry: QueueEntry
  start: number
  auto: boolean
  volume: number
  adapter: RefObject<Adapter | null>
  onStatus(status: 'ready' | 'playing' | 'paused' | 'blocked' | 'ended' | 'error'): void
  onTime(position: number, duration?: number): void
  onSeek(position: number): void
  onInfo(info: SongInfo): void
}

export function SourcePlayer(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const { entry } = props
  useEffect(() => {
    const node = host.current!
    const { start } = latest.current
    const song = entry.song
    let disposed = false
    let ready = false
    let seek = start
    let pausedByUser = false
    let waiting = 0
    let dispose = () => {}
    let autoplayTimer: ReturnType<typeof setTimeout> | null = null
    let retryWhenVisible = false
    const timeout = setTimeout(() => { if (!ready) report('error') }, 16000)
    const report: Props['onStatus'] = status => { if (!disposed) latest.current.onStatus(status) }
    const time: Props['onTime'] = (value, duration) => { if (!disposed) latest.current.onTime(value, duration) }
    function cancelPlaybackAttempt() {
      if (autoplayTimer) clearTimeout(autoplayTimer)
      autoplayTimer = null
      retryWhenVisible = false
    }
    function playbackBlocked() {
      cancelPlaybackAttempt()
      if (disposed) return
      retryWhenVisible = document.hidden
      report('blocked')
    }
    function playWithFallback(startPlayback: () => void) {
      cancelPlaybackAttempt()
      autoplayTimer = setTimeout(playbackBlocked, 6000)
      startPlayback()
    }
    function retryAfterTabChange() {
      if (!document.hidden && retryWhenVisible) latest.current.adapter.current?.play()
    }
    document.addEventListener('visibilitychange', retryAfterTabChange)
    function markReady(adapter: Adapter) {
      ready = true
      clearTimeout(timeout)
      latest.current.adapter.current = adapter
      adapter.volume(latest.current.volume)
      report('ready')
      if (latest.current.auto && !pausedByUser) adapter.play()
    }

    if (song.source === 'youtube') {
      void loadYouTube().then(() => {
        if (disposed) return
        const mount = document.createElement('div')
        node.append(mount)
        const player = new window.YT!.Player(mount, {
          host: 'https://www.youtube-nocookie.com',
          width: '100%', height: '100%',
          playerVars: { origin: location.origin, playsinline: 1, autoplay: 0 },
          events: {
            onReady({ target }) {
              const args = { videoId: song.id, startSeconds: start }
              if (disposed) return
              const controls = {
                play() {
                  playWithFallback(() => {
                    if (!waiting) { waiting = 1; target.loadVideoById(args) }
                    else target.playVideo()
                  })
                },
                pause() {
                  pausedByUser = true
                  cancelPlaybackAttempt()
                  target.pauseVideo()
                },
                seek(seconds: number) { target.seekTo(seconds, true) },
                volume(value: number) { target.setVolume(value) },
              }
              if (!latest.current.auto) { waiting = 1; target.cueVideoById(args) }
              markReady(controls)
            },
            onStateChange({ data }) {
              if (disposed) return
              if (data === 1) {
                cancelPlaybackAttempt()
                report('playing')
              }
              if (data === 2 && !retryWhenVisible) {
                cancelPlaybackAttempt()
                if (ready) time(player.getCurrentTime(), player.getDuration())
                report('paused')
              }
              if (data === 0) {
                cancelPlaybackAttempt()
                report('ended')
              }
            },
            onError() {
              cancelPlaybackAttempt()
              report('error')
            },
            onAutoplayBlocked: playbackBlocked,
          },
        })
        const interval = window.setInterval(() => {
          if (!ready) return
          const duration = player.getDuration()
          if (duration > 0) time(player.getCurrentTime(), duration)
        }, 350)
        dispose = () => {
          window.clearInterval(interval)
          player.destroy()
        }
      }).catch(() => report('error'))
    } else {
      void loadSoundCloud().then(() => {
        if (disposed) return
        const frame = document.createElement('iframe')
        frame.src = soundFrame(song.url)
        frame.title = 'SoundCloud'
        frame.allow = 'autoplay'
        node.append(frame)
        const widget = window.SC!.Widget(frame)
        const events = window.SC!.Widget.Events
        let first = true
        widget.bind(events.READY, () => {
          widget.getCurrentSound(row => {
            if (disposed) return
            const item = row && soundInfo(row, song.origin)
            if (item) latest.current.onInfo(item)
          })
          markReady({
            play: () => playWithFallback(() => widget.play()),
            pause() { pausedByUser = true; cancelPlaybackAttempt(); widget.pause() },
            seek(seconds) { seek = seconds; widget.seekTo(seconds * 1000) },
            volume: value => widget.setVolume(value),
          })
        })
        widget.bind(events.PLAY, () => {
          cancelPlaybackAttempt()
          if (first && seek > 0) widget.seekTo(seek * 1000)
          first = false
          report('playing')
          widget.getDuration(ms => time(seek, ms / 1000))
        })
        widget.bind(events.PAUSE, () => {
          if (retryWhenVisible) return
          cancelPlaybackAttempt()
          report('paused')
          widget.getPosition(ms => { if (!disposed && !first) latest.current.onSeek(ms / 1000) })
        })
        widget.bind(events.PLAY_PROGRESS, data => time(data.currentPosition / 1000))
        if (events.SEEK) widget.bind(events.SEEK, data => {
          if (!disposed && Number.isFinite(data.currentPosition)) latest.current.onSeek(data.currentPosition / 1000)
        })
        widget.bind(events.FINISH, () => report('ended'))
        widget.bind(events.ERROR, () => { cancelPlaybackAttempt(); report('error') })
        dispose = () => {
          Object.values(events).forEach(event => widget.unbind(event))
          frame.remove()
        }
      }).catch(() => report('error'))
    }
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', retryAfterTabChange)
      clearTimeout(timeout)
      cancelPlaybackAttempt()
      latest.current.adapter.current = null
      dispose()
      node.replaceChildren()
    }
  }, [entry.id, entry.song])
  useEffect(() => { props.adapter.current?.volume(props.volume) }, [props.volume, props.adapter])
  return <div ref={host} className={'source-frame ' + entry.song.source} />
}
