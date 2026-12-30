import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Clock, MessageCircle, Puzzle } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import { buttonVariants } from '@/components/ui/button-variants'
import { briefKey, type Tours } from '@/lib/brief'
import { type Issue, issueUrl, type Repo, type Stack } from '@/lib/catalog'
import { bestIssue, formatAgo, formatHours, formatRate } from '@/lib/health'
import { buildPath, onLinkClick, understandPath } from '@/lib/route'
import { cn, magnetic, tiltPointer, trackPointer, untilt } from '@/lib/utils'

type Props = { repo?: Repo; stacks: ReadonlySet<Stack>; tours: Tours; className?: string }

/** Which Understand page an unclaimed issue has: a full AI tour, a keyword page, or none. */
function tourOf(tours: Tours, repo: Repo, issue: Issue): 'full' | 'keyword' | null {
  if (issue.claimed) return null
  const key = briefKey(repo.fullName, issue.number)
  return tours.full.has(key) ? 'full' : tours.keyword.has(key) ? 'keyword' : null
}

const bestFor = (repo: Repo, tours: Tours) => bestIssue(repo, (i) => tourOf(tours, repo, i) === 'full')

/** The side panel: one best issue for the chosen repo, why it is a good fit, and the rest. */
export function BestMatch({ repo, stacks, tours, className }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  // A new repo starts at the top, so its best match is never hidden above the fold.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [repo?.fullName])

  return (
    // On wide screens the panel takes the map's height (at least 480 px, so a short list view cannot squeeze it)
    // and scrolls inside itself. On narrow screens it grows with its content.
    <aside
      aria-label="Best match"
      className={cn('card spotlight relative min-w-0 lg:min-h-[480px]', className)}
      onPointerMove={trackPointer}
    >
      <div ref={scroller} className="panel-scroll flex flex-col gap-3.5 p-5 lg:absolute lg:inset-0 lg:overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={repo?.fullName ?? 'none'}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex flex-col gap-3.5"
          >
            {repo ? <Panel repo={repo} stacks={stacks} tours={tours} /> : <Empty />}
          </m.div>
        </AnimatePresence>
      </div>
      {/* A short announcement instead of a live region over the whole panel. */}
      <p role="status" className="sr-only">
        {announcement(tours, repo)}
      </p>
    </aside>
  )
}

function announcement(tours: Tours, repo?: Repo): string {
  if (!repo) return 'No repo matches these skills.'
  if (repo.closedToOutsiders) return `${repo.fullName}: closed to outsiders.`
  const best = bestFor(repo, tours)
  return best ? `${repo.fullName}: best issue #${best.number}, ${best.title}` : `${repo.fullName}: no free beginner issues.`
}

function Empty() {
  return <p className="text-soft">No repo matches these skills yet. Pick another stack.</p>
}

