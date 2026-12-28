import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import type { Repo } from '@/lib/catalog'
import { TIER_COLOR } from '@/lib/colors'
import {
  arcPath,
  arcPoints,
  chord,
  clampPitch,
  facing,
  fromLonLat,
  GLOBE_MAX,
  GRID,
  gridPath,
  type GlobeRepo,
  nearest,
  nearestYaw,
  placeOnGlobe,
  project,
  REGION,
  type Rotation,
  type Vec,
} from '@/lib/globe'
import { formatHours, formatRate, openIssues, tier, TIERS } from '@/lib/health'
import { type PlacedRepo, placeLabels, radius, SKY_HEIGHT, SKY_WIDTH } from '@/lib/layout'
import { trackPointer } from '@/lib/utils'

type Props = {
  /** Repos that match the chosen stacks, best first. The globe shows up to GLOBE_MAX of them (pickForGlobe). */
  visible: Repo[]
  selected?: Repo
  onSelect: (repo: Repo) => void
}

const CX = SKY_WIDTH / 2
const CY = SKY_HEIGHT / 2
const R = 292
/** Radians per frame of the idle spin (about one turn a minute). */
const SPIN = 0.0017
const DRAG_SLOP = 4

const STARS = Array.from({ length: 80 }, (_, i) => ({
  x: (i * 137.5) % SKY_WIDTH,
  y: (i * 71.3) % SKY_HEIGHT,
  r: (i % 3) * 0.4 + 0.4,
}))

