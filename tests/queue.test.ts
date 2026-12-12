import { describe, expect, it } from 'vitest'
import {
  blankSession, jumpNext, jumpPrevious, makeEntry, makePlaylist, move, normalizeState, parseSource,
  queueSong, selectQueue, setShuffle, startPlaylist, initial, type Song,
} from '../src/model'

const sound: Song = { source: 'soundcloud', id: 'soundcloud:tracks:1', url: 'https://soundcloud.com/mixstream/one' }
const youtube: Song = { source: 'youtube', id: '0123456789a', url: 'https://www.youtube.com/watch?v=0123456789a' }
const another: Song = { ...sound, id: 'soundcloud:tracks:2', url: 'https://soundcloud.com/mixstream/two' }
const list = { ...makePlaylist('Music'), tracks: [sound, youtube, another, youtube].map(makeEntry) }

describe('playback queue', () => {
  it('starts in playlist order, preserves duplicate occurrences, and moves upcoming tracks independently', () => {
    const session = startPlaylist(blankSession, list)
    expect(session.current?.song).toEqual(sound)
    expect(session.upcoming.map(entry => entry.song)).toEqual([youtube, another, youtube])
    const ordered = move(session.upcoming, session.upcoming[1].id, 0)
    expect(jumpNext({ ...session, upcoming: ordered }).current?.song).toEqual(another)
    expect(list.tracks.map(entry => entry.song)).toEqual([sound, youtube, another, youtube])
    expect(ordered[1].id).not.toEqual(ordered[2].id)
  })
  it('plays arbitrary rows and steps back through actual playback', () => {
    const session = startPlaylist(blankSession, list)
    const jumped = selectQueue(session, session.upcoming[1].id)
    const back = jumpPrevious(jumped)
    expect(jumped.history.map(entry => entry.song)).toEqual([sound])
    expect(back.current?.song).toEqual(sound)
    expect(back.upcoming[0].song).toEqual(another)
    expect(jumpNext(back).current?.id).toBe(jumped.current?.id)
  })
  it('adds at the end or as next without touching the current track', () => {
    const session = startPlaylist(blankSession, list)
    const end = queueSong(session, sound, false)
    const next = queueSong(end, another, true)
    expect(next.current).toBe(session.current)
    expect(next.upcoming[0].song).toEqual(another)
    expect(next.upcoming.at(-1)?.song).toEqual(sound)
  })
  it('restores mapped entries, manual edits, shuffle order and playback position without re-randomizing', () => {
    const session = startPlaylist(blankSession, list, undefined, true)
    const changed = queueSong({ ...session, upcoming: session.upcoming.slice(1), position: 157.25 }, sound, true)
    const cached = JSON.stringify({ ...initial(), playlists: [list], session: changed })
    const restored = normalizeState(JSON.parse(cached))
    expect(restored.session).toEqual(changed)
    expect(restored.playlists[0].tracks.map(entry => entry.song)).toEqual(list.tracks.map(entry => entry.song))
  })
  it('preserves manual positions on shuffle and restores playlist order for the remaining entries', () => {
    const session = queueSong(startPlaylist(blankSession, list), sound, true)
    const shuffled = setShuffle(session, list)
    const ordered = setShuffle(shuffled, list)
    expect(shuffled.current).toBe(session.current)
    expect(ordered.upcoming.map(entry => entry.id)).toEqual(session.upcoming.map(entry => entry.id))
  })
  it('honors repeat all, an explicitly cleared queue and an exhausted run of unavailable tracks', () => {
    const session = { ...startPlaylist(blankSession, list), upcoming: [], repeat: 'all' as const }
    expect(jumpNext(session, list).current?.song).toEqual(sound)
    expect(jumpNext(session, list, false)).toBe(session)
    const cleared = { ...session, cleared: true }
    expect(jumpNext(cleared, list)).toBe(cleared)
  })
  it('rejects spoofed platforms and parses mixed YouTube playlist links', () => {
    expect(parseSource('https://www.youtube.com.evil.example/watch?v=0123456789a')).toBeNull()
    expect(parseSource('https://youtube.com/watch?v=0123456789a&list=PLabc')).toEqual({ source: 'youtube', type: 'playlist', id: 'PLabc' })
    expect(parseSource('https://m.soundcloud.com/artist/track')).toMatchObject({ url: 'https://soundcloud.com/artist/track' })
    expect(parseSource('https://youtu.be/0123456789a?t=20')).toEqual({ source: 'youtube', type: 'track', id: '0123456789a' })
  })
})
