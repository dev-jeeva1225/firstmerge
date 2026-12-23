import { describe, expect, it } from 'vitest'
import { langFor, tokenize } from '@/lib/highlight'

describe('highlight', () => {
  it('maps file extensions to languages', () => {
    expect(langFor('src/App.tsx')).toBe('tsx')
    expect(langFor('a/B.kt')).toBe('kotlin')
    expect(langFor('README')).toBeNull()
  })

  it('colours code as tokens that keep the exact text', async () => {
    const lines = ['def greet(name):', '    return "hi " + name  # say hi']
    const tokens = await tokenize(lines, 'app/greet.py')
    expect(tokens.map((line) => line.map((t) => t.content).join(''))).toEqual(lines)
    expect(tokens[0].find((t) => t.content === 'def')?.color).toBe('#FF8FB1')
  })

  it('reads a Vue slice from inside <script> as TypeScript', async () => {
    const tokens = await tokenize(['const token = 1', 'if (token) {}'], 'src/App.vue')
    expect(tokens[0].find((t) => t.content.trim() === 'const')?.color).toBe('#FF8FB1')
  })

  it('leaves unknown languages as plain text', async () => {
    expect(await tokenize(['<b>not html</b>'], 'notes.txt')).toEqual([[{ content: '<b>not html</b>' }]])
  })
})
