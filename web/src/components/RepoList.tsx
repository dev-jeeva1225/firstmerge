import type { Repo } from '@/lib/catalog'
import { TIER_COLOR } from '@/lib/colors'
import { formatHours, formatRate, openIssues, tier, TIERS } from '@/lib/health'
import { cn } from '@/lib/utils'

/** The accessible, mobile-friendly view of the same repos as the map. */
export function RepoList({ repos, selected, onSelect }: { repos: Repo[]; selected?: Repo; onSelect: (r: Repo) => void }) {
  return (
    <div className="card max-h-[480px] min-w-0 overflow-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Repos ranked by how they treat newcomers</caption>
        <thead className="sticky top-0 bg-card text-xs text-mute">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Repo</th>
            <th scope="col" className="px-3 py-3 font-medium">First reply</th>
            <th scope="col" className="px-3 py-3 font-medium">Newcomer PRs merged</th>
            <th scope="col" className="hidden px-4 py-3 text-right font-medium sm:table-cell">Free issues</th>
          </tr>
        </thead>
        <tbody>
          {repos.map((r) => {
            const t = tier(r)
            const sel = selected?.fullName === r.fullName
            return (
              <tr key={r.fullName} className={cn('border-t border-line', sel && 'bg-mint/8')}>
                <th scope="row" className="px-4 py-2.5 font-normal">
                  <button
                    type="button"
                    aria-pressed={sel}
                    onClick={() => onSelect(r)}
                    className="flex items-center gap-2.5 text-left font-mono text-[13px] hover:text-mint focus-visible:outline-2 focus-visible:outline-mint"
                  >
                    <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: TIER_COLOR[t] }} />
                    <span className="break-all">{r.fullName}</span>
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
  )
}
