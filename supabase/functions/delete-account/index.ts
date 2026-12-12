import { admin, endpoint, HttpError } from '../_shared/http.ts'

Deno.serve(endpoint(async (body, userId) => {
  if (body.confirm !== true) throw new HttpError(400, 'confirmation')
  const { error } = await admin.auth.admin.deleteUser(userId)
  if (error) throw new HttpError(502, 'deletion')
  return { deleted: true }
}))
