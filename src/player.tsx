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
export type SourceStatus = 'ready' | 'playing' | 'paused' | 'blocked' | 'ended' | 'error' | 'failed'
type Props = {
  entry: QueueEntry
  active: boolean
  youtubeQueue: QueueEntry[]
  onYouTubeTrack(entryId: string): void
  start: number
  restored: boolean
  auto: boolean
  volume: number
  adapter: RefObject<Adapter | null>
  onStatus(status: SourceStatus): void
  onTime(position: number, duration?: number): void
  onSeek(position: number): void
  onSoundProgress(entryId: string, position: number, duration: number): void
  onSoundDiscontinuity(): void
  onInfo(info: SongInfo): void
}

export function SourcePlayer(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const youtubeSync = useRef<() => void>(() => {})
  const ownAdapter = useRef<Adapter | null>(null)
  const wasActive = useRef(props.active)
  const preloadFailed = useRef<'error' | 'failed' | null>(null)
  const { entry } = props
  const sourceKey = entry.song.source === 'youtube' ? 'youtube' : entry.id
  const youtubeQueueKey = props.youtubeQueue.map(item => item.id).join(',')
  useEffect(() => {
    const node = host.current!
    const { start, restored } = latest.current
    const song = entry.song
    let disposed = false
    let failed = false
    let ready = false
    let seek = start
    let pausedByUser = false
    let dispose = () => {}
    let autoplayTimer: ReturnType<typeof setTimeout> | null = null
    let retryWhenVisible = false
    const timeout = setTimeout(() => {
      if (ready) return
      if (song.source === 'youtube') failYouTube()
      else report('error')
    }, 16000)
    const report: Props['onStatus'] = status => {
      if (disposed) return
      if (latest.current.active) latest.current.onStatus(status)
      else if (status === 'error' || status === 'failed') preloadFailed.current = status
    }
    const time: Props['onTime'] = (value, duration) => {
      if (!disposed && latest.current.active) latest.current.onTime(value, duration)
    }
    function cancelPlaybackAttempt() {
      if (autoplayTimer) clearTimeout(autoplayTimer)
      autoplayTimer = null
      retryWhenVisible = false
    }
    function failYouTube() {
      if (disposed || failed) return
      failed = true
      clearTimeout(timeout)
      cancelPlaybackAttempt()
      if (latest.current.adapter.current === ownAdapter.current) latest.current.adapter.current = null
      ownAdapter.current = null
      report('failed')
    }
    function callYouTube(operation: () => void) {
      if (disposed || failed) return
      try { operation() } catch { failYouTube() }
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
      if (latest.current.active && !document.hidden && retryWhenVisible) ownAdapter.current?.play()
    }
    document.addEventListener('visibilitychange', retryAfterTabChange)
    function markReady(adapter: Adapter, playOnReady = latest.current.auto) {
      ready = true
      clearTimeout(timeout)
      ownAdapter.current = adapter
      adapter.volume(latest.current.volume)
      if (failed || !latest.current.active) return
      wasActive.current = true
      latest.current.adapter.current = adapter
      report('ready')
      if (playOnReady && !pausedByUser) adapter.play()
    }

    if (song.source === 'youtube') {
      void loadYouTube().then(() => {
        if (disposed || failed) return
        const frame = document.createElement('iframe')
        const url = new URL('/embed/' + encodeURIComponent(latest.current.entry.song.id), 'https://www.youtube-nocookie.com')
        url.search = new URLSearchParams({ enablejsapi: '1', origin: location.origin, playsinline: '1' }).toString()
        frame.title = 'YouTube'
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
        frame.allowFullscreen = true
        frame.referrerPolicy = 'strict-origin-when-cross-origin'
        frame.src = url.href
        node.append(frame)
        let loaded: QueueEntry[] = []
        let index = 0
        let playing = false
        let resume: 'cued' | 'starting' | 'retrying' | undefined = restored ? 'cued' : undefined
        let advanceTimer: ReturnType<typeof setTimeout> | null = null

        function cancelAdvanceTimer() {
          if (advanceTimer) clearTimeout(advanceTimer)
          advanceTimer = null
        }
        function syncYouTube(forcePlay = false) {
          const { entry: current, youtubeQueue, start, auto } = latest.current
          if (current.id !== entry.id) resume = undefined
          const queue = typeof player.loadPlaylist === 'function' && youtubeQueue.length ? youtubeQueue : [current]
          const remaining = loaded.slice(index)
          const sameQueue = remaining.length === queue.length && remaining.every((item, offset) => item.id === queue[offset].id)
          if (!forcePlay && (sameQueue || (resume && autoplayTimer))) return

          // Reuse the active iframe. A YouTube run can advance inside the player,
          // without a fresh iframe or a new play command when the next video starts.
          const sameTrack = loaded[index]?.id === current.id
          const position = sameTrack && !resume ? player.getCurrentTime() : start
          const shouldPlay = forcePlay || (sameTrack ? playing : auto)
          if (shouldPlay && resume === 'cued') resume = 'starting'
          cancelAdvanceTimer()
          cancelPlaybackAttempt()
          loaded = queue
          index = 0
          if (queue.length > 1) {
            const ids = queue.map(item => item.song.id)
            if (shouldPlay) playWithFallback(() => player.loadPlaylist(ids, 0, position))
            else player.cuePlaylist(ids, 0, position)
          } else {
            const args = { videoId: current.song.id, startSeconds: position }
            if (shouldPlay) playWithFallback(() => player.loadVideoById(args))
            else player.cueVideoById(args)
          }
        }
        function syncPlayingIndex() {
          if (!latest.current.active || resume || loaded.length < 2) return
          const ids = player.getPlaylist()
          if (!ids?.length || ids.some((id, offset) => id !== loaded[offset]?.song.id)) return
          const nextIndex = player.getPlaylistIndex()
          const track = loaded[nextIndex]
          if (!track || nextIndex === index) return
          cancelAdvanceTimer()
          index = nextIndex
          latest.current.onYouTubeTrack(track.id)
        }

        const player = new window.YT!.Player(frame, {
          events: {
            onReady: ({ target }) => callYouTube(() => {
              youtubeSync.current = () => callYouTube(syncYouTube)
              markReady({
                play: () => callYouTube(() => {
                  if (resume && latest.current.entry.id === entry.id) {
                    resume = 'cued'
                    syncYouTube(true)
                  } else playWithFallback(() => target.playVideo())
                }),
                pause: () => callYouTube(() => {
                  pausedByUser = true
                  playing = false
                  if (resume) resume = 'cued'
                  cancelAdvanceTimer()
                  cancelPlaybackAttempt()
                  target.pauseVideo()
                }),
                seek: seconds => callYouTube(() => target.seekTo(seconds, true)),
                volume: value => callYouTube(() => target.setVolume(value)),
              }, false)
              youtubeSync.current()
            }),
            onStateChange: ({ data }) => callYouTube(() => {
              if (!latest.current.active) {
                if (data === 1) player.pauseVideo()
                return
              }
              if (data === 1) {
                const resumed = resume !== undefined
                resume = undefined
                cancelAdvanceTimer()
                cancelPlaybackAttempt()
                syncPlayingIndex()
                playing = true
                report('playing')
                if (resumed && loaded[index]?.id === latest.current.entry.id) syncYouTube()
              }
              if (data === 2 && !retryWhenVisible && (!resume || resume === 'cued')) {
                cancelPlaybackAttempt()
                playing = false
                if (ready && !resume) time(player.getCurrentTime(), player.getDuration())
                report('paused')
              }
              if (data === 3 && resume === 'cued') resume = 'starting'
              if (data === 0 && !resume) {
                playing = false
                cancelPlaybackAttempt()
                cancelAdvanceTimer()
                if (index + 1 < loaded.length) {
                  // YouTube usually advances immediately. Fall back to the app
                  // queue if the native playlist stops on an intermediate video.
                  advanceTimer = setTimeout(() => report('ended'), 8000)
                } else report('ended')
              }
            }),
            onError: ({ data }) => callYouTube(() => {
              cancelAdvanceTimer()
              cancelPlaybackAttempt()
              if (data === 153) { failYouTube(); return }
              if (resume && latest.current.active && latest.current.entry.id === entry.id) {
                if (resume === 'starting') {
                  resume = 'retrying'
                  syncYouTube(true)
                } else {
                  resume = 'cued'
                  playbackBlocked()
                }
                return
              }
              syncPlayingIndex()
              report('error')
            }),
            onAutoplayBlocked: () => callYouTube(() => {
              syncPlayingIndex()
              if (advanceTimer) {
                cancelAdvanceTimer()
                report('ended')
              } else playbackBlocked()
            }),
          },
        })
        const interval = window.setInterval(() => {
          if (!ready || !latest.current.active || resume) return
          callYouTube(() => {
            const duration = player.getDuration()
            if (duration > 0) time(player.getCurrentTime(), duration)
          })
        }, 350)
        dispose = () => {
          youtubeSync.current = () => {}
          cancelAdvanceTimer()
          window.clearInterval(interval)
          player.destroy()
        }
      }).catch(failYouTube)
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
        let soundPlaying = false
        let soundDuration = 0
        const discontinuity = () => {
          if (!disposed && latest.current.active) latest.current.onSoundDiscontinuity()
        }
        widget.bind(events.READY, () => {
          widget.getCurrentSound(row => {
            if (disposed) return
            const item = row && soundInfo(row, song.origin)
            if (item) latest.current.onInfo(item)
          })
          markReady({
            play: () => playWithFallback(() => widget.play()),
            pause() { pausedByUser = true; cancelPlaybackAttempt(); widget.pause() },
            seek(seconds) { discontinuity(); seek = seconds; widget.seekTo(seconds * 1000) },
            volume: value => widget.setVolume(value),
          })
        })
        widget.bind(events.PLAY, () => {
          cancelPlaybackAttempt()
          if (!latest.current.active) { widget.pause(); return }
          if (first && seek > 0) widget.seekTo(seek * 1000)
          first = false
          soundPlaying = true
          report('playing')
          widget.getDuration(ms => { soundDuration = ms / 1000; time(seek, soundDuration) })
        })
        widget.bind(events.PAUSE, () => {
          soundPlaying = false
          if (retryWhenVisible) return
          cancelPlaybackAttempt()
          report('paused')
          widget.getPosition(ms => { if (!disposed && latest.current.active && !first) latest.current.onSeek(ms / 1000) })
        })
        widget.bind(events.PLAY_PROGRESS, data => {
          const position = data.currentPosition / 1000
          time(position)
          if (soundPlaying && !disposed && latest.current.active) latest.current.onSoundProgress(entry.id, position, soundDuration)
        })
        if (events.SEEK) widget.bind(events.SEEK, data => {
          discontinuity()
          if (!disposed && latest.current.active && Number.isFinite(data.currentPosition)) latest.current.onSeek(data.currentPosition / 1000)
        })
        widget.bind(events.FINISH, () => { soundPlaying = false; report('ended') })
        widget.bind(events.ERROR, () => { soundPlaying = false; cancelPlaybackAttempt(); report('error') })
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
      if (latest.current.adapter.current === ownAdapter.current) latest.current.adapter.current = null
      ownAdapter.current = null
      preloadFailed.current = null
      try { dispose() } catch { /* The provider may already have detached its frame. */ }
      node.replaceChildren()
    }
  }, [sourceKey])
  useEffect(() => { youtubeSync.current() }, [entry.id, youtubeQueueKey])
  useEffect(() => {
    const previous = wasActive.current
    wasActive.current = props.active
    const controls = ownAdapter.current
    if (!props.active) {
      if (props.adapter.current === controls) props.adapter.current = null
      return
    }
    if (previous) return
    if (!controls) {
      if (preloadFailed.current) latest.current.onStatus(preloadFailed.current)
      return
    }
    props.adapter.current = controls
    latest.current.onStatus('ready')
    if (latest.current.auto) controls.play()
  }, [props.active, props.adapter])
  useEffect(() => { ownAdapter.current?.volume(props.volume) }, [props.volume])
  return <div ref={host} className={'source-frame ' + entry.song.source} />
}
