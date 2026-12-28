import type { Repo } from '@/lib/catalog'
import { family, type Family } from '@/lib/layout'

/**
 * The math behind the Pick globe (D32): repos as points on a unit sphere, rotated and projected
 * orthographically onto the SVG. No 3D library: a few vectors per frame, so the dots stay real
 * SVG buttons with names, focus and keyboard support.
 */

export type Vec = { x: number; y: number; z: number }
/** yaw turns around the vertical axis, pitch tilts towards or away from the viewer (radians). */
export type Rotation = { yaw: number; pitch: number }

/** At most this many repos on the globe: past ~60 the dots crowd and stop being readable. */
export const GLOBE_MAX = 60
export const PITCH_LIMIT = 0.7

const DEG = Math.PI / 180
const GOLDEN = 137.508 * DEG
/** Angular spacing of the sunflower spiral inside each ecosystem's region. */
const SPACING = 6.8 * DEG

/** Where each ecosystem's region is centred (longitude, latitude), 120° apart. */
export const REGION: Record<Family, { lon: number; lat: number; label: string }> = {
  jvm: { lon: -20, lat: 12, label: 'Java · Spring' },
  python: { lon: 100, lat: -14, label: 'Python · FastAPI' },
  web: { lon: 220, lat: 16, label: 'TypeScript · React' },
}

export function fromLonLat(lon: number, lat: number): Vec {
  const l = lon * DEG
  const p = lat * DEG
  return { x: Math.cos(p) * Math.sin(l), y: Math.sin(p), z: Math.cos(p) * Math.cos(l) }
}

/** The point `distance` radians from `from` along `bearing` (0 = north), on the unit sphere. */
function travel(from: Vec, bearing: number, distance: number): Vec {
  // Local frame at `from`: east and north tangents.
  const lenXZ = Math.hypot(from.x, from.z) || 1e-9
  const east = { x: from.z / lenXZ, y: 0, z: -from.x / lenXZ }
  const north = {
    x: from.y * east.z - from.z * east.y,
    y: from.z * east.x - from.x * east.z,
    z: from.x * east.y - from.y * east.x,
  }
  const dir = {
    x: Math.cos(bearing) * north.x + Math.sin(bearing) * east.x,
    y: Math.cos(bearing) * north.y + Math.sin(bearing) * east.y,
    z: Math.cos(bearing) * north.z + Math.sin(bearing) * east.z,
  }
  const c = Math.cos(distance)
  const s = Math.sin(distance)
  return { x: from.x * c + dir.x * s, y: from.y * c + dir.y * s, z: from.z * c + dir.z * s }
}

export type GlobeRepo = { repo: Repo; family: Family; at: Vec }

/**
 * The repos the globe shows: the best GLOBE_MAX, taken from each ecosystem in turn, so one
 * strong ecosystem cannot leave the others empty. The selected repo is always included, in
 * place of the last one picked, so a repo chosen in the list never vanishes from the globe.
 * Keeps the ranked order.
 */
export function pickForGlobe(ranked: Repo[], selected?: Repo): Repo[] {
  if (ranked.length <= GLOBE_MAX) return ranked
  const queues: Record<Family, Repo[]> = { jvm: [], python: [], web: [] }
  for (const r of ranked) queues[family(r)].push(r)
  const chosen = new Set<Repo>()
  while (chosen.size < GLOBE_MAX) {
    for (const q of Object.values(queues)) {
      const next = q.shift()
      if (next && chosen.size < GLOBE_MAX) chosen.add(next)
    }
  }
  const sel = selected && ranked.find((r) => r.fullName === selected.fullName)
  if (sel && !chosen.has(sel)) {
    const lastPicked = ranked.findLast((r) => chosen.has(r))
    if (lastPicked) chosen.delete(lastPicked)
    chosen.add(sel)
  }
  return ranked.filter((r) => chosen.has(r))
}

/**
 * Places the repos (pickForGlobe first), best first, in a sunflower spiral around their ecosystem's centre: the best
 * repo of each ecosystem sits at its centre and the rest spiral outwards. The same input always
 * gives the same globe.
 */
export function placeOnGlobe(ranked: Repo[], selected?: Repo): GlobeRepo[] {
  const count: Record<Family, number> = { jvm: 0, python: 0, web: 0 }
  return pickForGlobe(ranked, selected).map((repo) => {
    const f = family(repo)
    const i = count[f]++
    const centre = fromLonLat(REGION[f].lon, REGION[f].lat)
    const at = i === 0 ? centre : travel(centre, i * GOLDEN, SPACING * Math.sqrt(i + 0.3))
    return { repo, family: f, at }
  })
}

