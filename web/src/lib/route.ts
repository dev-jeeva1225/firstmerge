import { useSyncExternalStore } from 'react'

/**
 * Two screens, so no router library: the path says which one.
 *   /                                  Pick
 *   /understand/<owner>/<repo>/<n>     Understand (a tour of one issue)
 * The host serves index.html for every path (web/vercel.json, Vite in dev).
 */
export type Route = { name: 'pick' } | { name: 'understand'; repo: string; issue: number }

const UNDERSTAND = /^\/understand\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/([1-9][0-9]{0,8})\/?$/
const CHANGE = 'fm:navigate'

export function parseRoute(pathname: string): Route {
  const match = UNDERSTAND.exec(pathname)
  if (match) return { name: 'understand', repo: `${match[1]}/${match[2]}`, issue: Number(match[3]) }
  return { name: 'pick' }
}

export const understandPath = (repo: string, issue: number) => `/understand/${repo}/${issue}`

let pickSearch = ''

/** The Pick screen as the visitor left it (stacks, chosen repo), for "back to issues" links. */
export const pickPath = () => `/${pickSearch}`

/** Moves to a path inside the app without a page load. Back and forward still work. */
export function navigate(path: string) {
  if (path === window.location.pathname + window.location.search) return
  if (window.location.pathname === '/') pickSearch = window.location.search
  window.history.pushState(null, '', path)
  window.dispatchEvent(new Event(CHANGE))
  window.scrollTo?.({ top: 0 })
}

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange)
  window.addEventListener(CHANGE, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(CHANGE, onChange)
  }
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
