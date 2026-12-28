import type { PointerEvent } from 'react'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Feeds the pointer position to a `.spotlight` card as CSS variables. */
export function trackPointer(e: PointerEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect()
  e.currentTarget.style.setProperty('--mx', `${e.clientX - box.left}px`)
  e.currentTarget.style.setProperty('--my', `${e.clientY - box.top}px`)
}

/** Tilts a card towards the pointer, a few degrees at most (`.tilt` in index.css; mouse only). */
export function tiltPointer(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse') return
  const box = e.currentTarget.getBoundingClientRect()
  const x = (e.clientX - box.left) / box.width - 0.5
  const y = (e.clientY - box.top) / box.height - 0.5
  e.currentTarget.style.setProperty('--ry', `${(x * 6).toFixed(2)}deg`)
  e.currentTarget.style.setProperty('--rx', `${(-y * 6).toFixed(2)}deg`)
}

export function untilt(e: PointerEvent<HTMLElement>) {
  e.currentTarget.style.setProperty('--rx', '0deg')
  e.currentTarget.style.setProperty('--ry', '0deg')
}

/** A button that leans a little towards the pointer (`.magnetic` in index.css; mouse only). */
export const magnetic = {
  onPointerMove(e: PointerEvent<HTMLElement>) {
    if (e.pointerType !== 'mouse') return
    const box = e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty('--tx', `${((e.clientX - box.left - box.width / 2) * 0.18).toFixed(1)}px`)
    e.currentTarget.style.setProperty('--ty', `${((e.clientY - box.top - box.height / 2) * 0.3).toFixed(1)}px`)
  },
  onPointerLeave(e: PointerEvent<HTMLElement>) {
    e.currentTarget.style.setProperty('--tx', '0px')
    e.currentTarget.style.setProperty('--ty', '0px')
  },
}
