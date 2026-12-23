import { describe, expect, it } from 'vitest'
import { layoutSky, placeLabels, SKY_HEIGHT, SKY_WIDTH } from '@/lib/layout'
import { CATALOG_REPOS, repo } from '@/test/fixtures'

describe('layoutSky', () => {
  const many = Array.from({ length: 90 }, (_, i) =>
    repo(`org/r${i}`, { stack: [['Java'], ['Python'], ['React']][i % 3], score: (i * 7) % 100 }),
  )

  it('is deterministic and stays inside the sky', () => {
    const a = layoutSky(many)
    const b = layoutSky([...many].reverse())
    expect(a.map((p) => [p.x, p.y])).toEqual(b.map((p) => [p.x, p.y]))
    for (const p of a) {
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThanOrEqual(SKY_WIDTH)
      expect(p.y).toBeGreaterThanOrEqual(0)
      expect(p.y).toBeLessThanOrEqual(SKY_HEIGHT)
    }
  })

  it('groups ecosystems: Java on the left, web on the right', () => {
    const placed = layoutSky(many)
    const meanX = (f: string) => {
      const xs = placed.filter((p) => p.family === f).map((p) => p.x)
      return xs.reduce((s, x) => s + x, 0) / xs.length
    }
    expect(meanX('jvm')).toBeLessThan(meanX('python'))
    expect(meanX('python')).toBeLessThan(meanX('web'))
  })

  it('keeps long labels on the canvas', () => {
    const edge = repo('org/a-really-long-repository-name', { stack: ['Java'] })
    const placed = layoutSky([edge]).map((p) => ({ ...p, x: 30 }))
    const [label] = placeLabels(placed, [edge.fullName])
    expect(label.x - (label.text.length * 6.7) / 2).toBeGreaterThanOrEqual(0)
  })

  it('places every repo once', () => {
    expect(layoutSky(CATALOG_REPOS)).toHaveLength(CATALOG_REPOS.length)
  })
})
