import { admin, endpoint, HttpError } from '../_shared/http.ts'

type Rec = Record<string, any>
const youtubeKey = Deno.env.get('YOUTUBE_API_KEY')
const soundId = Deno.env.get('SOUNDCLOUD_CLIENT_ID')
const soundSecret = Deno.env.get('SOUNDCLOUD_CLIENT_SECRET')
const videoId = /^[A-Za-z0-9_-]{11}$/
const publicListId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
const urn = /^(soundcloud:tracks:)?[0-9]{1,24}$/
const playlistUrn = /^(soundcloud:playlists:)?[0-9]{1,24}$/
const publicSound = (raw: unknown) => {
  try {
    const url = new URL(String(raw))
    if (url.protocol === 'https:' && ['soundcloud.com','www.soundcloud.com','m.soundcloud.com','on.soundcloud.com','snd.sc'].includes(url.hostname)
      && !url.port && !url.username && !url.password && !url.searchParams.has('secret_token') && !/\/s-[\w-]+/.test(url.pathname)) {
      return url.href
    }
  } catch { /* Invalid URL */ }
  throw new HttpError(400, 'url')
}

async function json(url: URL, init?: RequestInit): Promise<Rec> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const quota = body?.error?.errors?.some((error: Rec) => ['quotaExceeded','dailyLimitExceeded','rateLimitExceeded'].includes(error.reason))
    throw new HttpError(response.status === 429 || quota ? 429 : response.status === 404 ? 404 : 502,
      response.status === 429 || quota ? 'quota' : response.status === 404 ? 'unavailable' : 'upstream')
  }
  return response.json()
}

const yt = (resource: string, params: Record<string,string>) => {
  if (!youtubeKey) throw new HttpError(503, 'youtubeConfig')
  const url = new URL('https://www.googleapis.com/youtube/v3/' + resource)
  url.search = new URLSearchParams({ ...params, key: youtubeKey }).toString()
  return json(url)
}

const seconds = (value: string) => {
  const duration = /^(?:P(?:(\d+)D)?)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value ?? '')
  return duration ? Number(duration[1] || 0) * 86400 + Number(duration[2] || 0) * 3600 +
    Number(duration[3] || 0) * 60 + Number(duration[4] || 0) : 0
}

async function videos(ids: string[]) {
  if (!ids.length) return []
  const result = await yt('videos', { part: 'snippet,contentDetails,status', id: [...new Set(ids)].join(',') })
  return result.items.map((row: Rec) => ({
    song: { source: 'youtube', id: row.id, url: 'https://www.youtube.com/watch?v=' + row.id },
    metadata: {
      title: row.snippet.title, artist: row.snippet.channelTitle,
      image: row.snippet.thumbnails?.medium?.url ?? row.snippet.thumbnails?.default?.url,
      duration: seconds(row.contentDetails.duration),
      status: row.status.embeddable && row.status.privacyStatus !== 'private' ? 'ok' : 'unavailable',
      madeForKids: row.status.madeForKids === true,
    },
  }))
}

type Video = Awaited<ReturnType<typeof videos>>[number]
const publicVideos = new Map<string, { item?: Video; expires: number }>()
const youtubeSearches = new Map<string, { items: Video[]; expires: number }>()

async function takeQuota(userId: string, cost: number) {
  const { data: allowed, error } = await admin.rpc('take_music_quota', { owner_id: userId, cost })
  if (error) throw new HttpError(502, 'upstream')
  if (!allowed) throw new HttpError(429, 'quota')
}

async function searchYouTube(query: string, userId: string) {
  const key = query.toLowerCase()
  const cached = youtubeSearches.get(key)
  if (cached && cached.expires > Date.now()) return { items: cached.items }
  await takeQuota(userId, 15)
  const result = await yt('search', {
    part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '6', q: query,
  })
  const ids: string[] = result.items.flatMap((row: Rec) => {
    const id = row.id?.videoId
    return typeof id === 'string' && videoId.test(id) ? [id] : []
  })
  const details = new Map((await videos(ids)).filter((item: Video) => item.metadata.status === 'ok')
    .map((item: Video) => [item.song.id, item]))
  const items = ids.flatMap(id => details.get(id) ?? [])
  if (youtubeSearches.size >= 300) {
    const oldest = youtubeSearches.keys().next().value
    if (oldest) youtubeSearches.delete(oldest)
  }
  youtubeSearches.set(key, { items, expires: Date.now() + 60 * 60 * 1000 })
  return { items }
}

