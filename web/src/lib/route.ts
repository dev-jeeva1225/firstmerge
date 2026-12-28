import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

/**
 * Four screens, so no router library: the path says which one.
 *   /                                  Pick
 *   /understand/<owner>/<repo>/<n>     Understand (a tour of one issue)
 *   /build/<owner>/<repo>/<n>          Build (claim, checklist, track the PR)
 *   /merge                             Merge (the user's tracked PRs)
 *   /u/<login>                         a contributor's public profile
 *   /privacy                           what is stored, delete my data, maintainer opt-out
 * The host serves index.html for every path (web/vercel.json, Vite in dev).
 */
export type Route =
  | { name: 'pick' }
  | { name: 'understand' | 'build'; repo: string; issue: number }
  | { name: 'merge' }
  | { name: 'profile'; login: string }
  | { name: 'privacy' }

const ISSUE_PATH = /^\/(understand|build)\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/([1-9][0-9]{0,8})\/?$/
const PROFILE_PATH = /^\/u\/([A-Za-z0-9-]{1,39})\/?$/
const CHANGE = 'fm:navigate'

export function parseRoute(pathname: string): Route {
  const match = ISSUE_PATH.exec(pathname)
  if (match && match[3] !== '.' && match[3] !== '..')
    return { name: match[1] as 'understand' | 'build', repo: `${match[2]}/${match[3]}`, issue: Number(match[4]) }
  if (pathname === '/merge' || pathname === '/merge/') return { name: 'merge' }
  if (pathname === '/privacy' || pathname === '/privacy/') return { name: 'privacy' }
  const profile = PROFILE_PATH.exec(pathname)
  if (profile) return { name: 'profile', login: profile[1] }
  return { name: 'pick' }
}

export const understandPath = (repo: string, issue: number) => `/understand/${repo}/${issue}`
export const buildPath = (repo: string, issue: number) => `/build/${repo}/${issue}`
export const MERGE_PATH = '/merge'
export const profilePath = (login: string) => `/u/${login}`
export const PRIVACY_PATH = '/privacy'

let pickSearch = ''

/** The Pick screen as the visitor left it (stacks, chosen repo), for "back to issues" links. */
export const pickPath = () => `/${pickSearch}`

/** Loads what a screen needs (its code chunk, its static data). App sets it; it never calls the API. */
type Preloader = (route: Route) => Promise<unknown> | undefined
let preloader: Preloader = () => undefined

export function setPreloader(fn: Preloader) {
  preloader = fn
}

const routeOf = (path: string) => parseRoute(new URL(path, window.location.origin).pathname)

/** Starts loading a screen before it is opened, on hover or focus of a link to it. */
export function prefetch(path: string) {
  preloader(routeOf(path))?.catch(() => {}) // a failed prefetch is retried when the screen opens
}

/** The longest a click waits for the next screen's code and data before moving anyway. */
const PRELOAD_WAIT_MS = 400

type TransitionDocument = Document & { startViewTransition?: (update: () => Promise<void>) => unknown }

/**
 * Changes the screen inside a view transition where the browser has one: the old page fades out
 * and the new one rises in (styles in index.css). The next screen's code and data load first, up
 * to PRELOAD_WAIT_MS, so the new page arrives drawn, not as a skeleton. Without view transitions,
 * or with reduced motion, the change is immediate.
 */
async function transition(path: string, change: () => void) {
  const doc = document as TransitionDocument
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true
  if (typeof doc.startViewTransition !== 'function' || reduced) return change()
  const ready = preloader(routeOf(path))
  if (ready) await Promise.race([ready.catch(() => {}), new Promise((r) => setTimeout(r, PRELOAD_WAIT_MS))])
  doc.startViewTransition(async () => {
    flushSync(change)
    // A lazy screen renders a task after its chunk resolves. Wait briefly with a timer (frames are
    // paused during this callback), so the new snapshot holds the screen.
    await new Promise((r) => setTimeout(r, 40))
  })
}

/** Moves to a path inside the app without a page load. Back and forward still work. */
export function navigate(path: string) {
  if (path === window.location.pathname + window.location.search) return
  if (window.location.pathname === '/') pickSearch = window.location.search
  void transition(path, () => {
    window.history.pushState(null, '', path)
    window.dispatchEvent(new Event(CHANGE))
    window.scrollTo?.({ top: 0 })
  })
}

// Back and forward: the URL has already changed; only the screen change is animated.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    void transition(window.location.pathname, () => window.dispatchEvent(new Event(CHANGE)))
  })
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE, onChange)
  return () => window.removeEventListener(CHANGE, onChange)
}

export function useRoute(): Route {
  const pathname = useSyncExternalStore(subscribe, () => window.location.pathname)
  return parseRoute(pathname)
}

/**
 * For in-app links: a normal click navigates without a reload, while ctrl/cmd/middle click
 * still opens a new tab, as with any link.
 */
export function onLinkClick(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return
  event.preventDefault()
  navigate(event.currentTarget.getAttribute('href') ?? '/')
}
