import type { AlphaSessionResults } from '../api/types'
import { readableInk, teamColor } from '../api/teams'
import { gridRows } from '../lib/grid'
import type { GridEntry } from '../lib/grid'

/**
 * Qualifying as a starting grid: the classification in two staggered columns,
 * the way the cars line up. Purely presentational — every value comes from the
 * session payload the table already renders, so nothing new is fetched.
 *
 * When the Worker has attached OpenF1's published grid, the plates are in grid
 * order and each car that moved from its qualifying place carries the net
 * change, which is what a grid penalty looks like from the outside. Without
 * that feed the classification order is the fallback.
 *
 * The two columns are not two lists. The classification stays in one ordered
 * list, in grid order, and CSS drops every second plate half a row, so the
 * reading order is the grid order. A phone keeps both columns but gives the
 * plate a second line — the team and the timing move under the name — because a
 * desktop plate is too wide to halve; see `.plate` in index.css.
 */
export function StartingGridView({ session }: { session: AlphaSessionResults }) {
  const { grid, unclassified, segments, applied } = gridRows(session)

  return (
    <div className="grid-view">
      {applied && (
        <p className="grid__note">
          Starting grid after penalties — a red badge is a place lost from qualifying, green a place
          gained.
        </p>
      )}

      <ol className="grid grid--start" role="list" aria-label={`${session.title} starting grid`}>
        {grid.map((row, index) => (
          <Plate
            key={row.entry.driver.id}
            row={row}
            slot={row.slot ?? index + 1}
            segments={segments}
            pole={index === 0}
          />
        ))}
      </ol>

      {unclassified.length > 0 && (
        <section className="grid__out" aria-labelledby="grid-out-title">
          <h3 className="grid__out-title" id="grid-out-title">
            Not on the grid
          </h3>
          <ul className="grid grid--out" role="list">
            {unclassified.map((row) => (
              <Plate key={row.entry.driver.id} row={row} segments={segments} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

interface PlateProps {
  row: GridEntry
  segments: readonly string[]
  /** Grid slot. A car that holds none prints a dash instead. */
  slot?: number
  /** The car at the front of the grid gets the heavier plate. */
  pole?: boolean
}

function Plate({ row, segments, slot, pole = false }: PlateProps) {
  const { entry, gap, delta } = row
  const { driver, team } = entry

  // The badge is the car number — the livery mark the game puts on the plate.
  // The slot beside it carries the order, which is what a grid is really about.
  const number = entry.car_number ?? slot
  const background = team?.primary_color?.trim() || teamColor(undefined)
  const missed = segments.filter((_, index) => !row.segments[index])

  // Every plate but the pole-sitter's is measured against the pole, so the pole
  // plate shows the time itself: a gap of zero would say nothing. A demoted
  // pole-sitter keeps the time even though it is no longer at the front.
  const poleTime = entry.position === 1
  const reference = poleTime ? entry.time : gap
  const noTime = !reference && entry.position_text.toUpperCase() === 'NC'

  return (
    <li className={`plate${pole ? ' plate--pole' : ''}`}>
      <span className="plate__slot">{slot ? `P${slot}` : '—'}</span>
      <span
        className="plate__badge"
        style={{ backgroundColor: background, color: readableInk(background) }}
        aria-hidden="true"
      >
        {number}
      </span>
      <span className="plate__name">
        <span className="plate__given">{driver.given_name} </span>
        {driver.family_name}
      </span>
      <span className="plate__meta">
        <span className="plate__team">{team?.name ?? '—'}</span>
        <span className="plate__detail">
          {segments.length > 0 && (
            <span className="plate__dots" aria-hidden="true">
              {row.segments.map((set, index) => (
                <i key={segments[index]} className={`plate__dot${set ? ' is-set' : ''}`} />
              ))}
            </span>
          )}
          {delta !== null && delta !== 0 && (
            <Move delta={delta} qualified={entry.position} slot={slot} />
          )}
          {missed.length > 0 && <span className="sr-only">No time in {missed.join(', ')}</span>}
          {reference && (
            <span className={`plate__gap${poleTime ? ' plate__gap--pole' : ''}`}>{reference}</span>
          )}
          {noTime && <span className="plate__gap">NC</span>}
        </span>
      </span>
    </li>
  )
}

/**
 * Net movement between the qualifying classification and the grid. A drop is a
 * positive `delta`, because the grid slot number is larger; it is shown as a
 * minus so the badge reads as places lost.
 */
function Move({ delta, qualified, slot }: { delta: number; qualified: number; slot?: number }) {
  const dropped = delta > 0
  const places = Math.abs(delta)
  const from = `P${qualified}`
  const to = slot ? `P${slot}` : `P${qualified + delta}`

  return (
    <>
      <span
        className={`plate__move${dropped ? ' is-drop' : ' is-gain'}`}
        aria-hidden="true"
        title={`${dropped ? 'Dropped' : 'Gained'} ${places} ${
          places === 1 ? 'place' : 'places'
        }: qualified ${from}, starts ${to}`}
      >
        {dropped ? `−${places}` : `+${places}`}
      </span>
      <span className="sr-only">
        {dropped ? 'Dropped' : 'Gained'} {places} {places === 1 ? 'place' : 'places'} from
        qualifying, {from} to {to}.
      </span>
    </>
  )
}
