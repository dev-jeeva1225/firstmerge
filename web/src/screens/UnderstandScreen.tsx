import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ArrowUpRight, FileCode2, Flag, Search, ShieldCheck } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { CodeView } from '@/components/CodeView'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { blobUrl, briefIssueUrl, type CitedLines, fetchTour, type Tour as TourData } from '@/lib/brief'
import { formatAgo } from '@/lib/health'
import { buildPath, onLinkClick, pickPath } from '@/lib/route'
import { REPO_URL } from '@/lib/site'
import { cn, magnetic } from '@/lib/utils'

type Props = { repo: string; issue: number }

/** One page shape for both kinds: a full AI tour, or a keyword page while none exists (D21). */
type Stop = CitedLines & { change: boolean; heading: string; body: ReactNode }
type View = {
  kind: 'full' | 'keyword'
  repo: string
  issue: number
  title: string
  commitSha: string
  createdAt: string
  intro: ReactNode
  stops: Stop[]
  flow: string[]
  steps: string[]
  promptVersion?: string
}

// Generic, true for any issue: the keyword page has no model to write a plan.
const KEYWORD_STEPS = [
  'Read the issue and every comment, so you know exactly what is being asked.',
  'Open the likely files and confirm where the behaviour really lives. The match can be wrong.',
  'Look for an existing test of that code: it shows how to check your change.',
  'Comment on the issue to claim it, and wait for a maintainer to agree before you write code.',
]

function toView(tour: TourData): View {
  if (tour.kind === 'full') {
    const b = tour.brief
    return {
      kind: 'full',
      repo: b.repo,
      issue: b.issue,
      title: b.title,
      commitSha: b.commitSha,
      createdAt: b.createdAt,
      intro: b.summary,
      stops: b.files.map((f) => ({
        ...f,
        change: f.role === 'change',
        heading: f.role === 'change' ? 'The fix likely goes here' : 'Read this to see how it works',
        body: f.why,
      })),
      flow: b.flow,
      steps: b.steps,
      promptVersion: b.promptVersion,
    }
  }
  const p = tour.page
  return {
    kind: 'keyword',
    repo: p.repo,
    issue: p.issue,
    title: p.title,
    commitSha: p.commitSha,
    createdAt: p.createdAt,
    intro: (
      <span className="flex items-start gap-2 rounded-xl border border-amber/35 bg-amber/5 px-3.5 py-2.5 text-[14.5px]">
        <Search aria-hidden className="mt-1 size-4 flex-none text-amber" />
        <span>
          No AI tour for this issue yet. These are the files that share the most words with the issue, from a keyword
          match. On past fixes, one of the top three was right about 6 times in 10, so confirm before you plan. The full
          guided tour replaces this page when it is built.
        </span>
      </span>
    ),
    stops: p.files.map((f, i) => ({
      ...f,
      change: false,
      heading: i === 0 ? 'The closest keyword match' : `Keyword match ${i + 1}`,
      body: (
        <>
          {f.terms.length > 0 ? (
            <>
              It shares these words with the issue:{' '}
              {f.terms.map((t, j) => (
                <span key={t}>
                  {j > 0 && ' '}
                  <code className="rounded bg-card2 px-1 py-px font-mono text-[12.5px] text-ink">{t}</code>
                </span>
              ))}
              . The lines shown are where they first appear together.
            </>
          ) : (
            'Its name and content are close to the issue text.'
          )}
        </>
      ),
    })),
    flow: [],
    steps: KEYWORD_STEPS,
  }
}