/** Rotates a point by yaw (around y) and then pitch (around x). */
export function rotate(v: Vec, { yaw, pitch }: Rotation): Vec {
  const x1 = v.x * Math.cos(yaw) + v.z * Math.sin(yaw)
  const z1 = -v.x * Math.sin(yaw) + v.z * Math.cos(yaw)
  const y2 = v.y * Math.cos(pitch) - z1 * Math.sin(pitch)
  const z2 = v.y * Math.sin(pitch) + z1 * Math.cos(pitch)
  return { x: x1, y: y2, z: z2 }
}

/** The rotation that brings a point to the front centre of the globe. */
export function facing(v: Vec): Rotation {
  const yaw = Math.atan2(-v.x, v.z)
  const h = Math.hypot(v.x, v.z)
  return { yaw, pitch: clampPitch(Math.atan2(v.y, h)) }
}

export function clampPitch(pitch: number): number {
  return Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch))
}

/** The shortest way round from one yaw to another, so the globe never spins the long way. */
export function nearestYaw(from: number, to: number): number {
  const turn = ((((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI
  return from + turn
}

export type Projected = { x: number; y: number; depth: number; front: boolean }

/** Orthographic projection: depth is 1 at the front centre, 0 at the rim, -1 at the back. */
export function project(v: Vec, rotation: Rotation, cx: number, cy: number, radius: number): Projected {
  const r = rotate(v, rotation)
  return { x: cx + r.x * radius, y: cy - r.y * radius, depth: r.z, front: r.z > 0.02 }
}

/** SVG path of a line of latitude or longitude, front half only, as one or more segments. */
export function gridPath(points: Vec[], rotation: Rotation, cx: number, cy: number, radius: number): string {
  let d = ''
  let drawing = false
  for (const p of points) {
    const q = project(p, rotation, cx, cy, radius)
    if (q.depth > 0) {
      d += `${drawing ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`
      drawing = true
    } else {
      drawing = false
    }
  }
  return d
}

/** The sphere's grid: parallels every 30° and meridians every 30°, as point lists. */
export const GRID: Vec[][] = [
  ...[-60, -30, 0, 30, 60].map((lat) => Array.from({ length: 73 }, (_, i) => fromLonLat(i * 5, lat))),
  ...Array.from({ length: 6 }, (_, m) => Array.from({ length: 37 }, (_, i) => fromLonLat(m * 30, -90 + i * 5))),
]

/**
 * A great-circle arc from a to b that lifts off the surface in the middle, like a flight path.
 * Longer arcs lift higher. Points are not unit vectors: the lift is their length above 1.
 */
export function arcPoints(a: Vec, b: Vec, steps = 28): Vec[] {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z))
  const omega = Math.acos(dot)
  const lift = 0.06 + 0.16 * (omega / Math.PI)
  const s = Math.sin(omega) || 1e-9
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps
    const wa = omega < 1e-6 ? 1 - t : Math.sin((1 - t) * omega) / s
    const wb = omega < 1e-6 ? t : Math.sin(t * omega) / s
    const h = 1 + lift * Math.sin(Math.PI * t)
    return { x: (wa * a.x + wb * b.x) * h, y: (wa * a.y + wb * b.y) * h, z: (wa * a.z + wb * b.z) * h }
  })
}

/**
 * SVG path of an arc, keeping the parts the viewer can see: in front of the sphere, or lifted
 * past its outline. Returns '' when none of it is visible.
 */
export function arcPath(points: Vec[], rotation: Rotation, cx: number, cy: number, radius: number): string {
  let d = ''
  let drawing = false
  for (const p of points) {
    const r = rotate(p, rotation)
    if (r.z > 0 || Math.hypot(r.x, r.y) > 1) {
      d += `${drawing ? 'L' : 'M'}${(cx + r.x * radius).toFixed(1)} ${(cy - r.y * radius).toFixed(1)}`
      drawing = true
    } else {
      drawing = false
    }
  }
  return d
}

/** Straight-line distance between two points on the unit sphere (0 to 2). */
export const chord = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

/**
 * The `count` repos closest to `from` on the sphere, nearest first, skipping any closer than
 * `minChord` so a flight path is long enough to see.
 */
export function nearest(from: GlobeRepo, all: GlobeRepo[], count = 3, minChord = 0): GlobeRepo[] {
  const d = (g: GlobeRepo) => chord(g.at, from.at)
  return all
    .filter((g) => g !== from && d(g) >= minChord)
    .sort((a, b) => d(a) - d(b))
    .slice(0, count)
}
