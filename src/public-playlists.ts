import { cloud, ServiceError } from './cloud'
import { isPublicPlaylistId, normalizeState, playlistCover, type Entry, type Playlist } from './model'

export type PublicPlaylistCard = { id: string; name: string; cover: string; track_count: number }
export const publicPlaylistPageSize = 24

export async function fetchPublicPlaylists(offset: number, signal: AbortSignal): Promise<PublicPlaylistCard[]> {
  if (!cloud) throw new ServiceError('cloudConfig')
  const { data, error } = await cloud.from('public_playlists').select('id,name,cover,track_count')
    .order('published_at', { ascending: false }).order('id', { ascending: false })
    .range(offset, offset + publicPlaylistPageSize - 1).abortSignal(signal)
  if (error) throw new ServiceError('upstream')
  return (data as PublicPlaylistCard[]).map(row => ({ ...row, cover: playlistCover(row.cover) }))
}

export async function fetchPublicPlaylist(id: string, signal?: AbortSignal): Promise<Playlist> {
  if (!cloud) throw new ServiceError('cloudConfig')
  if (!isPublicPlaylistId(id)) throw new ServiceError('unavailable')
  const query = cloud.from('public_playlists').select('id,name,description,cover,tracks').eq('id', id)
  const { data, error } = await (signal ? query.abortSignal(signal) : query).maybeSingle()
  if (error) throw new ServiceError('upstream')
  if (!data) throw new ServiceError('unavailable')
  const tracks = (data.tracks as Entry[]).map(entry => ({
    id: id + ':' + entry.id, song: { ...entry.song, publicPlaylist: id },
  }))
  const [playlist] = normalizeState({ playlists: [{ ...data, id: 'public:' + id, tracks }] }).playlists
  if (!playlist) throw new ServiceError('unavailable')
  return playlist
}