async function publicPlaylistVideos(body: Record<string, unknown>) {
  if (typeof body.playlist !== 'string' || !publicListId.test(body.playlist) || !Array.isArray(body.ids)) {
    throw new HttpError(400, 'request')
  }
  const { data, error } = await admin.from('public_playlists').select('tracks').eq('id', body.playlist).maybeSingle()
  if (error) throw new HttpError(502, 'upstream')
  if (!data) throw new HttpError(404, 'unavailable')
  const publishedIds = new Set((data.tracks as Rec[]).flatMap(entry =>
    entry.song.source === 'youtube' ? [entry.song.id] : []))
  const ids = [...new Set(body.ids.filter(id => typeof id === 'string' && videoId.test(id) && publishedIds.has(id)))].slice(0, 50)
  const now = Date.now()
  const missing = ids.filter(id => (publicVideos.get(id)?.expires ?? 0) <= now)
  if (missing.length) {
    // Guest lookups share a daily budget independently of each signed-in account.
    const { data: allowed, error } = await admin.rpc('take_music_quota', {
      owner_id: '00000000-0000-0000-0000-000000000001', cost: 1,
    })
    if (error) throw new HttpError(502, 'upstream')
    if (!allowed) throw new HttpError(429, 'quota')
    const found = new Map((await videos(missing)).map((item: Video) => [item.song.id, item]))
    for (const id of missing) {
      publicVideos.delete(id)
      publicVideos.set(id, { item: found.get(id), expires: now + 24 * 60 * 60 * 1000 })
    }
    if (publicVideos.size > 2000) {
      for (const id of [...publicVideos.keys()].slice(0, publicVideos.size - 2000)) publicVideos.delete(id)
    }
  }
  return { items: ids.flatMap(id => publicVideos.get(id)?.item ?? []) }
}

let soundToken: { value: string; refresh?: string; expires: number } | undefined
let tokenPending: Promise<string> | undefined
async function soundAuthorization(): Promise<string> {
  if (!soundId || !soundSecret) throw new HttpError(503, 'soundConfig')
  if (soundToken && Date.now() < soundToken.expires) return soundToken.value
  if (tokenPending) return tokenPending
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', accept: 'application/json',
    Authorization: 'Basic ' + btoa(soundId + ':' + soundSecret) }
  const endpointUrl = new URL('https://secure.soundcloud.com/oauth/token')
  const request = async (values: Record<string,string>) =>
    json(endpointUrl, { method: 'POST', headers, body: new URLSearchParams(values) })
  tokenPending = (async () => {
    const refreshed = soundToken?.refresh ? await request({
      grant_type: 'refresh_token', refresh_token: soundToken.refresh, client_id: soundId, client_secret: soundSecret,
    }).catch(() => null) : null
    const token = refreshed ?? await request({ grant_type: 'client_credentials' })
    soundToken = { value: token.access_token, refresh: token.refresh_token, expires: Date.now() + (token.expires_in - 60) * 1000 }
    return soundToken.value
  })()
  try { return await tokenPending } finally { tokenPending = undefined }
}

async function sound(url: URL) {
  if (url.origin !== 'https://api.soundcloud.com') throw new HttpError(400, 'url')
  return json(url, { redirect: 'error', headers: { Authorization: 'OAuth ' + await soundAuthorization(), accept: 'application/json' } })
}

async function resolveSound(value: unknown) {
  const url = new URL('https://api.soundcloud.com/resolve')
  url.searchParams.set('url', publicSound(value))
  const headers = { Authorization: 'OAuth ' + await soundAuthorization(), accept: 'application/json' }
  const response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(12000) })
  const location = response.headers.get('location')
  if (location && response.status >= 300 && response.status < 400) return sound(new URL(location, url))
  if (!response.ok) throw new HttpError(response.status === 404 ? 404 : 502, response.status === 404 ? 'unavailable' : 'upstream')
  const data = await response.json()
  return typeof data.location === 'string' ? sound(new URL(data.location, url)) : data
}

function soundTrack(row: Rec) {
  if (!row?.permalink_url || !row.title || !row.user || !urn.test(String(row.urn ?? row.id))) return []
  let url: string
  try { url = publicSound(row.permalink_url) } catch { return [] }
  const id = 'soundcloud:tracks:' + String(row.urn ?? row.id).split(':').at(-1)
  return [{
    song: { source: 'soundcloud', id, url },
    metadata: {
      title: row.title, artist: row.user.username, image: row.artwork_url ?? row.user.avatar_url,
      duration: Number(row.duration ?? 0) / 1000,
      status: row.access === 'blocked' || row.sharing === 'private' ? 'unavailable' : row.access === 'preview' ? 'preview' : 'ok',
    },
  }]
}

