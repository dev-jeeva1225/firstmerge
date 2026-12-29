import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowUpRight, Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TrackForm } from '@/components/TrackForm'
import { Button } from '@/components/ui/button'
import { briefIssueUrl, fetchTour } from '@/lib/brief'
import type { Catalog } from '@/lib/catalog'
import { onLinkClick, pickPath, understandPath } from '@/lib/route'
import { cn } from '@/lib/utils'

type Props = { repo: string; issue: number }

/** The plan line is left for the user to write: FirstMerge never writes their approach for them. */
const claimText = (issue: number) =>
  `Hi! I would like to work on #${issue}. My plan: [one sentence in your own words]. Is it OK if I take it?`

const STEPS = (issue: number, hasTour: boolean) => [
  'Post the claim comment and wait until a maintainer says yes.',
  'Fork the repo and create a branch for this issue.',
  'Read CONTRIBUTING.md, then run the existing tests before you change anything.',
  hasTour
    ? 'Make the change in the files from the Understand step, and add or update a test.'
    : 'Find the code the issue talks about (search the repo for its error message or names), make the change, and add or update a test.',
  'Run the tests again and push your branch.',
  `Open a pull request that says "Fixes #${issue}" and explains what you changed and how you tested it.`,
]

/** Step 3: claim the issue, do the work yourself, then hand the PR link over for tracking. */
export function BuildScreen({ repo, issue }: Props) {
  // The tour (if any) gives the issue title; the screen works without it.
  const tour = useQuery({
    queryKey: ['tour', repo, issue],
    queryFn: ({ signal }) => fetchTour(repo, issue, signal),
  })
  // Without a tour, the title comes from the catalogue if Pick already loaded it (never fetched here).
  const cached = useQueryClient().getQueryData<Catalog>(['catalog'])
  const fromCatalog = cached?.repos.find((r) => r.fullName === repo)?.issues.find((i) => i.number === issue)?.title
  const title = tour.data ? (tour.data.kind === 'full' ? tour.data.brief.title : tour.data.page.title) : (fromCatalog ?? null)
  const noTour = tour.isSuccess && tour.data === null
  const issueUrl = briefIssueUrl({ repo, issue })

  useEffect(() => {
    const previous = document.title
    document.title = `Build #${issue} ${repo} · FirstMerge`
    return () => {
      document.title = previous
    }
  }, [repo, issue])

  return (
    <>
      <a
        href={noTour ? pickPath() : understandPath(repo, issue)}
        onClick={onLinkClick}
        className="rise group inline-flex items-center gap-1.5 text-sm text-soft hover:text-ink"
      >
        <ArrowLeft aria-hidden className="size-4 transition-transform group-hover:-translate-x-0.5" />
        {noTour ? 'All issues' : 'Back to the code tour'}
      </a>
      <div className="mt-4 max-w-[760px]">
        <p className="rise text-xs font-bold tracking-[0.14em] text-mint uppercase">Step 3 · Build</p>
        <h1 className="rise mt-2 text-[clamp(24px,3.2vw,36px)] leading-tight font-extrabold tracking-tight [--d:60ms]">
          You write the fix. We keep you on track.
        </h1>
        <p className="rise mt-3 text-[15.5px] text-soft [--d:120ms]">
          {title ? <span className="text-ink">{title}</span> : null}
          {title ? ' · ' : null}
          <span className="font-mono text-[13.5px]">
            {repo} #{issue}
          </span>
          . FirstMerge never writes your patch: maintainers turn away AI-written drive-by PRs, and the learning should
          be yours.
        </p>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Claim issue={issue} issueUrl={issueUrl} />
        <Checklist repo={repo} issue={issue} hasTour={!noTour} />
      </div>

      <section aria-labelledby="track-title" className="card rise mt-4 p-5 [--d:300ms]">
        <h2 id="track-title" className="text-base font-bold">
          Opened your PR? We follow it to the merge.
        </h2>
        <p className="mt-1.5 mb-4 text-sm text-soft">
          Checks, reviews and the merge, in one timeline, refreshed every few hours.
        </p>
        <TrackForm />
      </section>
    </>
  )
}

function Claim({ issue, issueUrl }: { issue: number; issueUrl: string }) {
  const [copied, setCopied] = useState(false)
  const text = claimText(issue)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false) // clipboard blocked: the text is on screen to select by hand
    }
  }
  return (
    <section aria-labelledby="claim-title" className="card rise flex flex-col p-5 [--d:180ms]">
      <h2 id="claim-title" className="text-base font-bold">
        1. Claim it first
      </h2>
      <p className="mt-1.5 text-sm text-soft">
        Maintainers like to know who is working on what. Replace the part in brackets with your own plan.
      </p>
      <blockquote className="mt-3 rounded-xl border border-line bg-bg2 px-4 py-3 font-mono text-[13px] leading-relaxed text-ink">
        {text}
      </blockquote>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={copy}>
          {copied ? <Check aria-hidden className="size-4 text-mint" /> : <Copy aria-hidden className="size-4" />}
          {copied ? 'Copied' : 'Copy comment'}
        </Button>
        <a
          href={issueUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sm text-soft underline-offset-2 hover:text-ink hover:underline"
        >
          Open the issue <ArrowUpRight aria-hidden className="size-3.5" />
          <span className="sr-only">(opens GitHub)</span>
        </a>
        <span aria-live="polite" className="sr-only">
          {copied ? 'Comment copied' : ''}
        </span>
      </div>
    </section>
  )
}

/** Ticks are kept in this browser only, per issue. */
function Checklist({ repo, issue, hasTour }: Props & { hasTour: boolean }) {
  const key = `fm_build:${repo}#${issue}`
  const steps = STEPS(issue, hasTour)
  const [done, setDone] = useState<boolean[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      return steps.map((_, i) => Array.isArray(saved) && saved[i] === true)
    } catch {
      return steps.map(() => false)
    }
  })
  const toggle = (i: number) =>
    setDone((d) => {
      const next = d.map((v, j) => (j === i ? !v : v))
      localStorage.setItem(key, JSON.stringify(next))
      return next
    })
  const count = done.filter(Boolean).length
  return (
    <section aria-labelledby="steps-title" className="card rise p-5 [--d:240ms]">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="steps-title" className="text-base font-bold">
          2. Do the work
        </h2>
        <p className="font-mono text-xs text-mute">
          {count}/{steps.length} done
        </p>
      </div>
      <ul className="mt-3 grid gap-1.5">
        {steps.map((step, i) => (
          <li key={i}>
            <label
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 text-[14px] transition-colors hover:bg-card2',
                done[i] ? 'text-mute line-through' : 'text-soft',
              )}
            >
              <span className="relative mt-0.5 grid size-4 flex-none place-items-center">
                <input
                  type="checkbox"
                  checked={done[i]}
                  onChange={() => toggle(i)}
                  className="peer size-4 cursor-pointer appearance-none rounded-[5px] border border-line2 bg-bg2 transition-colors checked:border-mint checked:bg-mint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint"
                />
                <Check
                  aria-hidden
                  strokeWidth={3}
                  className="pointer-events-none absolute size-3 text-[#06101f] opacity-0 peer-checked:opacity-100"
                />
              </span>
              {step}
            </label>
          </li>
        ))}
      </ul>
    </section>
  )
}
