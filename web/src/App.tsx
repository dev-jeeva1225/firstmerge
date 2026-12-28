import { lazy, Suspense, useEffect } from 'react'
import { LazyMotion, MotionConfig } from 'motion/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { Header } from '@/components/Header'
import { Button } from '@/components/ui/button'
import { fetchReady, fetchTour } from '@/lib/brief'
import { fetchCatalog } from '@/lib/catalog'
import { formatAgo } from '@/lib/health'
import { hasSessionHint, takeReturn } from '@/lib/auth'
import { navigate, onLinkClick, prefetch, PRIVACY_PATH, type Route, setPreloader, useRoute } from '@/lib/route'
import { REPO_URL } from '@/lib/site'
import { PickScreen } from '@/screens/PickScreen'

// The tour screen is its own chunk: a visitor who only picks never downloads it.
const loadMotionFeatures = () => import('@/lib/motion-features').then((m) => m.default)

const chunks = {
  understand: () => import('@/screens/UnderstandScreen'),
  build: () => import('@/screens/BuildScreen'),
  merge: () => import('@/screens/MergeScreen'),
  profile: () => import('@/screens/ProfileScreen'),
  privacy: () => import('@/screens/PrivacyScreen'),
}
const UnderstandScreen = lazy(() => chunks.understand().then((m) => ({ default: m.UnderstandScreen })))
const BuildScreen = lazy(() => chunks.build().then((m) => ({ default: m.BuildScreen })))
const MergeScreen = lazy(() => chunks.merge().then((m) => ({ default: m.MergeScreen })))
const ProfileScreen = lazy(() => chunks.profile().then((m) => ({ default: m.ProfileScreen })))
const PrivacyScreen = lazy(() => chunks.privacy().then((m) => ({ default: m.PrivacyScreen })))

// A profile is someone else's journey, so no step is shown as current or done (-2 matches no
// step and no connector).
const STEP = { pick: 0, understand: 1, build: 2, merge: 3, profile: -2, privacy: -2 } as const

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 10 * 60_000, retry: 2, refetchOnWindowFocus: false } },
})

/**
 * What opening a screen needs, loaded on hover or focus of a link and before a click's page
 * transition: the screen's chunk and, for an issue, its tour (a static file, never the API).
 */
function preload(route: Route): Promise<unknown> | undefined {
  if (route.name === 'pick') return undefined
  const jobs: Promise<unknown>[] = [chunks[route.name]()]
  if (route.name === 'understand' || route.name === 'build') {
    const { repo, issue } = route
    jobs.push(queryClient.prefetchQuery({ queryKey: ['tour', repo, issue], queryFn: ({ signal }) => fetchTour(repo, issue, signal) }))
  }
  return Promise.all(jobs)
}
setPreloader(preload)

/** Prefetches the screen behind any in-app link the pointer rests on or the keyboard reaches. */
function usePrefetchOnIntent() {
  useEffect(() => {
    const seen = new Set<string>()
    const onIntent = (e: Event) => {
      const link = e.target instanceof Element ? e.target.closest('a[href^="/"]') : null
      const href = link?.getAttribute('href')
      if (!href || href.startsWith('//') || seen.has(href)) return
      seen.add(href)
      prefetch(href)
    }
    document.addEventListener('pointerover', onIntent, { passive: true })
    document.addEventListener('focusin', onIntent)
    return () => {
      document.removeEventListener('pointerover', onIntent)
      document.removeEventListener('focusin', onIntent)
    }
  }, [])
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* Only the DOM animation features are loaded (smaller bundle); reducedMotion follows the OS setting. */}
      <LazyMotion features={loadMotionFeatures} strict>
        <MotionConfig reducedMotion="user">
          <Shell />
        </MotionConfig>
      </LazyMotion>
    </QueryClientProvider>
  )
}

/** Feeds the mouse position to the page-wide glow (`.cursor-glow`), at most once a frame. */
function useCursorGlow() {
  useEffect(() => {
    let frame = 0
    const root = document.documentElement
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        root.style.setProperty('--cx', `${e.clientX}px`)
        root.style.setProperty('--cy', `${e.clientY}px`)
        root.dataset.pointer = 'on'
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      cancelAnimationFrame(frame)
    }
  }, [])
}

