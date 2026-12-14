import { eventSong, type Device, type ListeningEvent } from './listening'
import { songKey, type Metadata, type Song } from './model'

export const periods = ['today', 'yesterday', 'seven', 'thirty', 'month', 'lastMonth', 'threeMonths', 'sixMonths', 'year', 'lastYear', 'all', 'custom'] as const
export type Period = typeof periods[number]
export type TimeRange = { start?: number; end?: number }
const dayMs = 86400000
const formatters = new Map<string, Intl.DateTimeFormat>()

export function localDay(time: number, zone: string) {
  let formatter = formatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    formatters.set(zone, formatter)
  }
  return formatter.format(time)
}
function shift(day: string, days: number, months = 0) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + months)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
export function localMidnight(day: string, zone: string) {
  const approximate = Date.parse(day + 'T00:00:00Z')
  if (!Number.isFinite(approximate) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN
  let low = approximate - dayMs
  let high = approximate + dayMs
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (localDay(middle, zone) < day) low = middle + 1
    else high = middle
  }
  return low
}
export function yearRange(year: number, zone: string): TimeRange {
  return { start: localMidnight(`${year}-01-01`, zone), end: localMidnight(`${year + 1}-01-01`, zone) }
}
export function timeRange(period: Period, zone: string, custom?: [string, string], now = Date.now()): TimeRange {
  const day = localDay(now, zone)
  const month = day.slice(0, 7) + '-01'
  const year = Number(day.slice(0, 4))
  const date = (value: string) => localMidnight(value, zone)
  const tomorrow = date(shift(day, 1))
  switch (period) {
    case 'today': return { start: date(day), end: tomorrow }
    case 'yesterday': return { start: date(shift(day, -1)), end: date(day) }
    case 'seven': return { start: date(shift(day, -6)), end: tomorrow }
    case 'thirty': return { start: date(shift(day, -29)), end: tomorrow }
    case 'month': return { start: date(month), end: date(shift(month, 0, 1)) }
    case 'lastMonth': return { start: date(shift(month, 0, -1)), end: date(month) }
    case 'threeMonths': return { start: date(shift(month, 0, -2)), end: tomorrow }
    case 'sixMonths': return { start: date(shift(month, 0, -5)), end: tomorrow }
    case 'year': return yearRange(year, zone)
    case 'lastYear': return yearRange(year - 1, zone)
    case 'custom': return custom?.[0] && custom?.[1] && custom[0] <= custom[1]
      ? { start: date(custom[0]), end: date(shift(custom[1], 1)) } : {}
    default: return {}
  }
}
type Interval = { start: number; end: number }
export type Listen = {
  id: string; song: Song; playlist: string | null; device: Device; start: number; end: number
  ms: number; duration: number; qualified: boolean; completed: boolean; skipped: boolean; shuffled: boolean
}
export type TrackRank = { song: Song; ms: number; plays: number }
export type NamedRank = { key: string; ms: number; plays: number }

function coverage(ranges: Interval[]) {
  let total = 0
  let end = -Infinity
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    total += Math.max(0, range.end - Math.max(range.start, end))
    end = Math.max(end, range.end)
  }
  return total
}
function count<K>(map: Map<K, number>, key: K, amount: number) {
  map.set(key, (map.get(key) ?? 0) + amount)
}
function ranking<K>(map: Map<K, number>) {
  return [...map.entries()].sort((a, b) => b[1] - a[1])
}
function addNamed(map: Map<string, NamedRank>, key: string, play: Listen) {
  const row = map.get(key) ?? { key, ms: 0, plays: 0 }
  row.ms += play.ms
  row.plays += Number(play.qualified)
  map.set(key, row)
}
function getHour(clock: Intl.DateTimeFormat, at: number) { return Number(clock.format(at)) }

