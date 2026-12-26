import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowUpRight,
  Check,
  CircleDot,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  RefreshCw,
  Share2,
  Sparkles,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { ShareDialog } from '@/components/ShareCard'
import { TrackForm } from '@/components/TrackForm'
import { Button } from '@/components/ui/button'
import { ApiError, fetchMe, hasSessionHint, ServerAsleep } from '@/lib/auth'
import { confetti, firstTimeMerged } from '@/lib/confetti'
import { formatAgo } from '@/lib/health'
import { onLinkClick, pickPath } from '@/lib/route'
import { type Explanation, fetchTracked, refreshPr, type Review, stopTracking, type TrackedPr } from '@/lib/track'
import { cn } from '@/lib/utils'

/** Step 4: every tracked PR as a timeline, from opened to merged. */
export function MergeScreen() {
  const signedIn = hasSessionHint()
  const prs = useQuery({
    queryKey: ['prs'],
    queryFn: ({ signal }) => fetchTracked(signal),
    enabled: signedIn,
    retry: (count, error) => error instanceof ServerAsleep && count < 6,
    retryDelay: 10_000,
    staleTime: 60_000,
  })
  const [adding, setAdding] = useState(false)
  // The earliest merge is the "first merged PR" on the share card.
  const firstMerge = prs.data
    ?.filter((p) => p.state === 'MERGED' && p.mergedAt)
    .sort((a, b) => Date.parse(a.mergedAt!) - Date.parse(b.mergedAt!))[0]?.id

  // Confetti the first time a merge shows up here, once per PR.
  useEffect(() => {
    const merged = prs.data?.filter((p) => p.state === 'MERGED').map((p) => p.id) ?? []
    if (merged.length > 0 && firstTimeMerged(merged)) confetti()
  }, [prs.data])

  useEffect(() => {
    const previous = document.title
    document.title = 'Your pull requests · Merge · FirstMerge'
    return () => {
      document.title = previous
    }
  }, [])

  return (
    <>
      <div className="max-w-[760px]">
        <p className="rise text-xs font-bold tracking-[0.14em] text-mint uppercase">Step 4 · Merge</p>
        <h1 className="rise mt-2 text-[clamp(24px,3.2vw,36px)] leading-tight font-extrabold tracking-tight [--d:60ms]">
          We stay with you until it is merged.
        </h1>
        <p className="rise mt-3 text-[15.5px] text-soft [--d:120ms]">
          Checks, reviews and the merge, synced from GitHub every few hours. Review comments are shown as the maintainer
          wrote them.
        </p>
      </div>

      <div className="mt-6 grid gap-4">
        {!signedIn && (
          <section className="card rise max-w-xl p-5">
            <h2 className="text-base font-bold">Sign in to see your pull requests</h2>
            <p className="mt-1.5 mb-4 text-sm text-soft">Tracking needs to know whose PRs to follow.</p>
            <TrackForm />
          </section>
        )}
        {signedIn && prs.isPending && (
          <p role="status" className="text-sm text-mute">
            {prs.failureReason instanceof ServerAsleep
              ? 'Waking up the server, about a minute…'
              : 'Loading your pull requests…'}
          </p>
        )}
        {signedIn && prs.isError && (
          <div role="alert" className="card max-w-md p-5">
            <h2 className="font-bold">Could not load your pull requests</h2>
            <p className="mt-1.5 text-sm text-soft">
              {prs.error instanceof ApiError ? prs.error.message : 'The server did not answer. Try again.'}
            </p>
            <Button className="mt-3" size="sm" onClick={() => prs.refetch()}>
              Try again
            </Button>
          </div>
        )}
        {prs.data?.length === 0 && (
          <section className="card rise max-w-xl p-5">
            <h2 className="text-base font-bold">No pull requests tracked yet</h2>
            <p className="mt-1.5 mb-4 text-sm text-soft">
              Paste the link of a PR you opened on a repo FirstMerge lists, or{' '}
              <a href={pickPath()} onClick={onLinkClick} className="text-ink underline underline-offset-2">
                pick an issue first
              </a>
              .
            </p>
            <TrackForm />
          </section>
        )}
        {prs.data?.map((pr) => (
          <PrCard key={pr.id} pr={pr} firstMerge={pr.id === firstMerge} />
        ))}
        {prs.data && prs.data.length > 0 && (
          <div>
            {adding ? (
              <section className="card max-w-xl p-5">
                <TrackForm primary={false} />
              </section>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
                Track another pull request
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

function PrCard({ pr, firstMerge }: { pr: TrackedPr; firstMerge: boolean }) {
  const client = useQueryClient()
  const me = useQuery({ queryKey: ['me'], queryFn: ({ signal }) => fetchMe(signal) })
  const [sharing, setSharing] = useState(false)
  const update = (next: TrackedPr) =>
    client.setQueryData<TrackedPr[]>(['prs'], (all) => all?.map((p) => (p.id === next.id ? next : p)))
  const refresh = useMutation({
    mutationFn: () => refreshPr(pr.id),
    onSuccess: update,
  })
  const stop = useMutation({
    mutationFn: () => stopTracking(pr.id),
    onSuccess: () => client.setQueryData<TrackedPr[]>(['prs'], (all) => all?.filter((p) => p.id !== pr.id)),
  })
  const failed = refresh.error ?? stop.error

  return (
    <article aria-labelledby={`pr-${pr.id}`} className="card rise p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-[12.5px] text-soft">
            {pr.repo} · #{pr.number}
          </p>
          <h2 id={`pr-${pr.id}`} className="mt-1 text-lg leading-snug font-bold break-words">
            <a href={pr.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
              {pr.title}
              <span className="sr-only"> (opens GitHub)</span>
            </a>
          </h2>
        </div>
        <StateBadge pr={pr} />
      </header>

      <ol className="relative mt-5 grid gap-4">
        <span aria-hidden className="absolute top-2 bottom-2 left-[13px] w-px bg-line2" />
        <Event icon={<GitPullRequest className="size-3.5" />} tone="mint" at={pr.createdAt} title="Pull request opened">
          +{pr.additions} −{pr.deletions} in {pr.changedFiles} file
          {pr.changedFiles === 1 ? '' : 's'}
          {pr.issueNumber ? ` · closes #${pr.issueNumber}` : ''}
          {pr.draft ? ' · draft' : ''}
        </Event>
        {pr.checks && <Checks state={pr.checks} />}
        {pr.reviews.map((r, i) => (
          <ReviewEvent key={`${r.url ?? i}`} review={r} />
        ))}
        {pr.state === 'MERGED' && pr.mergedAt && (
          <Event icon={<GitMerge className="size-3.5" />} tone="merge" at={pr.mergedAt} title="Merged 🎉">
            {pr.mergedBy ? `by @${pr.mergedBy} · ` : ''}you are now a contributor to {pr.repo}
          </Event>
        )}
        {pr.state === 'CLOSED' && pr.closedAt && (
          <Event icon={<X className="size-3.5" />} tone="mute" at={pr.closedAt} title="Closed without merging">
            It happens. Read the last comments, then pick another issue.
          </Event>
        )}
      </ol>

      <footer className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-4 text-xs text-mute">
        <span>Synced {formatAgo(pr.lastSyncedAt)}</span>
        {pr.state === 'OPEN' && (
          <Button variant="ghost" size="sm" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
            <RefreshCw
              aria-hidden
              className={cn('size-3.5', refresh.isPending && 'animate-spin motion-reduce:animate-none')}
            />
            Refresh
          </Button>
        )}
        {pr.state === 'MERGED' && pr.mergedAt && me.data && (
          <Button size="sm" onClick={() => setSharing(true)}>
            <Share2 aria-hidden className="size-3.5" />
            Share your merge
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => stop.mutate()} disabled={stop.isPending}>
          Stop tracking
        </Button>
        {failed && (
          <span role="alert" className="text-amber">
            {failed instanceof ApiError ? failed.message : 'That did not work. Try again in a minute.'}
          </span>
        )}
      </footer>
      {sharing && me.data && pr.mergedAt && (
        <ShareDialog
          name={me.data.name || me.data.login}
          login={me.data.login}
          pr={{ ...pr, mergedAt: pr.mergedAt, reviews: pr.reviews.length }}
          first={firstMerge}
          onClose={() => setSharing(false)}
        />
      )}
    </article>
  )
}

function StateBadge({ pr }: { pr: TrackedPr }) {
  const [label, cls] =
    pr.state === 'MERGED'
      ? ['Merged', 'border-merge/50 text-merge']
      : pr.state === 'CLOSED'
        ? ['Closed', 'border-line2 text-mute']
        : pr.reviewDecision === 'CHANGES_REQUESTED'
          ? ['Changes requested', 'border-amber/50 text-amber']
          : pr.reviewDecision === 'APPROVED'
            ? ['Approved', 'border-mint/50 text-mint']
            : ['Open', 'border-sky/50 text-sky']
  return <span className={cn('flex-none rounded-full border px-2.5 py-0.5 text-xs font-semibold', cls)}>{label}</span>
}

type Tone = 'mint' | 'amber' | 'merge' | 'mute' | 'sky'
const TONES: Record<Tone, string> = {
  mint: 'border-mint text-mint',
  amber: 'border-amber text-amber',
  merge: 'border-merge text-merge',
  mute: 'border-line2 text-mute',
  sky: 'border-sky text-sky',
}

function Event({
  icon,
  tone,
  at,
  title,
  children,
}: {
  icon: ReactNode
  tone: Tone
  at?: string
  title: string
  children?: ReactNode
}) {
  return (
    <li className="relative flex gap-3">
      <span
        aria-hidden
        className={cn('z-[1] grid size-7 flex-none place-items-center rounded-full border-[1.5px] bg-bg2', TONES[tone])}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-[14.5px] font-semibold">
          {title}
          {at && (
            <time dateTime={at} className="text-xs font-normal text-mute">
              {formatAgo(at)}
            </time>
          )}
        </p>
        {children && <div className="mt-0.5 text-[13.5px] text-soft">{children}</div>}
      </div>
    </li>
  )
}

function Checks({ state }: { state: string }) {
  if (state === 'SUCCESS') return <Event icon={<Check className="size-3.5" />} tone="mint" title="Checks passed" />
  if (state === 'FAILURE' || state === 'ERROR')
    return (
      <Event icon={<X className="size-3.5" />} tone="amber" title="Checks failed">
        Open the PR's Checks tab to see which one, and run it locally before you push again.
      </Event>
    )
  return <Event icon={<CircleDot className="size-3.5" />} tone="sky" title="Checks running" />
}

function ReviewEvent({ review }: { review: Review }) {
  const [title, tone]: [string, Tone] =
    review.state === 'APPROVED'
      ? [`@${review.author} approved`, 'mint']
      : review.state === 'CHANGES_REQUESTED'
        ? [`@${review.author} asked for changes`, 'amber']
        : [`@${review.author} reviewed`, 'sky']
  const said = [review.body, ...review.comments.map((c) => c.body)].some((t) => t && t.trim())
  return (
    <Event icon={<MessageSquare className="size-3.5" />} tone={tone} at={review.at} title={title}>
      {review.explanation && <PlainWords explanation={review.explanation} review={review} />}
      {said && (
        <div className="mt-2 grid gap-2">
          {review.body?.trim() && <Said>{review.body}</Said>}
          {/* Numbered as the explainer numbers them ("see comment 2"), blank ones included. */}
          {review.comments.map(
            (c, i) =>
              c.body?.trim() && (
                <Said key={c.url ?? i} where={`Comment ${i + 1}${c.path ? ` · ${c.path}${c.line ? `:${c.line}` : ''}` : ''}`}>
                  {c.body}
                </Said>
              ),
          )}
        </div>
      )}
      {review.url && (
        <a
          href={review.url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-xs text-sky hover:underline"
        >
          Reply on GitHub <ArrowUpRight aria-hidden className="size-3" />
        </a>
      )}
    </Event>
  )
}

/**
 * The review explainer's version (D24), above the maintainer's own words. It is LLM output, so it says so, and it is
 * shown as text: `names` in backticks become code-styled text nodes, nothing else is interpreted.
 */
function PlainWords({ explanation, review }: { explanation: Explanation; review: Review }) {
  return (
    <section aria-label="The review in plain words" className="mt-2 rounded-lg border border-mint/30 bg-mint/5 px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-mint">
        <Sparkles aria-hidden className="size-3.5" />
        In plain words
      </p>
      <p className="mt-1 text-[13px] text-ink">
        <WithNames text={explanation.summary} />
      </p>
      {explanation.actions.length > 0 && (
        <ol className="mt-2 grid list-decimal gap-1 pl-5 text-[13px] text-soft marker:text-mute">
          {explanation.actions.map((a, i) => {
            const c = a.comment ? review.comments[a.comment - 1] : undefined
            // The text often says "comment 2" already; then only the place is added.
            const named = a.comment !== null && new RegExp(`comments? ${a.comment}\\b`, 'i').test(a.text)
            const where = c?.path ? `${c.path}${c.line ? `:${c.line}` : ''}` : ''
            const label = named ? where : [`comment ${a.comment}`, where].filter(Boolean).join(' · ')
            return (
              <li key={i}>
                <WithNames text={a.text} />
                {c && label && <span className="ml-1 text-[11.5px] text-mute">({label})</span>}
              </li>
            )
          })}
        </ol>
      )}
      <p className="mt-2 text-[11px] text-mute">Written by AI from the review. If they differ, the review wins.</p>
    </section>
  )
}

function WithNames({ text }: { text: string }) {
  return text.split('`').map((part, i) =>
    i % 2 ? (
      <code key={i} className="rounded bg-bg2 px-1 font-mono text-[12px] text-ink">
        {part}
      </code>
    ) : (
      part
    ),
  )
}

/** A maintainer's words, shown as plain text (never as HTML or rendered markdown). */
function Said({ children, where }: { children: ReactNode; where?: string }) {
  return (
    <blockquote className="rounded-lg border border-line bg-bg2 px-3 py-2 text-[13px] whitespace-pre-wrap text-ink">
      {where && <p className="mb-1 font-mono text-[11.5px] text-mute">{where}</p>}
      {children}
    </blockquote>
  )
}
