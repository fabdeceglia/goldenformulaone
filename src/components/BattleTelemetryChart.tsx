import { useEffect, useMemo, useRef, useState } from 'react'
import { smoothPath } from '../lib/curve'
import { lapProgressAt, timeAtProgress } from '../lib/battle'
import type { BattleLap, BattleDriver } from '../lib/battle'

interface BattleTelemetryChartProps {
  a: { driver: BattleDriver; lap: BattleLap }
  b: { driver: BattleDriver; lap: BattleLap }
  /** Playhead, milliseconds since the shared (lap) start. */
  current: number
}

const CHART_HEIGHT = 190
const MARGIN = { top: 26, right: 44, bottom: 34, left: 44 }
const SPEED_MAX = 360
/** Full height of the delta band, in seconds either side of zero. */
const DELTA_LIMIT = 2
const DELTA_STEP = 0.5

interface Point {
  x: number
  y: number
}

/** Drops points out of order or at the same x; `smoothPath` needs a strict rise. */
function rising(points: Point[]): Point[] {
  const out: Point[] = []
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    if (out.length === 0 || point.x > out[out.length - 1].x) out.push(point)
  }
  return out
}

/** Distance/speed samples normalised to lap progress (0..100). */
function speedCurve(lap: BattleLap): Point[] {
  if (lap.distanceTotal <= 0) return []
  return rising(
    lap.telemetry
      .filter((sample) => sample.speed !== null)
      .map((sample) => ({
        x: (sample.distance / lap.distanceTotal) * 100,
        y: sample.speed as number,
      })),
  )
}

/**
 * Time delta `A - B` at the same point on track. Progress (0..1) is shared by
 * both laps, so the two rows are compared where they are, exactly like the
 * battle's moving gap rather than by elapsed time.
 */
function deltaCurve(a: BattleLap, b: BattleLap): Point[] {
  const steps = 180
  const out: Point[] = []
  for (let index = 0; index <= steps; index += 1) {
    const progress = index / steps
    const ta = timeAtProgress(a, progress)
    const tb = timeAtProgress(b, progress)
    out.push({ x: progress * 100, y: (ta - tb) / 1_000 })
  }
  return out
}

/**
 * Speed and delta comparison for the two battle laps, plotted against lap
 * distance. The left axis is speed and the right axis is the time delta, so the
 * same picture answers "who carries more speed" and "where does the lap turn".
 * Turn annotations are not drawn yet: OpenF1 and Multiviewer expose no corner
 * data, so the x-axis stays as distance.
 */
