// GitHub login (D22). The session cookie is HttpOnly; this module only ever sees the
// readable hint cookie and the CSRF token cookie, never the session.
import { z } from 'zod/mini'

/** Set by the API after login. It holds no secret: it only says "worth asking /api/me". */
const HINT = 'fm_signed_in'

export const SIGN_IN_URL = '/oauth2/authorization/github'

const MeSchema = z.object({
  login: z.string().check(z.regex(/^[A-Za-z0-9-]{1,39}$/)),
  name: z.nullable(z.string().check(z.maxLength(255))),
  avatarUrl: z.nullable(z.string().check(z.regex(/^https:\/\//))),
})

export type Me = z.infer<typeof MeSchema>

/** The API is asleep (Render free) or down: the gateway answers before the app does. */
export class ServerAsleep extends Error {}

function cookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

/** Anonymous visitors never call the API (D11): without the hint we know the answer already. */
export const hasSessionHint = () => cookie(HINT) === '1'

function clearHint() {
  document.cookie = `${HINT}=; Path=/; Max-Age=0; SameSite=Lax`
}

/** The signed-in user, or null when the session is gone. */
export async function fetchMe(signal?: AbortSignal): Promise<Me | null> {
  let res: Response
  try {
    res = await fetch('/api/me', { signal, credentials: 'same-origin', headers: { Accept: 'application/json' } })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ServerAsleep('The server did not answer')
  }
  if (res.status === 401) {
    clearHint()
    return null
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) throw new ServerAsleep(`HTTP ${res.status}`)
  if (!res.ok) throw new Error(`Sign-in check failed with HTTP ${res.status}`)
  return MeSchema.parse(await res.json())
}

export async function signOut(): Promise<void> {
  const token = cookie('XSRF-TOKEN')
  const res = await fetch('/api/logout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {},
  })
  if (!res.ok && res.status !== 401) throw new Error(`Sign-out failed with HTTP ${res.status}`)
  clearHint()
}