function prefersReducedMotion() {
  return typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

type Dot = PlacedRepo & { depth: number; front: boolean }

/**
 * The Pick map as a globe (D32): the best repos for the chosen stacks on a sphere you can spin.
 * Drawn as SVG from a few vectors per frame, so every dot keeps its name, the keyboard works,
 * and no 3D library is loaded. Reduced motion: no idle spin, and a selection turns instantly.
 */
export function Globe({ visible, selected, onSelect }: Props) {
  // Only a selection outside the usual 60 changes which repos are drawn; any other keeps the globe as it is.
  const outside = useMemo(() => {
    if (!selected || visible.length <= GLOBE_MAX) return undefined
    return placeOnGlobe(visible).some((g) => g.repo.fullName === selected.fullName) ? undefined : selected
  }, [visible, selected])
  const placed = useMemo(() => placeOnGlobe(visible, outside), [visible, outside])
  const shown = useMemo(() => placed.map((p) => p.repo), [placed])
  const rank = useMemo(() => new Map(shown.map((r, i) => [r.fullName, i])), [shown])
  const [rotation, setRotation] = useState<Rotation>(() => {
    const first = placed.find((p) => p.repo.fullName === selected?.fullName) ?? placed[0]
    return first ? facing(first.at) : { yaw: 0, pitch: 0.2 }
  })
  const [hover, setHover] = useState<string>()
  // A light that shoots between two visible repos every few seconds, so the globe feels alive.
  const [shot, setShot] = useState<{ id: number; points: Vec[] }>()

  const rot = useRef(rotation)
  const target = useRef<Rotation | null>(null)
  const velocity = useRef(0)
  const drag = useRef<{ x: number; y: number; moved: boolean; id: number; at: number } | null>(null)
  const paused = useRef(false) // pointer over the globe or keyboard focus on it
  const reduced = useRef(prefersReducedMotion())

  // One animation loop for the whole globe: easing to a selection, momentum after a drag, or the idle spin.
  useEffect(() => {
    let frame = 0
    const tick = () => {
      const r = rot.current
      let next: Rotation | null = null
      if (drag.current) {
        // Pointer moves set the rotation directly.
      } else if (target.current) {
        const t = target.current
        next = { yaw: r.yaw + (t.yaw - r.yaw) * 0.14, pitch: r.pitch + (t.pitch - r.pitch) * 0.14 }
        if (Math.abs(t.yaw - next.yaw) < 0.002 && Math.abs(t.pitch - next.pitch) < 0.002) {
          next = t
          target.current = null
        }
      } else if (Math.abs(velocity.current) > 0.0004) {
        next = { yaw: r.yaw + velocity.current, pitch: r.pitch }
        velocity.current *= 0.94
      } else if (!paused.current && !reduced.current) {
        next = { yaw: r.yaw + SPIN, pitch: r.pitch + (0.18 - r.pitch) * 0.01 }
      }
      if (next) {
        rot.current = next
        setRotation(next)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    if (reduced.current || placed.length < 2) return
    let id = 0
    const timer = setInterval(() => {
      const front = placed.filter((g) => project(g.at, rot.current, CX, CY, R).depth > 0.3)
      if (front.length < 2) return
      const a = front[Math.floor(Math.random() * front.length)]
      // A long sweep reads as motion; two neighbours a few pixels apart do not.
      const others = front.filter((g) => chord(g.at, a.at) > 0.5)
      if (others.length === 0) return
      const b = others[Math.floor(Math.random() * others.length)]
      setShot({ id: ++id, points: arcPoints(a.at, b.at) })
    }, 2600)
    return () => clearInterval(timer)
  }, [placed])

  // Flight paths from the selected repo to its three nearest neighbours.
  const links = useMemo(() => {
    const from = placed.find((g) => g.repo.fullName === selected?.fullName)
    if (!from) return []
    return nearest(from, placed, 3, 0.28).map((to) => ({ key: `${from.repo.fullName}>${to.repo.fullName}`, points: arcPoints(from.at, to.at) }))
  }, [placed, selected?.fullName])
  const linkColor = selected ? TIER_COLOR[tier(selected)] : TIER_COLOR.welcoming

  // A new selection (click, keyboard, list, URL) turns the globe to bring it to the front.
  useEffect(() => {
    const p = placed.find((g) => g.repo.fullName === selected?.fullName)
    if (!p) return
    const face = facing(p.at)
    const to = { yaw: nearestYaw(rot.current.yaw, face.yaw), pitch: face.pitch }
    velocity.current = 0
    if (reduced.current) {
      target.current = null
      rot.current = to
      setRotation(to)
    } else {
      target.current = to
    }
  }, [selected?.fullName, placed])

  const dots: Dot[] = useMemo(
    () =>
      placed
        .map((g: GlobeRepo) => {
          const q = project(g.at, rotation, CX, CY, R)
          const scale = 0.5 + 0.5 * Math.max(q.depth, 0)
          return { repo: g.repo, family: g.family, x: q.x, y: q.y, r: radius(g.repo) * scale, depth: q.depth, front: q.front }
        })
        .sort((a, b) => a.depth - b.depth),
    [placed, rotation],
  )
  const grid = useMemo(() => GRID.map((line) => gridPath(line, rotation, CX, CY, R)), [rotation])
  const regions = useMemo(
    () =>
      Object.entries(REGION).map(([key, region]) => {
        const q = project(fromLonLat(region.lon, region.lat + 47), rotation, CX, CY, R)
        return { key, label: region.label, ...q }
      }),
    [rotation],
  )
  const labels = useMemo(() => {
    const front = dots.filter((d) => d.depth > 0.35)
    const wanted = [selected?.fullName, hover, ...shown.map((r) => r.fullName)].filter((n): n is string => !!n)
    return placeLabels(front, [...new Set(wanted)].filter((n) => front.some((d) => d.repo.fullName === n)), 5)
  }, [dots, selected?.fullName, hover, shown])
  const hovered = dots.find((d) => d.repo.fullName === hover && d.front)

  function onKeyDown(e: KeyboardEvent<SVGSVGElement>) {
    if (shown.length === 0) return
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    e.preventDefault()
    const at = selected ? shown.findIndex((r) => r.fullName === selected.fullName) : -1
    onSelect(shown[(at + step + shown.length) % shown.length])
  }

  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId, at: e.timeStamp }
    target.current = null
    velocity.current = 0
  }

  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP) return
    if (!d.moved) {
      d.moved = true
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    // Screen pixels to radians: the SVG is scaled, so measure against its drawn width.
    const scale = SKY_WIDTH / (e.currentTarget.getBoundingClientRect().width || SKY_WIDTH)
    const yaw = rot.current.yaw + (dx * scale) / R
    const pitch = clampPitch(rot.current.pitch + (dy * scale) / R)
    velocity.current = (dx * scale) / R
    d.x = e.clientX
    d.y = e.clientY
    d.at = e.timeStamp
    rot.current = { yaw, pitch }
    setRotation(rot.current)
  }

  function onPointerUp(e: PointerEvent<SVGSVGElement>) {
    if (drag.current?.id === e.pointerId) {
      // A click (no drag) keeps its meaning. A drag keeps its momentum only if the pointer was still
      // moving when it let go, and never under reduced motion.
      const d = drag.current
      if (!d.moved || e.timeStamp - d.at > 80 || reduced.current) velocity.current = 0
      setTimeout(() => (drag.current = null))
    }
  }

  function pick(repo: Repo) {
    if (drag.current?.moved) return
    onSelect(repo)
  }

  return (
    <div className="card spotlight flex min-w-0 flex-col overflow-hidden" onPointerMove={trackPointer}>
      <div
        className="relative aspect-[900/640] w-full"
        onPointerEnter={(e) => e.pointerType === 'mouse' && (paused.current = true)}
        onPointerLeave={() => {
          paused.current = false
          setHover(undefined)
        }}
      >
        <svg
          viewBox={`0 0 ${SKY_WIDTH} ${SKY_HEIGHT}`}
          preserveAspectRatio="xMidYMid meet"
          className="block size-full cursor-grab touch-pan-y rounded-[18px] select-none active:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-mint"
          role="application"
          aria-roledescription="repo globe"
          aria-label={`Globe of ${shown.length} of ${visible.length} matching repos, the best of each stack. Use the arrow keys to move between them, best first. The list view shows all of them as a table.`}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onFocus={() => (paused.current = true)}
          onBlur={() => (paused.current = false)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <radialGradient id="globe-body" cx="38%" cy="32%" r="75%">
              <stop offset="0" stopColor="#1d2a52" />
              <stop offset="0.55" stopColor="#111a36" />
              <stop offset="1" stopColor="#070b18" />
            </radialGradient>
            <radialGradient id="globe-air" r="50%">
              <stop offset="0.86" stopColor="#6cb6ff" stopOpacity="0" />
              <stop offset="0.93" stopColor="#6cb6ff" stopOpacity="0.16" />
              <stop offset="1" stopColor="#6cb6ff" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="core-glow">
              <stop offset="0" stopColor="#fff" stopOpacity="0.6" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </radialGradient>
          </defs>
          {STARS.map((s, i) => (
            <circle
              key={i}
              cx={s.x}
              cy={s.y}
              r={s.r}
              fill="#6b78a3"
              className={i % 4 === 0 ? 'star' : undefined}
              opacity={0.35}
              style={i % 4 === 0 ? { animationDelay: `${(i % 9) * 0.45}s` } : undefined}
            />
          ))}
          <g aria-hidden className="globe-in">
            <circle cx={CX} cy={CY} r={R * 1.16} fill="url(#globe-air)" />
            <circle cx={CX} cy={CY} r={R} fill="url(#globe-body)" stroke="#2e3f74" strokeWidth={1.2} />
            {grid.map((d, i) => d && <path key={i} d={d} fill="none" stroke="#2e3f74" strokeWidth={0.8} opacity={0.55} />)}
          </g>
          <g aria-hidden pointerEvents="none">
            {links.map((l, i) => {
              const d = arcPath(l.points, rotation, CX, CY, R)
              return (
                d && (
                  <g key={l.key} style={{ '--d': `${i * 120}ms`, color: linkColor } as CSSProperties}>
                    <path d={d} pathLength={1} className="arc-base" stroke={linkColor} />
                    <path d={d} pathLength={1} className="arc-flow" stroke={linkColor} />
                  </g>
                )
              )
            })}
            {shot && <path key={shot.id} d={arcPath(shot.points, rotation, CX, CY, R)} pathLength={1} className="arc-shot" />}
          </g>
          {dots.map((d, i) => {
            const t = tier(d.repo)
            const color = TIER_COLOR[t]
            const hollow = t === 'unscored'
            const sel = selected?.fullName === d.repo.fullName
            const light = d.front ? 0.45 + 0.55 * d.depth : 0.08
            return (
              <g
                key={d.repo.fullName}
                transform={`translate(${d.x.toFixed(1)} ${d.y.toFixed(1)})`}
                opacity={Math.min(1, light)}
                style={{ cursor: d.front ? 'pointer' : 'default', pointerEvents: d.front ? 'auto' : 'none' }}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(d.repo.fullName)}
                onPointerLeave={() => setHover((h) => (h === d.repo.fullName ? undefined : h))}
                onClick={() => pick(d.repo)}
              >
                {/* Pop in once, best first, after the sphere settles; then grow on hover. */}
                <g className="pop-in" style={{ '--d': `${300 + Math.min(rank.get(d.repo.fullName) ?? 0, 59) * 18}ms` } as CSSProperties}>
                <g className={d.front ? 'dot' : undefined}>
                  {!hollow && t !== 'closed' && d.front && (
                    <circle r={d.r * 1.7} fill={color} className="halo" style={{ animationDelay: `${(i % 7) * 0.5}s` }} />
                  )}
                  {sel && <circle r={d.r + 7} fill="none" stroke={color} strokeWidth={1.5} className="pulse-ring" />}
                  <circle
                    r={d.r * (sel ? 0.8 : 0.6)}
                    fill={hollow ? 'transparent' : color}
                    stroke={color}
                    strokeWidth={hollow ? 1.5 : 0}
                  />
                  {!hollow && d.front && <circle r={d.r * 0.6} fill="url(#core-glow)" opacity={0.4} />}
                </g>
                </g>
              </g>
            )
          })}
          {regions.map(
            (g) =>
              g.depth > 0.15 && (
                <text
                  key={g.key}
                  x={g.x}
                  y={g.y}
                  textAnchor="middle"
                  pointerEvents="none"
                  opacity={Math.min(1, g.depth * 1.4)}
                  className="fill-mute font-mono text-[11px] tracking-[2px] uppercase"
                  style={{ paintOrder: 'stroke', stroke: '#070b18', strokeWidth: 3 }}
                >
                  {g.label}
                </text>
              ),
          )}
          {labels.map((l) => (
            <text
              key={l.fullName}
              x={l.x}
              y={l.y}
              textAnchor="middle"
              pointerEvents="none"
              className={
                l.fullName === selected?.fullName || l.fullName === hover
                  ? 'fill-ink font-mono text-[11px] font-bold'
                  : 'fill-soft font-mono text-[11px]'
              }
              style={{ paintOrder: 'stroke', stroke: '#070b18', strokeWidth: 3 }}
            >
              {l.text}
            </text>
          ))}
        </svg>
        {hovered && <Tip key={hovered.repo.fullName} p={hovered} />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-line px-4 py-2.5">
        <ul aria-label="Colours" className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-soft">
          {TIERS.map((t) => (
            <li key={t.tier} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="inline-block size-[9px] rounded-full"
                style={
                  t.tier === 'unscored'
                    ? { border: `1.5px solid ${TIER_COLOR[t.tier]}` }
                    : { background: TIER_COLOR[t.tier] }
                }
              />
              {t.label}
            </li>
          ))}
        </ul>
        <p className="text-xs text-mute">
          {shown.length < visible.length ? `best ${shown.length} of ${visible.length} · ` : ''}drag to spin · click a dot ·
          arrow keys work too
        </p>
      </div>
    </div>
  )
}

function Tip({ p }: { p: PlacedRepo }) {
  const r = p.repo
  const left = `min(calc(${(p.x / SKY_WIDTH) * 100}% + 14px), calc(100% - 262px))`
  const top = `max(calc(${(p.y / SKY_HEIGHT) * 100}% - 12px), 8px)`
  return (
    <div
      role="tooltip"
      className="tip-in pointer-events-none absolute z-10 w-[250px] rounded-xl border border-line2 bg-[#0a1022f2] px-3 py-2.5 text-[13px] shadow-[0_12px_32px_-12px_#000]"
      style={{ left, top }}
    >
      <b className="font-mono break-all">{r.fullName}</b>
      {r.closedToOutsiders ? (
        <p className="mt-1 text-mute">Only accepts PRs from its own team right now. We hide its issues so you don’t waste a weekend.</p>
      ) : r.score === null ? (
        <p className="mt-1.5 text-soft">
          Only {r.newcomerPrCount} newcomer PR{r.newcomerPrCount === 1 ? '' : 's'} in 90 days: not enough to judge yet.
        </p>
      ) : (
        <p className="mt-1.5 text-soft">
          Replies in <b className="text-ink">{formatHours(r.medianFirstReplyHours)}</b> · merges{' '}
          <b className="text-ink">{formatRate(r.newcomerMergeRate)}</b> of newcomer PRs
        </p>
      )}
      <p className="text-mute">
        {openIssues(r).length} free beginner issues · {r.stack.join(', ')}
      </p>
    </div>
  )
}
