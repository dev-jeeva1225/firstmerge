import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ArrowUpRight, FileCode2, Flag, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { CodeView } from '@/components/CodeView'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { type Brief, blobUrl, briefIssueUrl, fetchBrief } from '@/lib/brief'
import { formatAgo } from '@/lib/health'
import { onLinkClick, pickPath } from '@/lib/route'
import { cn } from '@/lib/utils'

type Props = { repo: string; issue: number }

/** Step 2: a guided tour of the files one issue touches, built ahead of time by the batch job. */
export function UnderstandScreen({ repo, issue }: Props) {
  const brief = useQuery({
    queryKey: ['brief', repo, issue],
    queryFn: ({ signal }) => fetchBrief(repo, issue, signal),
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
      {brief.data && <Tour key={`${repo}#${issue}`} brief={brief.data} />}
    </>
  )
}

function Tour({ brief }: { brief: Brief }) {
  const [stop, setStop] = useState(0)
  const file = brief.files[stop]
  const last = stop === brief.files.length - 1

  // ← and → move between stops, unless the visitor is typing or using a modifier key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('input, textarea, select, [contenteditable], [data-code-scroller]')
      )
        return
      if (e.key === 'ArrowRight') setStop((s) => Math.min(s + 1, brief.files.length - 1))
      if (e.key === 'ArrowLeft') setStop((s) => Math.max(s - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [brief.files.length])

  return (
    <>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0 max-w-[760px]">
          <p className="rise text-xs font-bold tracking-[0.14em] text-mint uppercase">Step 2 · Understand</p>
          <h1 className="rise mt-2 text-[clamp(24px,3.2vw,36px)] leading-tight font-extrabold tracking-tight break-words [--d:60ms]">
            {brief.title}
          </h1>
          <p className="rise mt-3 text-[15.5px] text-soft [--d:120ms]">{brief.summary}</p>
        </div>
        <p className="rise font-mono text-[12.5px] text-mute [--d:160ms]">
          {brief.repo} · #{brief.issue}
        </p>
      </div>

      <p className="rise mt-4 text-sm text-mute [--d:200ms]">
        {brief.files.length === 1 ? 'One stop' : `${brief.files.length} stops`}. Use{' '}
        <kbd className="rounded border border-line2 px-1.5 font-mono text-xs">←</kbd>{' '}
        <kbd className="rounded border border-line2 px-1.5 font-mono text-xs">→</kbd> to move. Every line here is real
        code at commit <span className="font-mono">{brief.commitSha.slice(0, 7)}</span>.
      </p>

      <div className="rise mt-5 grid gap-4 [--d:240ms] lg:grid-cols-[240px_minmax(0,1fr)_320px]">
        <nav aria-label="Tour stops" className="card min-w-0 p-2.5">
          {/* min-w-0 down the chain, so long paths truncate instead of pushing the tag out. */}
          <ol className="grid grid-cols-1 gap-1">
            {brief.files.map((f, i) => (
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
                  {f.role === 'change' && (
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
          <CodeView key={stop} file={file} cacheKey={`${brief.repo}@${brief.commitSha}`} />
        </section>

        <section aria-label="Guide" className="card flex flex-col p-5">
          <div aria-hidden className="mb-3.5 flex gap-1.5">
            {brief.files.map((f, i) => (
              <i
                key={`${i}:${f.path}`}
                className={cn('h-1 flex-1 rounded transition-colors duration-300', i <= stop ? 'bg-mint' : 'bg-line')}
              />
            ))}
          </div>
          {/* A live region must exist before its text changes to be read out, so it sits
              outside the block that re-mounts (for the entrance animation) on every stop. */}
          <p aria-live="polite" className="sr-only">
            Stop {stop + 1} of {brief.files.length}: {file.path}
          </p>
          <div key={stop} className="stop-in">
            <p aria-hidden className="text-xs font-bold tracking-[0.12em] text-mint uppercase">
              Stop {stop + 1} of {brief.files.length}
            </p>
            <h2 className="mt-1.5 text-lg leading-snug font-bold tracking-tight">
              {file.role === 'change' ? 'The fix likely goes here' : 'Read this to see how it works'}
            </h2>
            <p className="mt-2 text-[14.5px] text-soft">{file.why}</p>
            <a
              href={blobUrl(brief, file)}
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
          <div className="mt-auto flex items-center gap-2 pt-5">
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

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="flow-title" className="card rise p-5 [--d:320ms]">
          <h2 id="flow-title" className="text-base font-bold">
            How the code flows
          </h2>
          <ol className="relative mt-4 grid gap-3.5">
            {brief.flow.length > 1 && <span aria-hidden className="flow-line" />}
            {brief.flow.map((step, i) => (
              <li key={i} className="relative flex items-start gap-3 text-[14px] text-soft">
                <span className="z-[1] grid size-7 flex-none place-items-center rounded-full border border-line2 bg-bg2 font-mono text-xs text-mint">
                  {i + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="plan-title" className="card rise flex flex-col p-5 [--d:380ms]">
          <h2 id="plan-title" className="text-base font-bold">
            Your plan
          </h2>
          <ol className="mt-4 grid list-decimal gap-2.5 pl-5 text-[14px] text-soft marker:font-mono marker:text-mute">
            {brief.steps.map((step, i) => (
              <li key={i} className="pl-1">
                {step}
              </li>
            ))}
          </ol>
          <div className="mt-auto pt-5">
            <a
              href={briefIssueUrl(brief)}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(buttonVariants(), 'shine group')}
            >
              Claim the issue on GitHub{' '}
              <ArrowUpRight
                aria-hidden
                className="size-4 transition-transform duration-300 ease-out-soft group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              />
            </a>
            <p className="mt-2.5 text-xs text-mute">
              Comment that you would like to work on it and wait for a maintainer to agree before you write code.
            </p>
          </div>
        </section>
      </div>

      <Honesty brief={brief} />
    </>
  )
}

/** Where the tour came from, in plain words, and a way to report a wrong pointer. */
function Honesty({ brief }: { brief: Brief }) {
  const report = new URL('https://github.com/dev-jeeva1225/firstmerge/issues/new')
  report.searchParams.set('title', `Wrong pointer in the tour for ${brief.repo}#${brief.issue}`)
  report.searchParams.set(
    'body',
    `Tour: ${brief.repo}#${brief.issue} at ${brief.commitSha} (prompt ${brief.promptVersion}).\n\nWhat is wrong:\n`,
  )
  return (
    <footer className="rise mt-5 flex flex-wrap items-start gap-x-6 gap-y-2 text-xs text-mute [--d:440ms]">
      <p className="flex max-w-[760px] items-start gap-2">
        <ShieldCheck aria-hidden className="mt-px size-4 flex-none text-mint" />
        <span>
          An AI model wrote this tour from the code {formatAgo(brief.createdAt)}. Before it was published, every file
          and line it points to was checked against the repo, and it was checked for ready-to-paste code. It explains;
          it never writes the fix.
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
        Tours are built every few hours, best repos first. You can still read the issue on GitHub.
      </p>
      <a
        href={`https://github.com/${repo}/issues/${issue}`}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(buttonVariants({ size: 'sm' }), 'mt-4')}
      >
        Open the issue on GitHub <ArrowUpRight aria-hidden className="size-4" />
      </a>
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
