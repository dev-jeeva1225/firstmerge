import * as m from 'motion/react-m'
import { type KeyboardEvent, useMemo, useState } from 'react'
import type { Repo } from '@/lib/catalog'
import { TIER_COLOR } from '@/lib/colors'
import { formatHours, formatRate, openIssues, tier, TIERS } from '@/lib/health'
import { trackPointer } from '@/lib/utils'
import { FAMILY_LABEL, type PlacedRepo, placeLabels, SKY_HEIGHT, SKY_WIDTH } from '@/lib/layout'

type Props = {
  placed: PlacedRepo[]
  /** Repos that match the chosen stacks, best first. Arrow keys move through this order. */
  visible: Repo[]
  selected?: Repo
  onSelect: (repo: Repo) => void
}

const STARS = Array.from({ length: 80 }, (_, i) => ({
  x: (i * 137.5) % SKY_WIDTH,
  y: (i * 71.3) % SKY_HEIGHT,
  r: (i % 3) * 0.4 + 0.4,
}))

export function Constellation({ placed, visible, selected, onSelect }: Props) {
  const [hover, setHover] = useState<PlacedRepo>()
  const visibleSet = useMemo(() => new Set(visible.map((r) => r.fullName)), [visible])
  const labels = useMemo(() => {
    const wanted = visible.map((r) => r.fullName)
    if (selected) wanted.unshift(selected.fullName)
    return placeLabels(placed, [...new Set(wanted)])
  }, [placed, visible, selected])

  // Faint lines from the chosen repo to its three nearest visible neighbours, drawn in like a constellation.
  const links = useMemo(() => {
    const from = selected && placed.find((p) => p.repo.fullName === selected.fullName)
    if (!from) return []
    return placed
      .filter((p) => p !== from && visibleSet.has(p.repo.fullName))
      .map((p) => ({ to: p, d: Math.hypot(p.x - from.x, p.y - from.y) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 3)
      .map(({ to }) => ({ from, to }))
  }, [placed, selected, visibleSet])

  function onKeyDown(e: KeyboardEvent<SVGSVGElement>) {
    if (visible.length === 0) return
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    e.preventDefault()
    const at = selected ? visible.findIndex((r) => r.fullName === selected.fullName) : -1
    onSelect(visible[(at + step + visible.length) % visible.length])
  }

  return (
    <div className="card spotlight flex min-w-0 flex-col overflow-hidden" onPointerMove={trackPointer}>
      <div className="relative aspect-[900/520] w-full">
      <svg
        viewBox={`0 0 ${SKY_WIDTH} ${SKY_HEIGHT}`}
        preserveAspectRatio="xMidYMid meet"
        className="block size-full rounded-[18px] focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-mint"
        role="application"
        aria-roledescription="repo map"
        aria-label={`Map of ${visible.length} repos. Use the arrow keys to move between them, best first. The list view shows the same repos as a table.`}
        tabIndex={0}
        onKeyDown={onKeyDown}
      >
        <defs>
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
        {Object.entries(FAMILY_LABEL).map(([key, f]) => (
          <text key={key} x={f.x} y={f.y} textAnchor="middle" className="fill-mute font-mono text-[11px] tracking-[2px] uppercase">
            {f.label}
          </text>
        ))}
        <g aria-hidden>
          {links.map(({ from, to }, i) => (
            <m.line
              key={`${from.repo.fullName}>${to.repo.fullName}`}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              stroke={TIER_COLOR[tier(from.repo)]}
              strokeWidth={1.25}
              strokeLinecap="round"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 0.55 }}
              transition={{ duration: 0.7, delay: 0.1 + i * 0.09, ease: [0.2, 0.8, 0.2, 1] }}
            />
          ))}
        </g>
        {placed.map((p, i) => {
          const on = visibleSet.has(p.repo.fullName)
          const sel = selected?.fullName === p.repo.fullName
          const color = TIER_COLOR[tier(p.repo)]
          const hollow = tier(p.repo) === 'unscored'
          return (
            <m.g
              key={p.repo.fullName}
              initial={{ opacity: 0, scale: 0.4 }}
              animate={{ opacity: on ? 1 : 0.1, scale: 1 }}
              transition={{ duration: 0.5, delay: Math.min(i * 0.006, 0.6), ease: [0.2, 0.8, 0.2, 1] }}
              style={{ x: p.x, y: p.y, cursor: on ? 'pointer' : 'default', pointerEvents: on ? 'auto' : 'none' }}
              onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(p)}
              onPointerLeave={() => setHover((h) => (h === p ? undefined : h))}
              onClick={() => onSelect(p.repo)}
            >
              {/* Hover growth is CSS, not Motion: Motion's transition carries the entrance stagger delay. */}
              <g className={on ? 'dot' : undefined}>
                {!hollow && tier(p.repo) !== 'closed' && (
                  <circle r={p.r * 1.7} fill={color} className="halo" style={{ animationDelay: `${(i % 7) * 0.5}s` }} />
                )}
                {sel && <circle r={p.r + 7} fill="none" stroke={color} strokeWidth={1.5} className="pulse-ring" />}
                <circle
                  r={p.r * (sel ? 0.8 : 0.6)}
                  fill={hollow ? 'transparent' : color}
                  stroke={color}
                  strokeWidth={hollow ? 1.5 : 0}
                  style={{ transition: 'r 0.3s' }}
                />
                {!hollow && <circle r={p.r * 0.6} fill="url(#core-glow)" opacity={0.4} />}
              </g>
            </m.g>
          )
        })}
        {labels.map((l) => (
          <text
            key={l.fullName}
            x={l.x}
            y={l.y}
            textAnchor="middle"
            pointerEvents="none"
            className={
              l.fullName === selected?.fullName || l.fullName === hover?.repo.fullName
                ? 'fill-ink font-mono text-[11px] font-bold'
                : 'fill-soft font-mono text-[11px]'
            }
            style={{ paintOrder: 'stroke', stroke: '#070b18', strokeWidth: 3 }}
          >
            {l.text}
          </text>
        ))}
      </svg>
      {hover && <Tip key={hover.repo.fullName} p={hover} />}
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
      <p className="text-xs text-mute">hover a dot · click to explore · arrow keys work too</p>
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
