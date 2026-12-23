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
              'rounded-full border px-[13px] py-[7px] text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint',
              on
                ? 'border-mint bg-mint/8 text-ink shadow-[inset_0_0_0_1px_#3ddc9733]'
                : 'border-line bg-bg2 text-soft hover:border-line2',
            )}
          >
            {s}
          </button>
        )
      })}
    </div>
  )
}
