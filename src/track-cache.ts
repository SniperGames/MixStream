import { coverUrl, type Metadata } from './model'

type CachedTrack = { value: Metadata; savedAt: number }
export type TrackCache = Record<string, CachedTrack>

const maxAge = 24 * 60 * 60 * 1000
const maxTracks = 2500
const key = (id: string) => 'mixstream.track-details.v1.' + id

export function readTrackCache(id: string): TrackCache {
  try {
    const stored: TrackCache = JSON.parse(localStorage.getItem(key(id)) ?? '{}')
    const now = Date.now()
    const entries = Object.entries(stored).filter(([id, entry]) => {
      const data = entry?.value
      return /^(youtube|soundcloud):/.test(id) && data &&
        (data.status === 'ok' || data.status === 'preview') &&
        typeof data.title === 'string' && typeof data.artist === 'string' &&
        Number.isFinite(data.duration) && data.duration >= 0 &&
        Number.isFinite(entry.savedAt) && entry.savedAt <= now && now - entry.savedAt < maxAge
    })
    return Object.fromEntries(entries.slice(0, maxTracks).map(([id, entry]) => [
      id, { ...entry, value: { ...entry.value, image: coverUrl(entry.value.image) } },
    ]))
  } catch { return {} }
}

export function writeTrackCache(id: string, cache: TrackCache) {
  try {
    const cutoff = Date.now() - maxAge
    const entries = Object.entries(cache)
      .filter(([, entry]) => entry.savedAt > cutoff && entry.value.status !== 'unavailable')
      .sort(([, a], [, b]) => b.savedAt - a.savedAt)
      .slice(0, maxTracks)
    if (entries.length) localStorage.setItem(key(id), JSON.stringify(Object.fromEntries(entries)))
    else localStorage.removeItem(key(id))
  } catch { /* Track details can still be fetched if storage is unavailable. */ }
}

export function forgetTrackCache(id: string) {
  try { localStorage.removeItem(key(id)) } catch { /* Storage is optional. */ }
}
