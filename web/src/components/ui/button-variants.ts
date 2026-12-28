import { cva } from 'class-variance-authority'

// shadcn/ui-style button: variants in one place, restyled to the FirstMerge tokens.
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-xl font-bold transition duration-200 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary:
          'bg-gradient-to-br from-mint to-mint2 text-[#06101f] shadow-[0_8px_24px_-10px_#3ddc97aa] hover:-translate-y-px hover:shadow-[0_12px_30px_-10px_#3ddc97cc]',
        ghost: 'border border-line2 text-ink hover:bg-card2',
      },
      size: { md: 'px-[18px] py-3 text-[15px]', sm: 'px-3 py-2 text-[13px] rounded-[10px]' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
)
