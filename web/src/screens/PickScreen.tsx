import { CalendarClock, List, Sparkles } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from 'react'
import { BestMatch } from '@/components/BestMatch'
import { NO_TOURS, type Tours } from '@/lib/brief'
import { Globe } from '@/components/Globe'
import { NewestIssues } from '@/components/NewestIssues'
import { NumberTicker } from '@/components/NumberTicker'
import { RepoList } from '@/components/RepoList'
import { StackChips } from '@/components/StackChips'
import type { Catalog, Repo, Stack } from '@/lib/catalog'
import { defaultRepo, matchesStacks, newestIssues, openIssues, rankRepos, tier } from '@/lib/health'
import { readNewest, readRepo, readStacks, writeState } from '@/lib/urlState'
import { cn } from '@/lib/utils'

type View = 'map' | 'list' | 'newest'
const VIEWS: View[] = ['map', 'list', 'newest']

/** `tours` says which issues have a full guided tour and which have a keyword page. */
export function PickScreen({ catalog, tours = NO_TOURS }: { catalog: Catalog; tours?: Tours }) {
  const [stacks, setStacks] = useState<Set<Stack>>(() => readStacks())
  const [selectedName, setSelectedName] = useState<string | undefined>(() => readRepo())
  const [view, setView] = useState<View>(() => {
    if (readNewest()) return 'newest'
    return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches ? 'list' : 'map'
  })

  const visible = useMemo(
    () => rankRepos(catalog.repos.filter((r) => matchesStacks(r, stacks))),
    [catalog.repos, stacks],
  )
  const newest = useMemo(() => newestIssues(visible), [visible])
  const selected: Repo | undefined =
    visible.find((r) => r.fullName === selectedName) ?? defaultRepo(catalog.repos, stacks)

  // Only a repo the page actually shows goes into the URL.
  const shownName = selectedName && visible.some((r) => r.fullName === selectedName) ? selectedName : undefined
  useEffect(() => writeState(stacks, shownName, view === 'newest'), [stacks, shownName, view])

  const stats = useMemo(
    () => ({
      repos: catalog.repos.length,
      issues: catalog.repos.reduce((n, r) => n + (r.closedToOutsiders ? 0 : openIssues(r).length), 0),
      welcoming: catalog.repos.filter((r) => tier(r) === 'welcoming').length,
    }),
    [catalog.repos],
  )

  function toggle(s: Stack) {
    const next = new Set(stacks)
    if (next.has(s)) next.delete(s)
    else next.add(s)
    setStacks(next)
    // A selection hidden by the new filter is dropped, so it cannot jump back later.
    const current = catalog.repos.find((r) => r.fullName === selectedName)
    if (current && !matchesStacks(current, next)) setSelectedName(undefined)
  }

  const bestMatch = (
    <BestMatch key="best" repo={selected} stacks={stacks} tours={tours} className="lg:col-start-2 lg:row-start-1" />
  )
  const viewPanel = (
    <AnimatePresence key="view" mode="wait" initial={false}>
      <m.div
        key={view}
        className="min-w-0 lg:col-start-1 lg:row-start-1"
        initial={{ opacity: 0, y: 8, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.99 }}
        transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
      >
        {view === 'map' ? (
          <Globe visible={visible} selected={selected} onSelect={(r) => setSelectedName(r.fullName)} />
        ) : view === 'newest' ? (
          <NewestIssues key={[...stacks].sort().join(',')} items={newest} tours={tours} />
        ) : (
          <RepoList key={[...stacks].sort().join(',')} repos={visible} selected={selected} onSelect={(r) => setSelectedName(r.fullName)} />
        )}
      </m.div>
    </AnimatePresence>
  )

  return (
    <section aria-labelledby="pick-title">
      <p className="rise font-mono text-xs tracking-[1.5px] text-mint uppercase">Step 1 · Pick</p>
      <h1 id="pick-title" className="mt-2 mb-1.5 text-3xl leading-[1.08] font-bold tracking-tight md:text-[40px]">
        {/* Word by word, then the promise lands as one piece. */}
        {['Find', 'an', 'issue', 'where'].map((w, i) => (
          <span key={w} style={delay(40 + i * 70)} className="word-in">
            {w}{' '}
          </span>
        ))}
        <span style={delay(360)} className="word-in text-gradient">
          someone will actually reply.
        </span>
      </h1>
      <p style={delay(120)} className="rise max-w-[680px] text-base text-soft">
        Every dot is an open-source repo. Brighter means maintainers reply fast and merge newcomers’ PRs, measured from
        their last 90 days on GitHub. Tell us what you know and the globe fills with repos that fit.
      </p>

      <dl style={delay(180)} className="rise mt-5 flex flex-wrap gap-x-8 gap-y-2 text-sm text-soft">
        <Stat label="repos tracked" value={stats.repos} />
        <Stat label="free beginner issues" value={stats.issues} />
        <Stat label="welcoming repos" value={stats.welcoming} />
      </dl>

      <div style={delay(240)} className="rise mt-5 flex flex-wrap items-center justify-between gap-3">
        <StackChips selected={stacks} onToggle={toggle} />
        <div role="group" aria-label="View" className="relative inline-grid grid-cols-3 rounded-[11px] border border-line bg-bg2 p-[3px]">
          {/* The pill slides under whichever view is on. */}
          <span
            aria-hidden
            className="absolute inset-y-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-lg bg-card2 shadow-[0_2px_10px_-4px_#000] transition-transform duration-300 ease-out-soft"
            style={{ transform: `translateX(${VIEWS.indexOf(view) * 100}%)` }}
          />
          <ViewButton on={view === 'map'} onClick={() => setView('map')} icon={<Sparkles className="size-4" />}>
            Map
          </ViewButton>
          <ViewButton on={view === 'list'} onClick={() => setView('list')} icon={<List className="size-4" />}>
            List
          </ViewButton>
          <ViewButton on={view === 'newest'} onClick={() => setView('newest')} icon={<CalendarClock className="size-4" />}>
            Newest
          </ViewButton>
        </div>
      </div>

      <div style={delay(320)} className="rise mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* The best match comes first in the page, so phones and screen readers reach the one primary
            action before a long list. In Newest the list is what was asked for, so it comes first.
            On desktop the grid keeps the best match in the right column. */}
        {view === 'newest' ? [viewPanel, bestMatch] : [bestMatch, viewPanel]}
      </div>
    </section>
  )
}

function delay(ms: number): CSSProperties {
  return { '--d': `${ms}ms` } as CSSProperties
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="order-2">{label}</dt>
      <dd className="order-1 text-xl font-extrabold text-ink">
        <NumberTicker value={value} />
      </dd>
    </div>
  )
}

function ViewButton({ on, onClick, icon, children }: { on: boolean; onClick: () => void; icon: ReactNode; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'relative flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-mint',
        on ? 'text-ink' : 'text-soft hover:text-ink',
      )}
    >
      <span aria-hidden>{icon}</span>
      {children}
    </button>
  )
}