/** Step 2: a guided tour of the files one issue touches, built ahead of time by the batch job. */
export function UnderstandScreen({ repo, issue }: Props) {
  const brief = useQuery({
    queryKey: ['tour', repo, issue],
    queryFn: ({ signal }) => fetchTour(repo, issue, signal),
  })

  useEffect(() => {
    const previous = document.title
    document.title = `#${issue} ${repo} · Understand · FirstMerge`
    return () => {
      document.title = previous
    }
  }, [repo, issue])

  return (
    <>
      <a
        href={pickPath()}
        onClick={onLinkClick}
        className="rise group inline-flex items-center gap-1.5 text-sm text-soft hover:text-ink"
      >
        <ArrowLeft aria-hidden className="size-4 transition-transform group-hover:-translate-x-0.5" />
        All issues
      </a>
      {brief.isPending && <Loading />}
      {brief.isError && (
        <div role="alert" className="card mx-auto mt-16 max-w-md p-6 text-center">
          <h1 className="text-lg font-bold">Could not load this tour</h1>
          <p className="mt-2 text-sm text-soft">Check your connection and try again.</p>
          <Button className="mt-4" size="sm" onClick={() => brief.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {brief.data === null && <NoTour repo={repo} issue={issue} />}
      {brief.data && <Tour key={`${repo}#${issue}`} view={toView(brief.data)} />}
    </>
  )
}

function Tour({ view }: { view: View }) {
  const [stop, setStop] = useState(0)
  const file = view.stops[stop]
  const last = stop === view.stops.length - 1

  // ← and → move between stops, unless the visitor is typing or using a modifier key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('input, textarea, select, [contenteditable], [data-code-scroller]')
      )
        return
      if (e.key === 'ArrowRight') setStop((s) => Math.min(s + 1, view.stops.length - 1))
      if (e.key === 'ArrowLeft') setStop((s) => Math.max(s - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view.stops.length])

  return (
    <>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 max-w-[760px]">
          <p className="rise text-xs font-bold tracking-[0.14em] text-mint uppercase">Step 2 · Understand</p>
          <h1 className="rise mt-2 text-[clamp(24px,3.2vw,36px)] leading-tight font-extrabold tracking-tight break-words [--d:60ms]">
            {view.title}
          </h1>
          <div className="rise mt-3 text-[15.5px] text-soft [--d:120ms]">{view.intro}</div>
        </div>
        <p className="rise font-mono text-[12.5px] text-mute [--d:160ms]">
          {view.repo} · #{view.issue}
        </p>
      </div>

      <p className="rise mt-4 text-sm text-mute [--d:200ms]">
        {view.stops.length === 1 ? 'One stop' : `${view.stops.length} stops`}.{' '}
        {/* Phones have no arrow keys. */}
        <span className="hidden sm:inline">
          Use <kbd className="rounded border border-line2 px-1.5 font-mono text-xs">←</kbd>{' '}
          <kbd className="rounded border border-line2 px-1.5 font-mono text-xs">→</kbd> to move.{' '}
        </span>
        Every line here is real code at commit <span className="font-mono">{view.commitSha.slice(0, 7)}</span>.
      </p>

      <div className="rise mt-5 grid gap-4 [--d:240ms] lg:grid-cols-[240px_minmax(0,1fr)_320px]">
        <nav aria-label="Tour stops" className="card min-w-0 p-2.5">
          {/* min-w-0 down the chain, so long paths truncate instead of pushing the tag out. */}
          <ol className="grid grid-cols-1 gap-1">
            {view.stops.map((f, i) => (
              <li key={`${i}:${f.path}`} className="min-w-0">
                <button
                  type="button"
                  aria-current={i === stop ? 'step' : undefined}
                  onClick={() => setStop(i)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left font-mono text-[12px] transition-colors focus-visible:outline-2 focus-visible:outline-mint',
                    i === stop ? 'bg-mint/10 text-ink shadow-[inset_2px_0_0_var(--color-mint)]' : 'text-soft hover:bg-card2',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-5 flex-none place-items-center rounded-full text-[10.5px] font-bold',
                      i === stop ? 'bg-mint text-[#06101f]' : 'bg-line text-soft',
                    )}
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate" title={f.path}>
                      {basename(f.path)}
                    </span>
                    <span className="block truncate text-[11px] text-mute">{dirname(f.path)}</span>
                  </span>
                  {f.change && (
                    <span className="flex-none rounded-full border border-amber/40 px-1.5 text-[10px] text-amber">
                      change
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <section aria-label="Code" className="card flex max-h-[560px] min-h-[320px] min-w-0 flex-col overflow-hidden">
          <div className="flex items-center gap-3 border-b border-line px-4 py-2.5 font-mono text-[12.5px] text-soft">
            <span aria-hidden className="flex gap-1.5">
              <i className="size-2.5 rounded-full bg-[#2a3766]" />
              <i className="size-2.5 rounded-full bg-[#2a3766]" />
              <i className="size-2.5 rounded-full bg-[#2a3766]" />
            </span>
            <FileCode2 aria-hidden className="size-3.5 flex-none text-mute" />
            <span className="min-w-0 truncate" title={file.path}>
              {file.path}
            </span>
            <span className="ml-auto flex-none text-mute">
              L{file.startLine}–{file.endLine}
            </span>
          </div>
          <CodeView key={stop} file={file} cacheKey={`${view.repo}@${view.commitSha}`} />
        </section>

        <section aria-label="Guide" className="card flex flex-col p-5">
          <div aria-hidden className="mb-3.5 flex gap-1.5">
            {view.stops.map((f, i) => (
              <i
                key={`${i}:${f.path}`}
                className={cn('h-1 flex-1 rounded transition-colors duration-300', i <= stop ? 'bg-mint' : 'bg-line')}
              />
            ))}
          </div>
          {/* A live region must exist before its text changes to be read out, so it sits
              outside the block that re-mounts (for the entrance animation) on every stop. */}
          <p aria-live="polite" className="sr-only">
            Stop {stop + 1} of {view.stops.length}: {file.path}
          </p>
          <div key={stop} className="stop-in">
            <p aria-hidden className="text-xs font-bold tracking-[0.12em] text-mint uppercase">
              Stop {stop + 1} of {view.stops.length}
            </p>
            <h2 className="mt-1.5 text-lg leading-snug font-bold tracking-tight">
              {file.heading}
            </h2>
            <p className="mt-2 text-[14.5px] text-soft">{file.body}</p>
            <a
              href={blobUrl(view, file)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex max-w-full items-center gap-1 font-mono text-[11.5px] text-sky hover:underline"
            >
              <span className="truncate">
                ↳ {basename(file.path)} L{file.startLine}–{file.endLine}
              </span>
              <ArrowUpRight aria-hidden className="size-3 flex-none" />
              <span className="sr-only">(opens GitHub at this commit)</span>
            </a>
          </div>
          {/* Back keeps its place even when hidden, so Next never moves under the pointer. */}
          <div className="mt-auto flex items-center justify-between gap-2 pt-5">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setStop((s) => s - 1)}
              className={cn(stop === 0 && 'invisible')}
              aria-hidden={stop === 0}
              tabIndex={stop === 0 ? -1 : undefined}
            >
              <ArrowLeft aria-hidden className="size-4" /> Back
            </Button>
            {!last && (
              // The one primary action on this screen is claiming the issue, so this stays quiet.
              <Button variant="ghost" size="sm" className="group" onClick={() => setStop((s) => s + 1)}>
                Next stop{' '}
                <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Button>
            )}
          </div>
        </section>
      </div>

      <div className={cn('mt-5 grid gap-4', view.flow.length > 0 && 'lg:grid-cols-2')}>
        {view.flow.length > 0 && (
        <section aria-labelledby="flow-title" className="card rise self-start p-5 [--d:320ms]">
          <h2 id="flow-title" className="text-base font-bold">
            How the code flows
          </h2>
          <ol className="relative mt-4 grid gap-3.5">
            {view.flow.length > 1 && <span aria-hidden className="flow-line" />}
            {view.flow.map((step, i) => (
              <li key={i} className="relative flex items-start gap-3 text-[14px] text-soft">
                <span className="z-[1] grid size-7 flex-none place-items-center rounded-full border border-line2 bg-bg2 font-mono text-xs text-mint">
                  {i + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
        </section>
        )}

        <section aria-labelledby="plan-title" className="card rise flex flex-col p-5 [--d:380ms]">
          <h2 id="plan-title" className="text-base font-bold">
            {view.kind === 'full' ? 'Your plan' : 'Before you start'}
          </h2>
          <ol className="mt-4 grid list-decimal gap-2.5 pl-5 text-[14px] text-soft marker:font-mono marker:text-mute">
            {view.steps.map((step, i) => (
              <li key={i} className="pl-1">
                {step}
              </li>
            ))}
          </ol>
          <div className="mt-auto pt-5">
            <a
              href={buildPath(view.repo, view.issue)}
              onClick={onLinkClick}
              {...magnetic}
              className={cn(buttonVariants(), 'shine magnetic group')}
            >
              Next: claim it and build{' '}
              <ArrowRight
                aria-hidden
                className="size-4 transition-transform duration-300 ease-out-soft group-hover:translate-x-0.5"
              />
            </a>
            <p className="mt-2.5 text-xs text-mute">
              Claim it first: comment that you would like to work on it and wait for a maintainer to agree.{' '}
              <a
                href={briefIssueUrl(view)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-soft underline-offset-2 hover:underline"
              >
                Open the issue on GitHub
              </a>
            </p>
          </div>
        </section>
      </div>

      <Honesty view={view} />
    </>
  )
}

/** Where the tour came from, in plain words, and a way to report a wrong pointer. */
function Honesty({ view }: { view: View }) {
  const report = new URL(`${REPO_URL}/issues/new`)
  report.searchParams.set('title', `Wrong pointer in the ${view.kind} page for ${view.repo}#${view.issue}`)
  report.searchParams.set(
    'body',
    `Page: ${view.repo}#${view.issue} at ${view.commitSha} (${view.promptVersion ? `prompt ${view.promptVersion}` : 'keyword match'}).\n\nWhat is wrong:\n`,
  )
  return (
    <footer className="rise mt-5 flex flex-wrap items-start gap-x-6 gap-y-2 text-xs text-mute [--d:440ms]">
      <p className="flex max-w-[760px] items-start gap-2">
        <ShieldCheck aria-hidden className="mt-px size-4 flex-none text-mint" />
        <span>
          {view.kind === 'full'
            ? `An AI model wrote this tour from the code ${formatAgo(view.createdAt)}. Before it was published, every file and line it points to was checked against the repo, and it was checked for ready-to-paste code. It explains; it never writes the fix.`
            : `No AI was used for this page. It is a keyword match against the code at commit ${view.commitSha.slice(0, 7)}, built ${formatAgo(view.createdAt)}. The lines shown are real.`}
        </span>
      </p>
      <a
        href={report.toString()}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-soft hover:text-ink"
      >
        <Flag aria-hidden className="size-3.5" /> Report a wrong pointer
      </a>
    </footer>
  )
}

function NoTour({ repo, issue }: Props) {
  return (
    <div className="card rise mx-auto mt-12 max-w-lg p-6 text-center">
      <p className="font-mono text-[12.5px] text-soft">
        {repo} · #{issue}
      </p>
      <h1 className="mt-2 text-lg font-bold">No tour for this issue yet</h1>
      <p className="mt-2 text-sm text-soft">
        Tours are built every few hours, best repos first. You can still claim it, plan it and track your PR.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        <a href={buildPath(repo, issue)} onClick={onLinkClick} className={buttonVariants({ size: 'sm' })}>
          Start on this issue <ArrowRight aria-hidden className="size-4" />
        </a>
        <a
          href={`https://github.com/${repo}/issues/${issue}`}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}
        >
          Read it on GitHub <ArrowUpRight aria-hidden className="size-4" />
        </a>
      </div>
    </div>
  )
}

function Loading() {
  return (
    <div role="status" aria-busy="true" className="mt-4 animate-pulse">
      <span className="sr-only">Loading the tour…</span>
      <div className="h-3 w-36 rounded bg-card2" />
      <div className="mt-4 h-9 w-2/3 max-w-[640px] rounded bg-card2" />
      <div className="mt-3 h-4 w-1/2 max-w-[520px] rounded bg-card2" />
      <div className="mt-8 grid gap-4 lg:grid-cols-[240px_1fr_320px]">
        <div className="card h-[420px]" />
        <div className="card h-[420px]" />
        <div className="card h-[420px]" />
      </div>
    </div>
  )
}

const basename = (path: string) => path.split('/').pop() ?? path
const dirname = (path: string) => path.split('/').slice(0, -1).join('/') || '.'
