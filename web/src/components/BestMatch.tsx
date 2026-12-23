import { ArrowUpRight, Clock, MessageCircle, Puzzle } from 'lucide-react'
import type { ReactNode } from 'react'
import { AnimatePresence } from 'motion/react'
import * as m from 'motion/react-m'
import { buttonVariants } from '@/components/ui/button-variants'
import { issueUrl, type Repo, type Stack } from '@/lib/catalog'
import { bestIssue, formatAgo, formatHours, formatRate } from '@/lib/health'
import { cn } from '@/lib/utils'

type Props = { repo?: Repo; stacks: ReadonlySet<Stack> }

/** The side panel: one best issue for the chosen repo, why it is a good fit, and the rest. */
export function BestMatch({ repo, stacks }: Props) {
  return (
    // On wide screens the panel takes the map's height and scrolls inside itself, so the list below the
    // best match is never cut off. On narrow screens it grows with its content.
    <aside aria-label="Best match" className="card relative min-w-0">
      <div className="panel-scroll flex flex-col gap-3.5 p-5 lg:absolute lg:inset-0 lg:overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={repo?.fullName ?? 'none'}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex flex-col gap-3.5"
          >
            {repo ? <Panel repo={repo} stacks={stacks} /> : <Empty />}
          </m.div>
        </AnimatePresence>
      </div>
      {/* A short announcement instead of a live region over the whole panel. */}
      <p role="status" className="sr-only">
        {announcement(repo)}
      </p>
    </aside>
  )
}

function announcement(repo?: Repo): string {
  if (!repo) return 'No repo matches these skills.'
  if (repo.closedToOutsiders) return `${repo.fullName}: closed to outsiders.`
  const best = bestIssue(repo)
  return best ? `${repo.fullName}: best issue #${best.number}, ${best.title}` : `${repo.fullName}: no free beginner issues.`
}

function Empty() {
  return <p className="text-soft">No repo matches these skills yet. Pick another stack.</p>
}

function Panel({ repo, stacks }: { repo: Repo; stacks: ReadonlySet<Stack> }) {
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
  const best = bestIssue(repo)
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
            <Why icon={<Puzzle className="size-4" />}>
              {matched.length > 0 ? `Matches your ${matched.join(' + ')}` : `Uses ${repo.stack.join(', ')}`}
            </Why>
            <Why icon={<MessageCircle className="size-4" />}>
              {repo.score === null
                ? `Too few newcomer PRs (${repo.newcomerPrCount}) to judge reply speed yet`
                : `Maintainers reply in ${formatHours(repo.medianFirstReplyHours)}, merge ${formatRate(repo.newcomerMergeRate)} of newcomer PRs`}
            </Why>
            <Why icon={<Clock className="size-4" />}>
              Nobody has claimed it · {best.commentCount} comment{best.commentCount === 1 ? '' : 's'} · updated{' '}
              {formatAgo(best.updatedAt)}
            </Why>
          </ul>
          <a href={issueUrl(repo, best)} target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
            Open the issue on GitHub <ArrowUpRight aria-hidden className="size-4" />
          </a>
          <p className="mt-2.5 text-xs text-mute">Guided code tours for each issue arrive in the next release.</p>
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
          <p className="mt-2 text-[13px] text-mute">Claims expire after 21 days without activity. Try another repo.</p>
        </Card>
      )}
      {others.length > 0 && (
        <>
          <p className="text-[13px] text-mute">More in this repo</p>
          <ul className="grid gap-2">
            {others.map((issue) => (
              <li key={issue.number}>
                <a
                  href={issueUrl(repo, issue)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="grid gap-0.5 rounded-xl border border-line bg-bg2 px-3 py-[11px] transition hover:border-line2 hover:bg-card2 focus-visible:outline-2 focus-visible:outline-mint"
                >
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
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}

function Card({ ribbon, muted, children }: { ribbon: string; muted?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'relative rounded-[14px] border p-4 pt-5',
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

function Why({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span aria-hidden className="mt-0.5 text-mint">
        {icon}
      </span>
      <span>{children}</span>
    </li>
  )
}
