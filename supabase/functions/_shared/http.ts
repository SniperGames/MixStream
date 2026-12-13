import { createClient } from 'npm:@supabase/supabase-js@2'

const appUrl = Deno.env.get('SUPABASE_URL')!
const adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
export const admin = createClient(appUrl, adminKey, { auth: { persistSession: false, autoRefreshToken: false } })

export class HttpError extends Error {
  constructor(public status: number, public code: string) { super(code) }
}

export function endpoint(handler: (body: Record<string, unknown>, userId: string) => Promise<unknown>,
  publicAction?: { name: string; handle(body: Record<string, unknown>): Promise<unknown> }) {
  return async (request: Request) => {
    const origin = request.headers.get('origin') ?? ''
    const approved = (Deno.env.get('SITE_ORIGINS') ?? '').split(',').map(value => value.trim()).filter(Boolean)
    const headers = {
      'Access-Control-Allow-Origin': !approved.length ? '*' : approved.includes(origin) ? origin : approved[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    }
    const respond = (data: unknown, status = 200) => Response.json(data, { headers, status })
    if (origin && approved.length && !approved.includes(origin)) return respond({ error: 'origin' }, 403)
    if (request.method === 'OPTIONS') return new Response(null, { headers, status: 204 })
    try {
      if (request.method !== 'POST') throw new HttpError(405, 'method')
      const raw = await request.text()
      if (raw.length > 20000) throw new HttpError(413, 'request')
      const body = JSON.parse(raw || '{}')
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'request')
      if (publicAction && body.action === publicAction.name) return respond(await publicAction.handle(body))
      const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1]
      if (!token) throw new HttpError(401, 'login')
      const { data: { user }, error } = await admin.auth.getUser(token)
      if (error || !user) throw new HttpError(401, 'login')
      return respond(await handler(body, user.id))
    } catch (error) {
      if (error instanceof HttpError) return respond({ error: error.code }, error.status)
      if (error instanceof SyntaxError) return respond({ error: 'request' }, 400)
      return respond({ error: 'upstream' }, 502)
    }
  }
}
