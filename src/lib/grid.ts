import type { AlphaSessionEntry, AlphaSessionResults } from '../api/types'
import { QUALIFYING_SEGMENTS } from '../shared/openf1Map'
import { formatGap, parseSessionTime } from './format'

export { QUALIFYING_SEGMENTS }

/**
 * The Starting Grid is the order the cars actually line up in. That is not
 * always the qualifying classification: the Worker attaches OpenF1's published
 * grid, which has the penalties applied, to the `GRID` component. When that
 * feed is missing the view falls back to the classification order.
 *
 * Everything is derived here so the component stays presentational and this
 * stays testable without a DOM.
 */

/**
 * The segments each qualifying session runs, in order. This is also the column
 * list the qualifying table uses, so the two views cannot drift apart. It lives
 * in the shared OpenF1 mapper so the Worker sees the same list.
 */

/** One car on the grid, with everything a plate needs already worked out. */
export interface GridEntry {
  entry: AlphaSessionEntry
  /** One flag per segment: did this car set a time in it? */
  segments: boolean[]
  /** Gap to pole, e.g. "+0.149". Null for the pole itself and for no time. */
  gap: string | null
  /** Published starting-grid slot; null when the car has no place on the grid. */
  slot: number | null
  /**
   * Places moved between the qualifying classification and the grid. Positive
   * means the car dropped (a penalty), negative means it gained.
   */
  delta: number | null
}

export interface GridLayout {
  /**
   * Cars that line up, in grid order. The slot is the array index when there is
   * no published grid; otherwise it is the slot OpenF1 reports, because a car
   * that was excluded moves everyone behind it up a place.
   */
  grid: GridEntry[]
  /** Cars with no place on the grid, ordered by the API's classification. */
  unclassified: GridEntry[]
  /** Segment codes for this session, e.g. `['Q1', 'Q2', 'Q3']`. */
  segments: readonly string[]
  /** True when the order comes from the published grid, not the classification. */
  applied: boolean
}

/**
 * A car that set no time. The API marks it with `NC` and `is_classified: false`;
 * either signal is enough, so a payload carrying only one of them still works.
 */
function isUnclassified(entry: AlphaSessionEntry): boolean {
  if (entry.position_text.toUpperCase() === 'NC') return true
  return entry.is_classified === false
}

/** A real classification place, or null for an unclassified car. */
function qualifiedPosition(entry: AlphaSessionEntry): number | null {
  if (isUnclassified(entry)) return null
  return Number.isFinite(entry.position) ? entry.position : null
}

/** The published grid slot attached by the Worker, when there is one. */
function gridSlot(entry: AlphaSessionEntry): number | null {
  const position = entry.components?.GRID?.position
  return typeof position === 'number' && Number.isFinite(position) && position > 0 ? position : null
}

/** The API's ordering, with anything unnumbered pushed to the back. */
function byPosition(a: AlphaSessionEntry, b: AlphaSessionEntry): number {
  const left = Number.isFinite(a.position) ? a.position : Number.MAX_SAFE_INTEGER
  const right = Number.isFinite(b.position) ? b.position : Number.MAX_SAFE_INTEGER
  return left - right
}

function bySlot(a: GridEntry, b: GridEntry): number {
  const left = a.slot ?? Number.MAX_SAFE_INTEGER
  const right = b.slot ?? Number.MAX_SAFE_INTEGER
  return left - right
}

/** Gap to the pole time, e.g. "+0.149"; null for the pole itself. */
export function gapToPole(entry: AlphaSessionEntry, poleMillis: number | null): string | null {
  const millis = parseSessionTime(entry.time)
  if (millis === null || poleMillis === null || millis <= poleMillis) return null
  return formatGap(millis, poleMillis)
}

/** Which segments a car set a time in, as flags in segment order. */
export function segmentParticipation(
  entry: AlphaSessionEntry,
  segments: readonly string[],
): boolean[] {
  return segments.map((segment) => Boolean(entry.components?.[segment]?.time))
}

/**
 * A qualifying classification, split into the cars that line up and any car
 * that holds no grid slot.
 *
 * The published grid is used whenever at least one row carries one: OpenF1
 * renumbers the slots after exclusions and penalties, and a car that set no
 * qualifying time can still take a place (a pit-lane start, a steward's
 * decision). Without the feed, the classification order is the fallback and
 * every `NC` car sits behind the rows that will actually take the start.
 */
export function gridRows(session: AlphaSessionResults): GridLayout {
  const segments = QUALIFYING_SEGMENTS[session.code] ?? []

  const rows = session.results.map<GridEntry>((entry) => {
    const slot = gridSlot(entry)
    const qualified = qualifiedPosition(entry)
    return {
      entry,
      segments: segmentParticipation(entry, segments),
      gap: null,
      slot,
      delta: slot !== null && qualified !== null ? slot - qualified : null,
    }
  })

  const applied = rows.some((row) => row.slot !== null)
  const ordered = applied
    ? [...rows].sort(bySlot)
    : [...rows].sort((a, b) => byPosition(a.entry, b.entry))

  const onGrid = ordered.filter((row) => (applied ? row.slot !== null : !isUnclassified(row.entry)))
  const offGrid = ordered.filter((row) => (applied ? row.slot === null : isUnclassified(row.entry)))

  // Every gap is measured against the pole car. In grid order the pole may
  // have been demoted, so take the classification leader rather than the first
  // plate.
  const poleMillis = parseSessionTime(
    [...rows]
      .filter((row) => qualifiedPosition(row.entry) !== null)
      .sort((a, b) => byPosition(a.entry, b.entry))[0]?.entry.time,
  )

  return {
    grid: onGrid.map((row) => ({ ...row, gap: gapToPole(row.entry, poleMillis) })),
    unclassified: offGrid,
    segments,
    applied,
  }
}