Deno.serve(endpoint(async (body, userId) => {
  const action = body.action
  if (action === 'capabilities') return { youtube: Boolean(youtubeKey), sound: Boolean(soundId && soundSecret) }
  if (action === 'searchYouTube') {
    const query = typeof body.query === 'string' ? body.query.trim().replace(/\s+/g, ' ') : ''
    if (query.length < 2 || query.length > 200) throw new HttpError(400, 'request')
    return searchYouTube(query, userId)
  }
  await takeQuota(userId, action === 'similarYouTube' ? 100 : action === 'youtubeList' ? 2 : 1)

  if (action === 'spotifyTrack') {
    if (typeof body.id !== 'string' || !/^[a-zA-Z0-9]{22}$/.test(body.id)) throw new HttpError(400, 'request')
    const url = new URL('https://open.spotify.com/oembed')
    url.searchParams.set('url', 'https://open.spotify.com/track/' + body.id)
    const metadata = await json(url, { redirect: 'error' })
    if (typeof metadata.title !== 'string' || !metadata.title.trim()) throw new HttpError(404, 'unavailable')
    return { title: metadata.title.trim().slice(0, 200) }
  }

  if (action === 'youtubeVideos' && Array.isArray(body.ids)) {
    const ids = body.ids.filter(id => typeof id === 'string' && videoId.test(id)).slice(0, 50)
    return { items: await videos(ids) }
  }
  if (action === 'youtubePlaylistCover' && typeof body.id === 'string' && /^[\w-]{2,100}$/.test(body.id)) {
    const result = await yt('playlists', { part: 'snippet', id: body.id, fields: 'items(snippet/thumbnails)' })
    const images = result.items?.[0]?.snippet?.thumbnails
    return { cover: images?.maxres?.url ?? images?.high?.url ?? images?.standard?.url ?? images?.medium?.url ?? images?.default?.url }
  }
  if (action === 'youtubeList' && typeof body.id === 'string' && /^[\w-]{2,100}$/.test(body.id)) {
    const page = await yt('playlistItems', { part: 'contentDetails,snippet', playlistId: body.id, maxResults: '50',
      ...(typeof body.next === 'string' && body.next.length < 500 ? { pageToken: body.next } : {}) })
    const ids: string[] = page.items.flatMap((item: Rec) => videoId.test(item.contentDetails?.videoId) ? [item.contentDetails.videoId] : [])
    const details = await videos(ids)
    const indexed = new Map(details.map((item: Rec) => [item.song.id, item]))
    const items = ids.flatMap(id => indexed.get(id) ?? [])
    return { items, skipped: page.items.length - items.length, next: page.nextPageToken, total: page.pageInfo?.totalResults }
  }
  if (action === 'soundResolve') {
    const row = await resolveSound(body.url)
    if (row.kind === 'track') return { items: soundTrack(row) }
    const id = String(row.urn ?? row.id)
    if (row.kind !== 'playlist' || !playlistUrn.test(id)) throw new HttpError(400, 'url')
    return { playlist: id }
  }
  if (action === 'soundList' && typeof body.id === 'string' && playlistUrn.test(body.id)) {
    const url = typeof body.next === 'string' ? new URL(body.next) :
      new URL('https://api.soundcloud.com/playlists/' + encodeURIComponent(body.id) + '/tracks?linked_partitioning=true&limit=100')
    if (decodeURIComponent(url.pathname) !== '/playlists/' + body.id + '/tracks') throw new HttpError(400, 'url')
    const page = await sound(url)
    const rows = Array.isArray(page) ? page : page.collection ?? []
    const items = rows.flatMap(soundTrack)
    return { items, skipped: rows.length - items.length, next: page.next_href }
  }
  if (action === 'similarSound' && typeof body.id === 'string' && urn.test(body.id)) {
    const result = await sound(new URL('https://api.soundcloud.com/tracks/' + encodeURIComponent(body.id) + '/related?limit=15&linked_partitioning=true'))
    return { items: (Array.isArray(result) ? result : result.collection ?? []).flatMap(soundTrack) }
  }
  if (action === 'similarYouTube' && typeof body.artist === 'string' && body.artist.trim()) {
    const result = await yt('search', { part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true',
      maxResults: '12', q: body.artist.trim().slice(0, 120) })
    return { items: await videos(result.items.flatMap((row: Rec) => row.id?.videoId ?? [])) }
  }
  throw new HttpError(400, 'request')
}, { name: 'publicPlaylistVideos', handle: publicPlaylistVideos }))