export function BattleTelemetryChart({ a, b, current }: BattleTelemetryChartProps) {
  const shellRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)

  useEffect(() => {
    const shell = shellRef.current
    if (!shell) return
    const measure = () => setWidth(Math.max(280, shell.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(shell)
    return () => observer.disconnect()
  }, [])

  const speedA = useMemo(() => speedCurve(a.lap), [a.lap])
  const speedB = useMemo(() => speedCurve(b.lap), [b.lap])
  const delta = useMemo(() => deltaCurve(a.lap, b.lap), [a.lap, b.lap])

  const chart = useMemo(() => buildChart(width), [width])

  const progress = Math.max(lapProgressAt(a.lap, current), lapProgressAt(b.lap, current))

  if (speedA.length < 2 && speedB.length < 2) {
    return (
      <figure className="battle__chart battle__figure">
        <div className="battle__chart-empty">Telemetry is not available for these laps.</div>
      </figure>
    )
  }

  return (
    <figure className="battle__chart battle__figure">
      <div className="battle__chart-shell" ref={shellRef}>
        <svg
          className="battle__chart-svg"
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          role="img"
          aria-label={`Speed and delta for ${a.driver.acronym} and ${b.driver.acronym} across the lap`}
        >
          <defs>
            <clipPath id="battle-chart-clip">
              <rect
                x={chart.margin.left}
                y={chart.margin.top}
                width={chart.plotWidth}
                height={chart.plotHeight}
              />
            </clipPath>
          </defs>

          <g className="battle__chart-grid" aria-hidden="true">
            {chart.speedTicks.map((tick) => (
              <g key={`speed-${tick}`}>
                <line
                  x1={chart.margin.left}
                  x2={chart.margin.left + chart.plotWidth}
                  y1={chart.ySpeed(tick)}
                  y2={chart.ySpeed(tick)}
                />
                <text
                  x={chart.margin.left - 7}
                  y={chart.ySpeed(tick)}
                  textAnchor="end"
                  dominantBaseline="middle"
                >
                  {tick}
                </text>
              </g>
            ))}
            {chart.deltaTicks.map((tick) => (
              <g key={`delta-${tick}`}>
                <text
                  x={chart.margin.left + chart.plotWidth + 7}
                  y={chart.yDelta(tick)}
                  textAnchor="start"
                  dominantBaseline="middle"
                >
                  {tick > 0 ? '+' : ''}
                  {tick.toFixed(1)}
                </text>
              </g>
            ))}
            {chart.distTicks.map((tick) => (
              <g key={`dist-${tick}`}>
                <line
                  x1={chart.x(tick)}
                  x2={chart.x(tick)}
                  y1={chart.margin.top}
                  y2={chart.margin.top + chart.plotHeight}
                />
                <text
                  x={chart.x(tick)}
                  y={chart.margin.top + chart.plotHeight + 16}
                  textAnchor="middle"
                >
                  {tick}%
                </text>
              </g>
            ))}
          </g>

          <text className="battle__chart-axis-title" x={chart.margin.left} y={12}>
            Speed (km/h)
          </text>
          <text
            className="battle__chart-axis-title"
            x={chart.margin.left + chart.plotWidth}
            y={12}
            textAnchor="end"
          >
            Delta (s)
          </text>

          <line
            className="battle__chart-zero"
            x1={chart.margin.left}
            x2={chart.margin.left + chart.plotWidth}
            y1={chart.yDelta(0)}
            y2={chart.yDelta(0)}
          />

          <g clipPath="url(#battle-chart-clip)">
            <path
              className="battle__chart-line"
              d={smoothPath(speedA.map((p) => ({ x: chart.x(p.x), y: chart.ySpeed(p.y) })))}
              stroke={a.driver.color}
            />
            <path
              className="battle__chart-line battle__chart-line--dashed"
              d={smoothPath(speedB.map((p) => ({ x: chart.x(p.x), y: chart.ySpeed(p.y) })))}
              stroke={b.driver.color}
            />
            <path
              className="battle__chart-line battle__chart-line--delta"
              d={smoothPath(delta.map((p) => ({ x: chart.x(p.x), y: chart.yDelta(p.y) })))}
            />

            <line
              className="battle__chart-playhead"
              x1={chart.x(progress * 100)}
              x2={chart.x(progress * 100)}
              y1={chart.margin.top}
              y2={chart.margin.top + chart.plotHeight}
            />
          </g>
        </svg>
      </div>

      <div className="battle__chart-legend" aria-hidden="true">
        <span className="battle__chart-key">
          <span className="battle__chart-swatch" style={{ borderColor: a.driver.color }} />
          {a.driver.acronym}
        </span>
        <span className="battle__chart-key">
          <span
            className="battle__chart-swatch battle__chart-swatch--dashed"
            style={{ borderColor: b.driver.color }}
          />
          {b.driver.acronym}
        </span>
        <span className="battle__chart-key battle__chart-key--delta">
          <span className="battle__chart-swatch battle__chart-swatch--delta" />
          Delta A−B
        </span>
      </div>

      <figcaption className="battle__chart-caption">
        Speed on the left axis, lap delta on the right · positive delta means {b.driver.acronym} is
        ahead at that point
      </figcaption>
    </figure>
  )
}

interface Chart {
  width: number
  height: number
  margin: typeof MARGIN
  plotWidth: number
  plotHeight: number
  x: (progress: number) => number
  ySpeed: (speed: number) => number
  yDelta: (delta: number) => number
  speedTicks: number[]
  deltaTicks: number[]
  distTicks: number[]
}

function buildChart(width: number): Chart {
  const height = CHART_HEIGHT
  const margin = MARGIN
  const plotWidth = Math.max(1, width - margin.left - margin.right)
  const plotHeight = Math.max(1, height - margin.top - margin.bottom)

  const x = (progress: number) => margin.left + (progress / 100) * plotWidth
  const ySpeed = (speed: number) =>
    margin.top + (1 - Math.min(speed, SPEED_MAX) / SPEED_MAX) * plotHeight
  // Delta shares the speed plot's vertical band but centres on zero.
  const yDelta = (delta: number) => {
    const clamped = Math.min(Math.max(delta, -DELTA_LIMIT), DELTA_LIMIT)
    return margin.top + (0.5 - clamped / (2 * DELTA_LIMIT)) * plotHeight
  }

  const speedTicks = [0, 100, 200, 300]
  const deltaTicks: number[] = []
  for (let tick = -DELTA_LIMIT; tick <= DELTA_LIMIT + 0.001; tick += DELTA_STEP) {
    deltaTicks.push(Math.round(tick * 100) / 100)
  }

  return {
    width,
    height,
    margin,
    plotWidth,
    plotHeight,
    x,
    ySpeed,
    yDelta,
    speedTicks,
    deltaTicks,
    distTicks: [0, 25, 50, 75, 100],
  }
}