export function report(events: ListeningEvent[], zone: string, range: TimeRange = {},
    filters: { device?: Device; playlist?: string } = {}, metadata?: (song: Song) => Metadata | undefined) {
  const groups = new Map<string, ListeningEvent[]>()
  const tracks = new Map<string, TrackRank>()
  const days = new Map<string, number>()
  const months = new Map<string, number>()
  const hours = new Map<number, number>()
  const devices = new Map<Device, number>()
  const sessions = new Map<string, number>()
  const playlists = new Map<string, NamedRank>()
  const artists = new Map<string, NamedRank>()
  const listens: Listen[] = []
  const seen = new Set<string>()
  const hourFormat = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' })
  const boundaries = new Map<string, number>()
  for (const event of events) {
    if (seen.has(event.event_id) || (filters.device && filters.device !== event.device) ||
        (filters.playlist && filters.playlist !== event.playlist_id)) continue
    seen.add(event.event_id)
    const group = groups.get(event.play_id)
    if (group) group.push(event)
    else groups.set(event.play_id, [event])
  }
  for (const [id, group] of groups) {
    const sequence = group.sort((a, b) => a.started_at.localeCompare(b.started_at))
    const [first] = sequence
    const song = eventSong(first)
    const distinct: Interval[] = []
    let total = 0
    let end = 0
    let start = Infinity
    let accountedThrough = -Infinity
    let length = 0
    let skipped = false
    for (const event of sequence) {
      const left = Date.parse(event.started_at)
      const right = Date.parse(event.ended_at)
      const from = Math.max(left, range.start ?? -Infinity, accountedThrough)
      const to = Math.min(right, range.end ?? Infinity)
      if (event.kind === 'skip' && left >= (range.start ?? -Infinity) && left < (range.end ?? Infinity)) skipped = true
      if (event.kind !== 'progress' || from >= to) continue
      length = Math.max(length, event.duration_ms)
      const fraction = (to - from) / (right - left)
      const heard = event.heard_ms * fraction
      const mediaRange = event.media_end_ms - event.media_start_ms
      const heardMediaStart = event.media_start_ms + mediaRange * ((from - left) / (right - left))
      distinct.push({ start: heardMediaStart, end: heardMediaStart + heard })
      accountedThrough = to
      start = Math.min(start, from)
      end = Math.max(end, to)
      total += heard
      count(devices, event.device, heard)
      count(sessions, event.session_id, heard)
      let cursor = from
      while (cursor < to) {
        const day = localDay(cursor, zone)
        const hour = getHour(hourFormat, cursor)
        const key = day + hour
        let boundary = boundaries.get(key)
        // The fall-back hour may occur twice. The cached boundary ends the second occurrence.
        if (boundary === undefined || boundary <= cursor) {
          let low = cursor + 1
          let high = cursor + 2 * 60 * 60 * 1000
          while (low < high) {
            const middle = Math.floor((low + high) / 2)
            if (localDay(middle, zone) === day && getHour(hourFormat, middle) === hour) low = middle + 1
            else high = middle
          }
          boundary = low
          boundaries.set(key, boundary)
        }
        const until = Math.min(to, boundary)
        const part = heard * (until - cursor) / (to - from)
        count(days, day, part)
        count(months, day.slice(0, 7), part)
        count(hours, hour, part)
        cursor = until
      }
    }
    if (!total) continue
    const threshold = length > 0 && length < 30000 ? Math.max(1, length / 2) : 30000
    const play: Listen = {
      id, song, ms: total, duration: length, start, end, device: first.device, playlist: first.playlist_id,
      qualified: total >= threshold, completed: length > 0 && coverage(distinct) >= length * 0.9,
      skipped, shuffled: first.shuffled,
    }
    listens.push(play)
    const key = songKey(song)
    const value = tracks.get(key) ?? { song, ms: 0, plays: 0 }
    value.ms += total
    value.plays += Number(play.qualified)
    tracks.set(key, value)
    if (play.playlist) addNamed(playlists, play.playlist, play)
    const artist = metadata?.(song)?.artist?.trim()
    if (artist) addNamed(artists, artist, play)
  }
  const byPlays = (a: { plays: number; ms: number }, b: { plays: number; ms: number }) => b.plays - a.plays || b.ms - a.ms
  const daysSorted = [...days.keys()].sort()
  let streak = 0
  let longestStreak = 0
  let previous = ''
  for (const day of daysSorted) {
    streak = previous && shift(previous, 1) === day ? streak + 1 : 1
    longestStreak = Math.max(longestStreak, streak)
    previous = day
  }
  const repeats = new Map<string, number>()
  for (const play of listens) if (play.qualified) count(repeats, songKey(play.song), 1)
  return {
    ms: listens.reduce((sum, play) => sum + play.ms, 0), started: listens.length,
    counted: listens.filter(play => play.qualified).length, finished: listens.filter(play => play.completed).length,
    skipped: listens.filter(play => play.skipped).length,
    repeats: [...repeats.values()].reduce((sum, n) => sum + n - 1, 0),
    tracks: [...tracks.values()].sort(byPlays), artists: [...artists.values()].sort(byPlays),
    playlists: [...playlists.values()].sort(byPlays),
    history: listens.sort((a, b) => b.end - a.end),
    days, months, hours, devices,
    bestDay: ranking(days)[0], bestMonth: ranking(months)[0], bestHour: ranking(hours)[0], bestDevice: ranking(devices)[0],
    bestSession: ranking(sessions)[0]?.[1] ?? 0, streak: longestStreak,
  }
}
export type Report = ReturnType<typeof report>

export function clockText(ms: number, locale: string) {
  const minutes = Math.floor(ms / 60000)
  const digits = new Intl.NumberFormat(locale)
  return minutes >= 60 ? `${digits.format(Math.floor(minutes / 60))} h ${minutes % 60} min` :
    minutes > 0 ? `${digits.format(minutes)} min` : `${Math.floor(ms / 1000)} s`
}
