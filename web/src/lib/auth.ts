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

const RETURN = 'fm_return'

/** Before leaving for GitHub: remember where to come back to (login always lands on /). */
export function rememberReturn() {
  const here = window.location.pathname + window.location.search
  if (here !== '/') sessionStorage.setItem(RETURN, here)
}

/** After login: the path to go back to, once. Only same-app paths are accepted. */
export function takeReturn(): string | null {
  const path = sessionStorage.getItem(RETURN)
  sessionStorage.removeItem(RETURN)
  return path && /^\/[A-Za-z0-9/._?=&%-]*$/.test(path) && !path.startsWith('//') ? path : null
}

/** A refusal from the API, with its safe, user-facing message. */
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** A signed-in API call. POST/DELETE carry the CSRF token, fetched first if the cookie is missing. */
export async function api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, signal?: AbortSignal) {
  if (method !== 'GET' && !cookie('XSRF-TOKEN')) await fetch('/api/me', { credentials: 'same-origin' })
  const token = cookie('XSRF-TOKEN')
  let res: Response
  try {
    res = await fetch(url, {
      method,
      signal,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(method !== 'GET' && token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ServerAsleep('The server did not answer')
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    // Our own 502 carries a ProblemDetail (GitHub did not answer); a sleeping gateway's does not.
    const problem = await problemOf(res)
    throw problem ? new ApiError(res.status, problem) : new ServerAsleep(`HTTP ${res.status}`)
  }
  if (res.status === 401) {
    clearHint()
    throw new ApiError(401, 'Your session ended. Sign in again.')
  }
  if (!res.ok) throw new ApiError(res.status, (await problemOf(res)) ?? `Request failed with HTTP ${res.status}`)
  return res.status === 204 ? null : res.json()
}

async function problemOf(res: Response): Promise<string | null> {
  if (!res.headers.get('content-type')?.includes('json')) return null
  try {
    const body: unknown = await res.json()
    const detail = (body as { detail?: unknown }).detail
    return typeof detail === 'string' ? detail.slice(0, 300) : null
  } catch {
    return null
  }
}

/** "Delete my data" (D28): the account, tracked PRs, explanations and every session. */
export async function deleteMyData(): Promise<void> {
  await api('DELETE', '/api/me')
  clearHint()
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
