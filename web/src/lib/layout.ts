import type { Repo } from '@/lib/catalog'
import { openIssues } from '@/lib/health'

/** The Pick globe's drawing area (viewBox units), and the label placement it uses (D32). */
export const SKY_WIDTH = 900
export const SKY_HEIGHT = 640

export type Family = 'jvm' | 'python' | 'web'

export function family(repo: Repo): Family {
  const s = new Set(repo.stack)
  if (s.has('Java') || s.has('Spring Boot')) return 'jvm'
  if (s.has('Python') || s.has('FastAPI')) return 'python'
  return 'web'
}

/** Bigger dot = more free beginner issues. */
export const radius = (repo: Repo) => Math.min(17, 5 + 2.2 * Math.sqrt(openIssues(repo).length))

export type PlacedRepo = { repo: Repo; x: number; y: number; r: number; family: Family }

export type Label = { fullName: string; text: string; x: number; y: number }

const CHAR_W = 6.7 // 11 px monospace
const LABEL_H = 14

/**
 * Names for the most important dots, placed greedily: the selected repo first, then the rest
 * in rank order, skipping any label that would overlap one already placed or another dot.
 */
export function placeLabels(placed: PlacedRepo[], wanted: string[], max = 7): Label[] {
  const byName = new Map(placed.map((p) => [p.repo.fullName, p]))
  const boxes: { x0: number; x1: number; y0: number; y1: number }[] = []
  const labels: Label[] = []
  const hitsDot = (b: (typeof boxes)[number], self: PlacedRepo) =>
    placed.some((p) => p !== self && p.x + p.r > b.x0 && p.x - p.r < b.x1 && p.y + p.r > b.y0 && p.y - p.r < b.y1)
  for (const name of wanted) {
    if (labels.length >= max) break
    const p = byName.get(name)
    if (!p) continue
    const text = name.split('/')[1]
    const w = text.length * CHAR_W
    const x = Math.min(SKY_WIDTH - w / 2 - 4, Math.max(w / 2 + 4, p.x)) // keep long names on the canvas
    const y = Math.min(p.y + p.r + 15, SKY_HEIGHT - 30) // above the bottom family label
    const box = { x0: x - w / 2 - 3, x1: x + w / 2 + 3, y0: y - LABEL_H + 3, y1: y + 3 }
    const clash = boxes.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)
    if (labels.length > 0 && (clash || hitsDot(box, p))) continue
    boxes.push(box)
    labels.push({ fullName: name, text, x, y })
  }
  return labels
}
