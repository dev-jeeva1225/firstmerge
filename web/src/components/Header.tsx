import { Check } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { hasSessionHint } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { SignInLink } from './SignInLink'

const Account = lazy(() => import('./Account'))

const STEPS = [
  { name: 'Pick', ready: true },
  { name: 'Understand', ready: true },
  { name: 'Build', ready: true },
  { name: 'Merge', ready: true },
] as const

/** The four-step journey, always visible. */
export function Header({ updatedAgo, current = 0 }: { updatedAgo?: string; current?: number }) {
  return (
    <header className="vt-header sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur-md">
      <div className="mx-auto flex h-[68px] max-w-[1240px] items-center gap-3 px-4 sm:gap-6 sm:px-6">
        <a href="/" className="group flex items-center gap-2.5 text-lg font-extrabold tracking-tight whitespace-nowrap">
          <span
            aria-hidden
            className="grid size-[30px] place-items-center rounded-[9px] text-[#06101f] transition-transform duration-500 ease-out-soft group-hover:-rotate-12 group-hover:scale-110"
            style={{ background: 'conic-gradient(from 200deg, #3ddc97, #6cb6ff, #a371f7, #3ddc97)' }}
          >
            ↑
          </span>
          {/* Visually hidden on phones, never removed: it is the link's name. */}
          <span className="sr-only transition-colors group-hover:text-mint2 sm:not-sr-only">FirstMerge</span>
        </a>
        <nav aria-label="Your journey" className="flex min-w-0 flex-1 justify-center">
          <ol className="flex items-center">
            {STEPS.map((step, i) => (
              <li key={step.name} className="flex items-center">
                {i > 0 && (
                  <span
                    aria-hidden
                    className={cn(
                      'h-0.5 w-3 rounded sm:w-8',
                      i <= current ? 'bg-mint/60' : i === current + 1 ? 'bg-gradient-to-r from-mint/60 to-line' : 'bg-line',
                    )}
                  />
                )}
                <span
                  aria-current={i === current ? 'step' : undefined}
                  title={step.ready ? undefined : 'Coming in the next release'}
                  className={cn(
                    'flex items-center gap-2.5 rounded-full p-1 text-sm font-semibold md:py-[7px] md:pr-3.5 md:pl-2',
                    i === current ? 'bg-card text-ink' : i < current ? 'text-soft' : 'text-mute',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-[26px] place-items-center rounded-full border-[1.5px] text-xs',
                      i === current
                        ? 'breathe border-mint bg-mint text-[#06101f]'
                        : i < current
                          ? 'border-mint text-mint'
                          : 'border-line2',
                    )}
                  >
                    {i < current ? <Check aria-hidden className="size-3.5" /> : i + 1}
                  </span>
                  <span className="hidden md:inline">{step.name}</span>
                  {!step.ready && <span className="sr-only">(coming soon)</span>}
                </span>
              </li>
            ))}
          </ol>
        </nav>
        {updatedAgo && (
          <p className="hidden items-center gap-1.5 text-xs text-mute lg:flex">
            <Check aria-hidden className="size-3.5 text-mint" />
            Data updated {updatedAgo}
          </p>
        )}
        {hasSessionHint() ? (
          <Suspense fallback={null}>
            <Account />
          </Suspense>
        ) : (
          <SignInLink failed={new URLSearchParams(window.location.search).get('login') === 'failed'} />
        )}
      </div>
    </header>
  )
}
