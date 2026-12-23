import { Check } from 'lucide-react'
import { STACKS, type Stack } from '@/lib/catalog'
import { cn } from '@/lib/utils'

export function StackChips({ selected, onToggle }: { selected: ReadonlySet<Stack>; onToggle: (s: Stack) => void }) {
  return (
    <div role="group" aria-label="What do you know?" className="flex flex-wrap gap-2">
      {STACKS.map((s) => {
        const on = selected.has(s)
        return (
          <button
            key={s}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(s)}
            className={cn(
              'flex items-center rounded-full border px-[13px] py-[7px] text-sm transition duration-200 ease-out-soft active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint',
              on
                ? 'border-mint bg-mint/8 text-ink shadow-[inset_0_0_0_1px_#3ddc9733,0_0_18px_-6px_#3ddc9799]'
                : 'border-line bg-bg2 text-soft hover:-translate-y-px hover:border-line2 hover:text-ink',
            )}
          >
            {/* The tick grows in when the chip turns on. */}
            <span
              aria-hidden
              className={cn(
                'grid overflow-hidden text-mint transition-all duration-300 ease-out-soft',
                on ? 'mr-1.5 w-3.5 opacity-100' : 'w-0 opacity-0',
              )}
            >
              <Check className="size-3.5" strokeWidth={3} />
            </span>
            {s}
          </button>
        )
      })}
    </div>
  )
}
