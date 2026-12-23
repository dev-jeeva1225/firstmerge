import { render } from '@testing-library/react'
import { LazyMotion, domAnimation } from 'motion/react'
import { describe, expect, it } from 'vitest'
import { Constellation } from '@/components/Constellation'
import { layoutSky } from '@/lib/layout'
import { repo } from '@/test/fixtures'

const REPOS = ['a/one', 'b/two', 'c/three', 'd/four', 'e/five'].map((name) => repo(name))

function draw(selected?: string) {
  const placed = layoutSky(REPOS)
  const { container } = render(
    <LazyMotion features={domAnimation} strict>
      <Constellation
        placed={placed}
        visible={REPOS}
        selected={REPOS.find((r) => r.fullName === selected)}
        onSelect={() => {}}
      />
    </LazyMotion>,
  )
  return container.querySelectorAll('line')
}

describe('Constellation', () => {
  it('links the chosen repo to its three nearest neighbours', () => {
    expect(draw('a/one')).toHaveLength(3)
  })

  it('draws no links when nothing is chosen', () => {
    expect(draw()).toHaveLength(0)
  })
})
