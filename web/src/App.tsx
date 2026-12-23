import { domAnimation, LazyMotion, MotionConfig } from 'motion/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { Header } from '@/components/Header'
import { Button } from '@/components/ui/button'
import { fetchCatalog } from '@/lib/catalog'
import { formatAgo } from '@/lib/health'
import { PickScreen } from '@/screens/PickScreen'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 10 * 60_000, retry: 2, refetchOnWindowFocus: false } },
})

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* Only the DOM animation features are loaded (smaller bundle); reducedMotion follows the OS setting. */}
      <LazyMotion features={domAnimation} strict>
        <MotionConfig reducedMotion="user">
          <Shell />
        </MotionConfig>
      </LazyMotion>
    </QueryClientProvider>
  )
}

function Shell() {
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: ({ signal }) => fetchCatalog(signal) })
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-mint focus:px-3 focus:py-2 focus:text-[#06101f]"
      >
        Skip to content
      </a>
      <Header updatedAgo={catalog.data ? formatAgo(catalog.data.generatedAt) : undefined} />
      <main id="main" className="mx-auto max-w-[1240px] px-4 pt-7 pb-24 sm:px-6">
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
        {catalog.data && <PickScreen catalog={catalog.data} />}
      </main>
    </>
  )
}

function Loading() {
  return (
    <div role="status" aria-busy="true" className="animate-pulse">
      <span className="sr-only">Loading repos…</span>
      <div className="h-3 w-28 rounded bg-card2" />
      <div className="mt-4 h-10 w-3/4 max-w-[640px] rounded bg-card2" />
      <div className="mt-3 h-4 w-1/2 max-w-[520px] rounded bg-card2" />
      <div className="mt-8 grid gap-5 lg:grid-cols-[1fr_400px]">
        <div className="card h-[480px]" />
        <div className="card h-[480px]" />
      </div>
    </div>
  )
}
