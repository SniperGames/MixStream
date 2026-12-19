import { cloudRequest } from './cloud'
import type { SongInfo } from './model'

export type SpotifyTrack = { title: string; artist?: string; url?: string }
export type SpotifyList = { name: string; tracks: SpotifyTrack[] }

export function spotifyUrl(value: string) {
  try {
    const url = new URL(value.trim())
    if (url.origin !== 'https://open.spotify.com' || url.username || url.password) return
    const result = /^\/(?:intl-[a-z-]+\/)?(track|playlist)\/([a-zA-Z0-9]{22})\/?$/.exec(url.pathname)
    if (result) {
      const [, kind, id] = result
      return { kind, id, url: `https://open.spotify.com/${kind}/${id}` }
    }
  } catch { /* The input may be incomplete while typing. */ }
}

type ExportTrack = { trackName?: unknown; artistName?: unknown; trackUri?: unknown }
type ExportList = { name?: unknown; items?: Array<{ track?: ExportTrack | null } | null> }

export function spotifyPlaylists(value: string): SpotifyList[] {
  const data = JSON.parse(value.replace(/^\uFEFF/, '')) as { playlists?: Array<ExportList | null> } | null
  if (!Array.isArray(data?.playlists)) return []
  return data.playlists.flatMap(list => {
    if (typeof list?.name !== 'string' || !list.name.trim() || !Array.isArray(list.items)) return []
    const tracks = list.items.flatMap(entry => {
      const track = entry?.track
      if (typeof track?.trackName !== 'string' || !track.trackName.trim()) return []
      const uri = typeof track.trackUri === 'string' && /^spotify:track:([a-zA-Z0-9]{22})$/.exec(track.trackUri)
      return [{
        title: track.trackName.trim().slice(0, 200),
        artist: typeof track.artistName === 'string' ? track.artistName.trim().slice(0, 150) : undefined,
        url: uri ? 'https://open.spotify.com/track/' + uri[1] : undefined,
      }]
    })
    return tracks.length ? [{ name: list.name.trim().slice(0, 100), tracks }] : []
  })
}

export function trackQuery(track: SpotifyTrack) {
  return [track.artist, track.title].filter(Boolean).join(' ').slice(0, 200)
}

export async function spotifyTrack(id: string, url: string, signal: AbortSignal): Promise<SpotifyTrack> {
  const result = await cloudRequest<{ title: string }>('music', { action: 'spotifyTrack', id }, signal)
  return { title: result.title, url }
}

export async function searchYouTubeTracks(query: string, signal: AbortSignal) {
  const result = await cloudRequest<{ items: SongInfo[] }>('music', { action: 'searchYouTube', query }, signal)
  return result.items.filter(item => item.song.source === 'youtube' && /^[a-zA-Z0-9_-]{11}$/.test(item.song.id) &&
    item.metadata.status === 'ok')
}