function Shell() {
  const route = useRoute()
  usePrefetchOnIntent()
  useCursorGlow()
  // Back from GitHub sign-in (which always lands on /): return to where the user was.
  useEffect(() => {
    if (!hasSessionHint()) return
    const back = takeReturn()
    if (back) navigate(back)
  }, [])
  const catalog = useCatalog()
  return (
    <>
      {/* The living background: slow aurora light and a glow that follows the mouse. */}
      <div aria-hidden className="aurora">
        <span />
        <span />
        <span />
      </div>
      <div aria-hidden className="cursor-glow" />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-mint focus:px-3 focus:py-2 focus:text-[#06101f]"
      >
        Skip to content
      </a>
      <Header
        updatedAgo={catalog.data ? formatAgo(catalog.data.generatedAt) : undefined}
        current={STEP[route.name]}
      />
      <main id="main" className="mx-auto min-h-[calc(100dvh-68px)] max-w-[1240px] px-4 pt-7 pb-24 sm:px-6">
        {/* A tour needs only its own file, so it never waits for the catalogue. */}
        {route.name === 'pick' ? (
          <Pick catalog={catalog} />
        ) : (
          <Suspense fallback={<ScreenLoading />}>
            {route.name === 'understand' && (
              <UnderstandScreen key={`${route.repo}#${route.issue}`} repo={route.repo} issue={route.issue} />
            )}
            {route.name === 'build' && (
              <BuildScreen key={`${route.repo}#${route.issue}`} repo={route.repo} issue={route.issue} />
            )}
            {route.name === 'merge' && <MergeScreen />}
            {route.name === 'profile' && <ProfileScreen key={route.login} login={route.login} />}
            {route.name === 'privacy' && <PrivacyScreen />}
          </Suspense>
        )}
      </main>
      <Footer />
    </>
  )
}

function Pick({ catalog }: { catalog: ReturnType<typeof useCatalog> }) {
  // Which issues have a tour. If this small file fails, the page still works without tours.
  const tours = useQuery({ queryKey: ['tours'], queryFn: ({ signal }) => fetchReady(signal), retry: 1 })
  return (
    <>
        {catalog.isPending && <Loading />}
        {catalog.isError && (
          <div role="alert" className="card mx-auto mt-16 max-w-md p-6 text-center">
            <h1 className="text-lg font-bold">Could not load the repo list</h1>
            <p className="mt-2 text-sm text-soft">Check your connection and try again.</p>
            <Button className="mt-4" size="sm" onClick={() => catalog.refetch()}>
              Try again
            </Button>
          </div>
        )}
        {catalog.data && catalog.data.dropped > 0 && (
          <p role="note" className="mb-4 rounded-lg border border-amber/40 px-3 py-2 text-sm text-amber">
            {catalog.data.dropped} repo{catalog.data.dropped === 1 ? ' was' : 's were'} skipped because their data did
            not pass validation. The numbers below leave them out.
          </p>
        )}
        {catalog.data && <PickScreen catalog={catalog.data} tours={tours.data} />}
    </>
  )
}

const useCatalog = () => useQuery({ queryKey: ['catalog'], queryFn: ({ signal }) => fetchCatalog(signal) })

function Loading() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading repos…</span>
      <div className="skeleton h-3 w-28 rounded" />
      <div className="skeleton mt-4 h-10 w-3/4 max-w-[640px] rounded" />
      <div className="skeleton mt-3 h-4 w-1/2 max-w-[520px] rounded" />
      <div className="mt-8 grid gap-5 lg:grid-cols-[1fr_400px]">
        <div className="card skeleton h-[480px]" />
        <div className="card skeleton h-[480px]" />
      </div>
    </div>
  )
}

/** While a screen's chunk loads. It fades in only after 200 ms, so a fast load shows no flash. */
function ScreenLoading() {
  return (
    <div role="status" aria-busy="true" className="fade-in-late">
      <span className="sr-only">Loading…</span>
      <div className="skeleton h-3 w-28 rounded" />
      <div className="skeleton mt-4 h-9 w-2/3 max-w-[560px] rounded" />
      <div className="skeleton mt-3 h-4 w-1/2 max-w-[440px] rounded" />
      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        <div className="card skeleton h-[320px]" />
        <div className="card skeleton h-[320px]" />
      </div>
    </div>
  )
}

function Footer() {
  const link = 'rounded transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-mint'
  return (
    <footer className="mx-auto max-w-[1240px] px-4 sm:px-6">
      <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line py-6 text-xs text-mute">
        <a href={PRIVACY_PATH} onClick={onLinkClick} className={link}>
          Privacy and your data
        </a>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={link}>
          Source on GitHub<span className="sr-only"> (opens in a new tab)</span>
        </a>
        <span>Free, no ads, no tracking.</span>
      </div>
    </footer>
  )
}
