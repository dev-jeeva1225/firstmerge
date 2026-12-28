import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Globe } from '@/components/Globe'
import { GLOBE_MAX } from '@/lib/globe'
import { repo } from '@/test/fixtures'

const many = Array.from({ length: 80 }, (_, i) => repo(`org/r${i}`))

describe('Globe', () => {
  it('shows at most GLOBE_MAX repos and says how many it left out', () => {
    render(<Globe visible={many} onSelect={() => {}} />)
    expect(screen.getByRole('application')).toHaveAccessibleName(new RegExp(`${GLOBE_MAX} of 80`))
    expect(screen.getByText(new RegExp(`best ${GLOBE_MAX} of 80`))).toBeInTheDocument()
  })

  it('moves through the shown repos, best first, with the arrow keys', () => {
    const onSelect = vi.fn()
    render(<Globe visible={many} selected={many[GLOBE_MAX - 1]} onSelect={onSelect} />)
    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowRight' })
    expect(onSelect).toHaveBeenCalledWith(many[0]) // wraps within the shown ones, never to #61
    fireEvent.keyDown(screen.getByRole('application'), { key: 'ArrowLeft' })
    expect(onSelect).toHaveBeenLastCalledWith(many[GLOBE_MAX - 2])
  })

  it('names the selected repo on the globe', () => {
    render(<Globe visible={many.slice(0, 5)} selected={many[2]} onSelect={() => {}} />)
    expect(screen.getByText('r2')).toBeInTheDocument()
  })
})

describe('Globe with a selection outside the best 60', () => {
  it('still draws and names it', () => {
    render(<Globe visible={many} selected={many[75]} onSelect={() => {}} />)
    expect(screen.getByText('r75')).toBeInTheDocument()
  })
})
