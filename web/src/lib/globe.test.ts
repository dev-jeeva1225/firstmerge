import { describe, expect, it } from 'vitest'
import {
  arcPath,
  arcPoints,
  chord,
  clampPitch,
  facing,
  fromLonLat,
  GLOBE_MAX,
  gridPath,
  nearest,
  nearestYaw,
  PITCH_LIMIT,
  pickForGlobe,
  placeOnGlobe,
  project,
  rotate,
} from '@/lib/globe'
import { repo } from '@/test/fixtures'

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('globe math', () => {
  it('puts longitude 0, latitude 0 at the front centre', () => {
    const v = fromLonLat(0, 0)
    close(v.x, 0)
    close(v.y, 0)
    close(v.z, 1)
  })

  it('turns any point to face the viewer, within the pitch limit', () => {
    for (const [lon, lat] of [[0, 0], [90, 10], [200, -30], [-75, 35]]) {
      const v = fromLonLat(lon, lat)
      const r = rotate(v, facing(v))
      close(r.x, 0)
      close(r.y, 0)
      close(r.z, 1)
    }
    expect(facing(fromLonLat(0, 80)).pitch).toBe(PITCH_LIMIT)
    expect(clampPitch(-5)).toBe(-PITCH_LIMIT)
  })

  it('takes the short way round', () => {
    close(nearestYaw(0, 3 * Math.PI / 2), -Math.PI / 2)
    close(nearestYaw(10 * Math.PI, 10 * Math.PI + 0.5), 10 * Math.PI + 0.5)
  })

  it('projects the front centre to the middle and hides the back', () => {
    const front = project(fromLonLat(0, 0), { yaw: 0, pitch: 0 }, 450, 260, 200)
    expect(front).toMatchObject({ x: 450, y: 260, front: true })
    expect(project(fromLonLat(180, 0), { yaw: 0, pitch: 0 }, 450, 260, 200).front).toBe(false)
  })

  it('draws only the front half of a grid line', () => {
    const equator = Array.from({ length: 73 }, (_, i) => fromLonLat(i * 5, 0))
    const d = gridPath(equator, { yaw: 0, pitch: 0 }, 450, 260, 200)
    expect(d.startsWith('M')).toBe(true)
    // About half of the 73 points are in front.
    const points = d.match(/[ML]/g) ?? []
    expect(points.length).toBeGreaterThan(30)
    expect(points.length).toBeLessThan(43)
  })
})

describe('placeOnGlobe', () => {
  const java = (n: number) => Array.from({ length: n }, (_, i) => repo(`j/r${i}`, { stack: ['Java'] }))

  it('keeps the best repos, at most GLOBE_MAX, all on the unit sphere', () => {
    const placed = placeOnGlobe(java(90))
    expect(placed).toHaveLength(GLOBE_MAX)
    expect(placed[0].repo.fullName).toBe('j/r0')
    for (const p of placed) close(Math.hypot(p.at.x, p.at.y, p.at.z), 1)
  })

  it('never stacks two repos on one spot', () => {
    const placed = placeOnGlobe(java(60))
    for (let a = 0; a < placed.length; a++) {
      for (let b = a + 1; b < placed.length; b++) {
        const d = Math.hypot(placed[a].at.x - placed[b].at.x, placed[a].at.y - placed[b].at.y, placed[a].at.z - placed[b].at.z)
        expect(d).toBeGreaterThan(0.05)
      }
    }
  })

  it('gives each ecosystem its own region', () => {
    const placed = placeOnGlobe([repo('a/java', { stack: ['Java'] }), repo('b/py', { stack: ['Python'] }), repo('c/ts', { stack: ['TypeScript'] })])
    expect(new Set(placed.map((p) => p.family))).toEqual(new Set(['jvm', 'python', 'web']))
    const [j, p] = placed
    expect(Math.hypot(j.at.x - p.at.x, j.at.y - p.at.y, j.at.z - p.at.z)).toBeGreaterThan(1)
  })
})

describe('pickForGlobe', () => {
  it('takes from each ecosystem in turn, so one strong ecosystem cannot fill the globe', () => {
    const py = Array.from({ length: 70 }, (_, i) => repo(`p/r${i}`, { stack: ['Python'] }))
    const java = Array.from({ length: 10 }, (_, i) => repo(`j/r${i}`, { stack: ['Java'] }))
    const web = Array.from({ length: 30 }, (_, i) => repo(`w/r${i}`, { stack: ['React'] }))
    const ranked = [...py, ...java, ...web]
    const picked = pickForGlobe(ranked)
    expect(picked).toHaveLength(GLOBE_MAX)
    const count = (o: string) => picked.filter((r) => r.fullName.startsWith(o)).length
    expect(count('j/')).toBe(10) // all of the small one
    expect(count('w/')).toBe(25)
    expect(count('p/')).toBe(25)
    // Ranked order is kept.
    expect(picked.map((r) => ranked.indexOf(r))).toEqual([...picked.map((r) => ranked.indexOf(r))].sort((a, b) => a - b))
  })

  it('keeps everything when there is room', () => {
    const few = [repo('a/a'), repo('b/b')]
    expect(pickForGlobe(few)).toBe(few)
  })
})

describe('pickForGlobe with a selection', () => {
  const ranked = Array.from({ length: 90 }, (_, i) => repo(`j/r${i}`, { stack: ['Java'] }))

  it('always includes the selected repo, in place of the last one picked', () => {
    const picked = pickForGlobe(ranked, ranked[80])
    expect(picked).toHaveLength(GLOBE_MAX)
    expect(picked).toContain(ranked[80])
    expect(picked).not.toContain(ranked[GLOBE_MAX - 1])
    expect(picked.at(-1)).toBe(ranked[80])
  })

  it('changes nothing when the selected repo is already picked', () => {
    expect(pickForGlobe(ranked, ranked[3])).toEqual(pickForGlobe(ranked))
  })
})

describe('arcs', () => {
  const a = fromLonLat(0, 0)
  const b = fromLonLat(60, 10)

  it('starts and ends on the two repos and lifts off in the middle', () => {
    const pts = arcPoints(a, b, 20)
    close(pts[0].x, a.x)
    close(pts[0].z, a.z)
    close(pts[20].x, b.x)
    close(pts[20].y, b.y)
    expect(Math.hypot(pts[10].x, pts[10].y, pts[10].z)).toBeGreaterThan(1.05)
  })

  it('hides an arc that runs behind the sphere', () => {
    const back = arcPoints(fromLonLat(170, 0), fromLonLat(190, 5))
    expect(arcPath(back, { yaw: 0, pitch: 0 }, 450, 320, 290)).toBe('')
    expect(arcPath(arcPoints(a, b), { yaw: 0, pitch: 0 }, 450, 320, 290).startsWith('M')).toBe(true)
  })

  it('finds the nearest repos', () => {
    const placed = placeOnGlobe(Array.from({ length: 10 }, (_, i) => repo(`j/r${i}`, { stack: ['Java'] })))
    const near = nearest(placed[0], placed, 3)
    expect(nearest(placed[0], placed, 3, 0.3).every((g) => chord(g.at, placed[0].at) >= 0.3)).toBe(true)
    expect(near).toHaveLength(3)
    expect(near).not.toContain(placed[0])
  })
})