function Panel({ repo, stacks, tours }: Props & { repo: Repo }) {
  const tourFor = (issue: Issue) => tourOf(tours, repo, issue)
  if (repo.closedToOutsiders) {
    return (
      <Card ribbon="HIDDEN" muted>
        <p className="font-mono text-[12.5px] text-soft">{repo.fullName}</p>
        <h2 className="mt-1 mb-2 text-base leading-snug font-bold">This repo only accepts PRs from its own team right now.</h2>
        <p className="text-[13px] text-mute">
          We saw several outside PRs in the last 90 days and none were merged. Pick a brighter dot.
        </p>
      </Card>
    )
  }
  const best = bestFor(repo, tours)
  const others = repo.issues.filter((i) => i !== best)
  const matched = repo.stack.filter((s) => stacks.has(s as Stack))
  return (
    <>
      {best ? (
        <Card ribbon="BEST MATCH FOR YOU">
          <p className="font-mono text-[12.5px] text-soft">
            {repo.fullName} · #{best.number}
          </p>
          <h2 className="mt-1 mb-2.5 text-base leading-snug font-bold break-words">{best.title}</h2>
          <ul className="mb-3.5 grid gap-1.5 text-[13px] text-soft">
            <Why i={0} icon={<Puzzle className="size-4" />}>
              {matched.length > 0 ? `Matches your ${matched.join(' + ')}` : `Uses ${repo.stack.join(', ')}`}
            </Why>
            <Why i={1} icon={<MessageCircle className="size-4" />}>
              {repo.score === null
                ? `Too few newcomer PRs (${repo.newcomerPrCount}) to judge reply speed yet`
                : `Maintainers reply in ${formatHours(repo.medianFirstReplyHours)}, merge ${formatRate(repo.newcomerMergeRate)} of newcomer PRs`}
            </Why>
            <Why i={2} icon={<Clock className="size-4" />}>
              Nobody has claimed it · {best.commentCount} comment{best.commentCount === 1 ? '' : 's'} · updated{' '}
              {formatAgo(best.updatedAt)}
            </Why>
          </ul>
          {tourFor(best) ? (
            <>
              <a
                href={understandPath(repo.fullName, best.number)}
                onClick={onLinkClick}
                {...magnetic}
                className={cn(buttonVariants(), 'shine magnetic group')}
              >
                Understand this issue{' '}
                <ArrowRight
                  aria-hidden
                  className="size-4 transition-transform duration-300 ease-out-soft group-hover:translate-x-0.5"
                />
              </a>
              <p className="mt-2.5 text-xs text-mute">
                {tourFor(best) === 'full'
                  ? 'A guided tour of the exact code, about three minutes.'
                  : 'No AI tour yet: the files most likely involved, from a keyword match.'}{' '}
                <a
                  href={issueUrl(repo, best)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-soft underline-offset-2 hover:underline"
                >
                  Or open it on GitHub
                </a>
              </p>
            </>
          ) : (
            <>
              {/* No tour yet: the journey still goes on, to Build (claim, checklist, tracking). */}
              <a
                href={buildPath(repo.fullName, best.number)}
                onClick={onLinkClick}
                {...magnetic}
                className={cn(buttonVariants(), 'shine magnetic group')}
              >
                Start on this issue{' '}
                <ArrowRight
                  aria-hidden
                  className="size-4 transition-transform duration-300 ease-out-soft group-hover:translate-x-0.5"
                />
              </a>
              <p className="mt-2.5 text-xs text-mute">
                No code tour for this issue yet; new ones are added every few hours. You can still claim it, plan it
                and track your PR here.{' '}
                <a
                  href={issueUrl(repo, best)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-soft underline-offset-2 hover:underline"
                >
                  Read it on GitHub
                  <ArrowUpRight aria-hidden className="ml-0.5 inline size-3" />
                </a>
              </p>
            </>
          )}
        </Card>
      ) : repo.issues.length === 0 ? (
        <Card ribbon="NO ISSUES" muted>
          <p className="font-mono text-[12.5px] text-soft">{repo.fullName}</p>
          <h2 className="mt-1 text-base font-bold">No open beginner issues right now.</h2>
          <p className="mt-2 text-[13px] text-mute">Maintainers add new ones often. Try another repo for today.</p>
        </Card>
      ) : (
        <Card ribbon="ALL CLAIMED" muted>
          <p className="font-mono text-[12.5px] text-soft">{repo.fullName}</p>
          <h2 className="mt-1 text-base font-bold">Every beginner issue here is taken right now.</h2>
          <p className="mt-2 text-[13px] text-mute">Someone is assigned, has an open PR or asked to work on each one. Try another repo.</p>
        </Card>
      )}
      {others.length > 0 && <MoreIssues key={repo.fullName} repo={repo} issues={others} tourFor={tourFor} />}
    </>
  )
}

const PAGE_SIZE = 5
const PAGER =
  'grid size-8 place-items-center rounded-lg border border-line2 text-soft transition-colors hover:bg-card2 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent'


type MoreProps = { repo: Repo; issues: Issue[]; tourFor: (issue: Issue) => 'full' | 'keyword' | null }

/**
 * The rest of the repo's issues, five at a time, so a repo with 40 issues does not turn the panel into a long scroll.
 * The page is local state, not in the URL: it is keyed by repo, so a new repo starts again at page 1.
 */
function MoreIssues({ repo, issues, tourFor }: MoreProps) {
  const [page, setPage] = useState(0)
  const headingId = useId()
  const prev = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const pages = Math.ceil(issues.length / PAGE_SIZE)
  const first = page * PAGE_SIZE
  const shown = issues.slice(first, first + PAGE_SIZE)
  const last = first + shown.length

  // Focus stays on the button pressed. At either end that button turns disabled, so focus moves to the other one.
  function go(to: number) {
    flushSync(() => setPage(to))
    if (to === 0) next.current?.focus()
    else if (to === pages - 1) prev.current?.focus()
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3.5">
      {/* The controls sit next to the heading, not under the list: the panel scrolls inside the
          page, and controls below five cards would be out of sight. */}
      <div className="flex items-center justify-between gap-2">
        <p id={headingId} className="text-[13px] text-mute">
          More in this repo
        </p>
        {pages > 1 && (
          <nav aria-label="More issues pages" className="flex items-center gap-1">
            <span aria-hidden className="mr-1 text-xs text-mute tabular-nums">
              {first + 1}–{last} of {issues.length}
            </span>
            <button
              ref={prev}
              type="button"
              onClick={() => go(page - 1)}
              disabled={page === 0}
              className={PAGER}
            >
              <ChevronLeft aria-hidden className="size-4" />
              <span className="sr-only">Previous</span>
            </button>
            <button
              ref={next}
              type="button"
              onClick={() => go(page + 1)}
              disabled={page === pages - 1}
              className={PAGER}
            >
              <ChevronRight aria-hidden className="size-4" />
              <span className="sr-only">Next</span>
            </button>
            <p aria-live="polite" className="sr-only">
              Showing issues {first + 1} to {last} of {issues.length}
            </p>
          </nav>
        )}
      </div>
      <ul className="grid gap-2">
        {shown.map((issue, i) => (
          <m.li
            key={issue.number}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: Math.min(0.2 + i * 0.05, 0.6), ease: [0.2, 0.8, 0.2, 1] }}
          >
            <a
              href={tourFor(issue) ? understandPath(repo.fullName, issue.number) : buildPath(repo.fullName, issue.number)}
              onClick={onLinkClick}
              className="group relative grid gap-0.5 rounded-xl border border-line bg-bg2 py-[11px] pr-8 pl-3 transition duration-200 ease-out-soft hover:-translate-y-0.5 hover:border-line2 hover:bg-card2 hover:shadow-[0_10px_24px_-14px_#000] focus-visible:outline-2 focus-visible:outline-mint"
            >
              <ChevronRight
                aria-hidden
                className="absolute top-1/2 right-2.5 size-4 -translate-x-1 -translate-y-1/2 text-mute opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100"
              />
              <span className={cn('text-sm font-semibold break-words', issue.claimed ? 'text-mute' : 'text-ink')}>
                {issue.title}
              </span>
              <span className="mt-1 flex flex-wrap gap-1.5 text-[11.5px]">
                <span className="rounded-full border border-line px-2 py-0.5 text-soft">#{issue.number}</span>
                {issue.claimed ? (
                  <span className="rounded-full border border-line px-2 py-0.5 text-mute line-through">claimed</span>
                ) : (
                  <span className="rounded-full border border-mint/35 px-2 py-0.5 text-mint">unclaimed</span>
                )}
                {tourFor(issue) === 'full' && (
                  <span className="rounded-full border border-sky/40 px-2 py-0.5 text-sky">guided tour</span>
                )}
              </span>
            </a>
          </m.li>
        ))}
      </ul>
    </section>
  )
}

function Card({ ribbon, muted, children }: { ribbon: string; muted?: boolean; children: ReactNode }) {
  return (
    <div
      onPointerMove={muted ? undefined : tiltPointer}
      onPointerLeave={muted ? undefined : untilt}
      className={cn(
        'relative rounded-[14px] border p-4 pt-5',
        !muted && 'tilt',
        muted ? 'border-line' : 'border-beam border-mint/40 bg-gradient-to-b from-mint/6 to-transparent',
      )}
    >
      <span
        className={cn(
          'absolute -top-2.5 left-3.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide text-[#06101f]',
          muted ? 'bg-closed text-ink' : 'bg-mint',
        )}
      >
        {ribbon}
      </span>
      {children}
    </div>
  )
}

function Why({ i, icon, children }: { i: number; icon: ReactNode; children: ReactNode }) {
  return (
    <m.li
      className="flex items-start gap-2"
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.35, delay: 0.12 + i * 0.07, ease: [0.2, 0.8, 0.2, 1] }}
    >
      <span aria-hidden className="mt-0.5 text-mint">
        {icon}
      </span>
      <span>{children}</span>
    </m.li>
  )
}
