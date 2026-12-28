import { describe, expect, it } from 'vitest'
import { family, type PlacedRepo, placeLabels, SKY_WIDTH } from '@/lib/layout'
import { repo } from '@/test/fixtures'

const at = (name: string, x: number, y: number): PlacedRepo => {
  const r = repo(name)
  return { repo: r, x, y, r: 8, family: family(r) }
}

describe('family', () => {
  it('groups repos by ecosystem', () => {
    expect(family(repo('a/b', { stack: ['Spring Boot'] }))).toBe('jvm')
    expect(family(repo('a/b', { stack: ['FastAPI'] }))).toBe('python')
    expect(family(repo('a/b', { stack: ['React'] }))).toBe('web')
  })
})

describe('placeLabels', () => {
  it('keeps long labels on the canvas', () => {
    const edge = at('org/a-really-long-repository-name', 30, 200)
    const [label] = placeLabels([edge], [edge.repo.fullName])
    expect(label.x - (label.text.length * 6.7) / 2).toBeGreaterThanOrEqual(0)
    const right = at('org/another-really-long-repository-name', SKY_WIDTH - 20, 200)
    const [l2] = placeLabels([right], [right.repo.fullName])
    expect(l2.x + (l2.text.length * 6.7) / 2).toBeLessThanOrEqual(SKY_WIDTH)
  })

  it('always labels the first wanted repo and skips labels that would overlap', () => {
    const a = at('org/alpha', 400, 200)
    const b = at('org/beta', 402, 202)
    const labels = placeLabels([a, b], ['org/alpha', 'org/beta'])
    expect(labels.map((l) => l.fullName)).toEqual(['org/alpha'])
  })
})
