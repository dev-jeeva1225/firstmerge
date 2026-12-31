import { STACKS, type Stack } from '@/lib/catalog'

const STORAGE_KEY = 'fm.stacks'

/**
 * A shared link is authoritative: if it carries any state, saved stacks are ignored, so the
 * recipient sees exactly what the sender saw. Otherwise the last visit's stacks come back.
 */
export function readStacks(search = window.location.search): Set<Stack> {
  const params = new URLSearchParams(search)
  const linked = params.has('stacks') || params.has('repo') || params.has('view')
  const raw = linked ? (params.get('stacks') ?? '') : (storageGet(STORAGE_KEY) ?? '')
  return new Set(raw.split(',').filter((s): s is Stack => (STACKS as readonly string[]).includes(s)))
}

export const readRepo = (search = window.location.search) => new URLSearchParams(search).get('repo') ?? undefined

/** Only the Newest view is in the URL. Map or List depends on the screen size, so a link does not fix it. */
export const readNewest = (search = window.location.search) => new URLSearchParams(search).get('view') === 'newest'

export function writeState(stacks: ReadonlySet<Stack>, repo?: string, newest = false) {
  const params = new URLSearchParams()
  if (stacks.size > 0) params.set('stacks', [...stacks].join(','))
  if (repo) params.set('repo', repo)
  if (newest) params.set('view', 'newest')
  const query = params.toString()
  window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname)
  storageSet(STORAGE_KEY, [...stacks].join(','))
}

/**
 * Saving preferences is optional. Private modes and full storage can throw on any access,
 * including setItem, and an error here must never take the page down.
 */
function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Ignore: the URL still carries the state.
  }
}
