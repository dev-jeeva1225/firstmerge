import { type CSSProperties, useRef, useState } from 'react'
import { Pager } from '@/components/Pager'
import type { Repo } from '@/lib/catalog'
import { TIER_COLOR } from '@/lib/colors'
import { formatHours, formatRate, openIssues, tier, TIERS } from '@/lib/health'
import { cn, trackPointer } from '@/lib/utils'

export const LIST_PAGE_SIZE = 20

type Props = { repos: Repo[]; selected?: Repo; onSelect: (r: Repo) => void }

/**
 * The accessible, mobile-friendly view of the same repos as the globe, all of them, 20 a page.
 * It opens on the page that holds the selected repo. The parent keys it by the chosen stacks,
 * so a new filter starts again on that page.
 */
export function RepoList({ repos, selected, onSelect }: Props) {
  const pages = Math.max(1, Math.ceil(repos.length / LIST_PAGE_SIZE))
  const [page, setPage] = useState(() => {
    const at = selected ? repos.findIndex((r) => r.fullName === selected.fullName) : -1
    return at < 0 ? 0 : Math.floor(at / LIST_PAGE_SIZE)
  })
  const current = Math.min(page, pages - 1)
  const first = current * LIST_PAGE_SIZE
  const shown = repos.slice(first, first + LIST_PAGE_SIZE)
  const scroller = useRef<HTMLDivElement>(null)

  function show(to: number) {
    setPage(to)
    if (scroller.current) scroller.current.scrollTop = 0
  }

  return (
    // The border sits on the outer box and the scroll (with its bottom fade) on the inner one,
    // so the fade never hides the card's bottom border.
    <div className="card spotlight min-w-0 overflow-hidden" onPointerMove={trackPointer}>
      <div ref={scroller} className="panel-scroll max-h-[480px] overflow-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Repos ranked by how they treat newcomers</caption>
          {/* z-10: rows animate in with a transform, which paints them above an un-layered sticky
              header, so scrolled rows showed through the column names. */}
          <thead className="sticky top-0 z-10 bg-card text-xs text-mute shadow-[inset_0_-1px_0_var(--color-line)]">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Repo</th>
              <th scope="col" className="px-3 py-3 font-medium">First reply</th>
              <th scope="col" className="px-3 py-3 font-medium">Newcomer PRs merged</th>
              <th scope="col" className="hidden px-4 py-3 text-right font-medium sm:table-cell">Free issues</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const t = tier(r)
              const sel = selected?.fullName === r.fullName
              return (
                <tr
                  key={r.fullName}
                  style={{ '--d': `${Math.min(i * 25, 400)}ms` } as CSSProperties}
                  className={cn('row-in border-t border-line transition-colors hover:bg-card2/60', sel && 'bg-mint/8 hover:bg-mint/10')}
                >
                  <th scope="row" className="px-4 py-2.5 font-normal">
                    <button
                      type="button"
                      aria-pressed={sel}
                      onClick={() => onSelect(r)}
                      className="group flex items-center gap-2.5 text-left font-mono text-[13px] transition-colors hover:text-mint focus-visible:outline-2 focus-visible:outline-mint"
                    >
                      <span
                        aria-hidden
                        className="size-2.5 shrink-0 rounded-full transition-transform duration-300 group-hover:scale-125"
                        style={{ background: TIER_COLOR[t], boxShadow: `0 0 10px -2px ${TIER_COLOR[t]}` }}
                      />
                      {/* Prefer a break after the owner; break inside a word only when one part alone is too wide. */}
                    <span className="[overflow-wrap:anywhere]">
                      {r.fullName.split('/')[0]}/<wbr />
                      {r.fullName.split('/')[1]}
                    </span>
                      <span className="sr-only">, {TIERS.find((x) => x.tier === t)?.label}</span>
                    </button>
                  </th>
                  <td className="px-3 py-2.5 text-soft">{r.closedToOutsiders ? '—' : formatHours(r.medianFirstReplyHours)}</td>
                  <td className="px-3 py-2.5 text-soft">
                    {r.closedToOutsiders ? 'closed to outsiders' : r.score === null ? 'too few PRs to judge' : formatRate(r.newcomerMergeRate)}
                  </td>
                  <td className="hidden px-4 py-2.5 text-right text-soft sm:table-cell">{r.closedToOutsiders ? '—' : openIssues(r).length}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <Pager
        label="Repo list pages"
        noun="repos"
        page={current}
        pageSize={LIST_PAGE_SIZE}
        total={repos.length}
        onPage={show}
        className="justify-end border-t border-line px-4 py-2.5"
      />
    </div>
  )
}
