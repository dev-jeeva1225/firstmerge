import { useRef, useState } from 'react'
import { Pager } from '@/components/Pager'
import { type Tours, tourOf } from '@/lib/brief'
import { TIER_COLOR } from '@/lib/colors'
import { formatAgo, formatHours, NEWEST_PER_REPO, type NewestIssue, tier, TIERS } from '@/lib/health'
import { buildPath, onLinkClick, understandPath } from '@/lib/route'
import { trackPointer } from '@/lib/utils'

export const NEWEST_PAGE_SIZE = 20

/**
 * Free issues from every matching repo by the day they were opened, 20 a page.
 * The parent keys it by the chosen stacks, so a new filter starts again at page 1.
 */
export function NewestIssues({ items, tours }: { items: NewestIssue[]; tours: Tours }) {
  const [page, setPage] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  // Fresh data can make the list shorter while a later page is open.
  const current = Math.min(page, Math.max(0, Math.ceil(items.length / NEWEST_PAGE_SIZE) - 1))
  const first = current * NEWEST_PAGE_SIZE

  function show(to: number) {
    setPage(to)
    if (scroller.current) scroller.current.scrollTop = 0
  }

  return (
    <section aria-label="Newest free issues" className="card spotlight min-w-0 overflow-hidden" onPointerMove={trackPointer}>
      {items.length === 0 ? (
        <p className="p-5 text-soft">No free issue matches these skills yet. Pick another stack.</p>
      ) : (
        <>
          <p className="border-b border-line px-4 py-3 text-xs text-mute">
            Newest first, at most {NEWEST_PER_REPO} per repo. The dot shows how the repo treats newcomers.
          </p>
          <div ref={scroller} className="panel-scroll max-h-[480px] overflow-auto">
            <ul>
              {items.slice(first, first + NEWEST_PAGE_SIZE).map(({ repo, issue }) => {
                const t = tier(repo)
                const tour = tourOf(tours, repo, issue)
                return (
                  <li key={`${repo.fullName}#${issue.number}`} className="border-b border-line last:border-b-0">
                    <a
                      href={tour ? understandPath(repo.fullName, issue.number) : buildPath(repo.fullName, issue.number)}
                      onClick={onLinkClick}
                      className="grid gap-1 px-4 py-3 transition-colors hover:bg-card2/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mint"
                    >
                      <span className="text-sm font-semibold break-words text-ink">{issue.title}</span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-soft">
                        <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: TIER_COLOR[t] }} />
                        <span className="font-mono [overflow-wrap:anywhere]">
                          {repo.fullName} · #{issue.number}
                        </span>
                        <span className="sr-only">, {TIERS.find((x) => x.tier === t)?.label},</span>
                        <span>opened {formatAgo(issue.createdAt)}</span>
                        {repo.medianFirstReplyHours !== null && (
                          <span>· replies in {formatHours(repo.medianFirstReplyHours)}</span>
                        )}
                        {tour === 'full' && (
                          <span className="rounded-full border border-sky/40 px-2 py-0.5 text-[11.5px] text-sky">guided tour</span>
                        )}
                      </span>
                    </a>
                  </li>
                )
              })}
            </ul>
          </div>
          <Pager
            label="Newest issues pages"
            noun="issues"
            page={current}
            pageSize={NEWEST_PAGE_SIZE}
            total={items.length}
            onPage={show}
            className="justify-end border-t border-line px-4 py-2.5"
          />
        </>
      )}
    </section>
  )
}
