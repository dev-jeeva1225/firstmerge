import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { cn } from '@/lib/utils'

const BUTTON =
  'grid size-8 place-items-center rounded-lg border border-line2 text-soft transition-colors hover:bg-card2 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent'

type Props = {
  /** Names the navigation landmark. */
  label: string
  /** What is counted, for screen readers: "issues", "repos". */
  noun: string
  /** Zero-based. */
  page: number
  pageSize: number
  total: number
  onPage: (page: number) => void
  className?: string
}

/** Previous and Next for a list cut into pages. Shows nothing when everything fits on one page. */
export function Pager({ label, noun, page, pageSize, total, onPage, className }: Props) {
  const prev = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const pages = Math.ceil(total / pageSize)
  if (pages <= 1) return null
  const first = page * pageSize + 1
  const last = Math.min(total, first + pageSize - 1)

  // Focus stays on the button pressed. At either end that button turns disabled, so focus moves to the other one.
  function go(to: number) {
    flushSync(() => onPage(to))
    if (to === 0) next.current?.focus()
    else if (to === pages - 1) prev.current?.focus()
  }

  return (
    <nav aria-label={label} className={cn('flex items-center gap-1', className)}>
      <span aria-hidden className="mr-1 text-xs text-mute tabular-nums">
        {first}–{last} of {total}
      </span>
      <button ref={prev} type="button" onClick={() => go(page - 1)} disabled={page === 0} className={BUTTON}>
        <ChevronLeft aria-hidden className="size-4" />
        <span className="sr-only">Previous</span>
      </button>
      <button ref={next} type="button" onClick={() => go(page + 1)} disabled={page === pages - 1} className={BUTTON}>
        <ChevronRight aria-hidden className="size-4" />
        <span className="sr-only">Next</span>
      </button>
      <p aria-live="polite" className="sr-only">
        Showing {noun} {first} to {last} of {total}
      </p>
    </nav>
  )
}
