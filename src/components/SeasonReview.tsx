import { useState } from 'react'
import { api } from '../api/client'
import { readableInk, teamColor } from '../api/teams'
import { useFetch } from '../hooks/useFetch'
import { driverName, formatDate } from '../lib/format'
import { reviewHeadline } from '../lib/seasonReview'
import { ConstructorCompareDialog } from './ConstructorCompareDialog'
import { DriverCompareDialog } from './DriverCompareDialog'
import { Empty, ErrorState, Loading } from './Feedback'

/**
 * The next event after the season. Static until the pre-season testing hero
 * lands; see `docs/off-season-hero-plan.md` §9.
 */
const NEXT_EVENT = { label: 'Pre-season testing', circuit: 'Bahrain', date: '2027-02-24' }

interface SeasonReviewProps {
  /** The year being summarised, which may be the previous calendar year. */
  season: string
  /** Rounds in the season, when the calendar still belongs to it. */
  rounds: number | null
  /** The final round's number, when the calendar still belongs to it. */
  finalRound: string | null
  onOpenFinalRace: (round: string) => void
}

/**
 * The landing hero once the season is over: the champions, the top three on
 * each side of the table and the way into the comparison views. Two standings
 * calls, no per-entity stats — the whole off-season landing page.
 */
export function SeasonReview({ season, rounds, finalRound, onOpenFinalRace }: SeasonReviewProps) {
  const [compare, setCompare] = useState<'drivers' | 'constructors' | null>(null)
  const drivers = useFetch((signal) => api.driverStandings(season, signal), [season])
  const constructors = useFetch((signal) => api.constructorStandings(season, signal), [season])

  const driverList = drivers.data?.MRData.StandingsTable.StandingsLists[0]?.DriverStandings ?? []
  const constructorList =
    constructors.data?.MRData.StandingsTable.StandingsLists[0]?.ConstructorStandings ?? []
  const standingsRound = roundNumber(drivers.data?.MRData.StandingsTable.StandingsLists[0]?.round)

  const leader = driverList[0]
  const runnerUp = driverList[1]
  const headline = reviewHeadline({
    season,
    rounds,
    standingsRound,
    championName: leader ? driverName(leader.Driver) : null,
    winners:
      driverList.length === 0 ? null : driverList.filter((row) => Number(row.wins) > 0).length,
    margin: leader && runnerUp ? pointsMargin(leader.points, runnerUp.points) : null,
  })

  return (
    <section className="hero hero--review" aria-labelledby="season-review-title">
      <div className="hero__review-head">
        <div className="hero__top">
          <span className="pill pill--final">Season complete</span>
          {headline.meta && <span className="hero__countdown">{headline.meta}</span>}
        </div>

        <h2 className="hero__title" id="season-review-title">
          {headline.title}
        </h2>
      </div>

      <div className="hero__main">
        <div className="hero__podium">
          <h3 className="hero__schedule-title">Drivers</h3>
          {drivers.loading && !drivers.data ? (
            <Loading message="Loading the final standings…" />
          ) : drivers.error ? (
            <ErrorState message={drivers.error} onRetry={drivers.reload} />
          ) : driverList.length === 0 ? (
            <Empty message={`No ${season} driver standings are available.`} />
          ) : (
            <Podium
              className="podium--drivers"
              entries={driverList.slice(0, 3).map((standing) => {
                const color = teamColor(standing.Constructors[0]?.constructorId)
                return {
                  key: standing.Driver.driverId,
                  position: standing.position,
                  color,
                  code: standing.Driver.code ?? standing.Driver.permanentNumber ?? '—',
                  name: driverName(standing.Driver),
                  detail: standing.Constructors[0]?.name ?? '—',
                  points: standing.points,
                  wins: standing.wins,
                }
              })}
            />
          )}
        </div>

        <div className="hero__actions">
          <button
            type="button"
            className="button"
            disabled={driverList.length === 0}
            aria-haspopup="dialog"
            onClick={() => setCompare('drivers')}
          >
            Compare drivers
          </button>
          <button
            type="button"
            className="button button--ghost"
            disabled={constructorList.length === 0}
            aria-haspopup="dialog"
            onClick={() => setCompare('constructors')}
          >
            Compare teams
          </button>
          {finalRound && (
            <button
              type="button"
              className="button button--ghost"
              onClick={() => onOpenFinalRace(finalRound)}
            >
              Final race
            </button>
          )}
        </div>

        <p className="hero__meta hero__meta--muted hero__next">
          Next: {NEXT_EVENT.label} · {NEXT_EVENT.circuit} · {formatDate(NEXT_EVENT.date)}
        </p>
      </div>

      <div className="hero__schedule">
        <h3 className="hero__schedule-title">Constructors</h3>
        {constructors.loading && !constructors.data ? (
          <Loading message="Loading the final constructors' table…" />
        ) : constructors.error ? (
          <ErrorState message={constructors.error} onRetry={constructors.reload} />
        ) : constructorList.length === 0 ? (
          <Empty message={`No ${season} constructor standings are available.`} />
        ) : (
          <Podium
            className="podium--teams"
            entries={constructorList.slice(0, 3).map((standing) => ({
              key: standing.Constructor.constructorId,
              position: standing.position,
              color: teamColor(standing.Constructor.constructorId),
              name: standing.Constructor.name,
              detail: standing.Constructor.nationality,
              points: standing.points,
              wins: standing.wins,
            }))}
          />
        )}
      </div>

      {compare === 'drivers' && driverList.length > 0 && (
        <DriverCompareDialog
          season={season}
          standings={driverList}
          initial={driverList.slice(0, 3).map((standing) => standing.Driver.driverId)}
          onClose={() => setCompare(null)}
        />
      )}

      {compare === 'constructors' && constructorList.length > 0 && (
        <ConstructorCompareDialog
          season={season}
          standings={constructorList}
          initial={constructorList
            .slice(0, 3)
            .map((standing) => standing.Constructor.constructorId)}
          onClose={() => setCompare(null)}
        />
      )}
    </section>
  )
}

/** The review's one-line counterpart on the other five sections. */
export function SeasonReviewBar({ season, onOpen }: { season: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="event-bar event-bar--review"
      onClick={onOpen}
      aria-label={`${season} season review. Return to The Pit Wall.`}
    >
      <span className="pill pill--final">Season complete</span>
      <span className="event-bar__name">{season} season review</span>
      <span className="event-bar__meta">Champions, standings and the final race</span>
      <span className="event-bar__chevron" aria-hidden="true">
        ›
      </span>
    </button>
  )
}

interface PodiumEntry {
  key: string
  position: string
  color: string
  /** The driver's code chip; constructors have none. */
  code?: string
  name: string
  /** A muted second line, used for the driver's team. */
  detail?: string
  points: string
  wins: string
}

function Podium({ className, entries }: { className: string; entries: PodiumEntry[] }) {
  return (
    <ol className={`podium ${className}`}>
      {entries.map((entry) => (
        <li
          key={entry.key}
          className={`podium__row${entry.position === '1' ? ' podium__row--champion' : ''}`}
        >
          <span className="podium__pos">{entry.position}</span>
          <span
            className="podium__bar"
            style={{ backgroundColor: entry.color }}
            aria-hidden="true"
          />
          {entry.code !== undefined && (
            <span
              className="podium__code"
              style={{ backgroundColor: entry.color, color: readableInk(entry.color) }}
            >
              {entry.code}
            </span>
          )}
          <span className="podium__who">
            <span className="podium__name">{entry.name}</span>
            {entry.detail && <span className="podium__team">{entry.detail}</span>}
          </span>
          <span className="podium__points">
            {entry.points}
            <span className="podium__unit"> pts</span>
          </span>
          <span className="podium__wins">{winsLabel(entry.wins)}</span>
        </li>
      ))}
    </ol>
  )
}

function winsLabel(wins: string): string {
  return wins === '1' ? '1 win' : `${wins} wins`
}

/** Points gap between the top two, or null when either value is not numeric. */
function pointsMargin(leader: string, runnerUp: string): number | null {
  const top = Number(leader)
  const next = Number(runnerUp)
  if (!Number.isFinite(top) || !Number.isFinite(next)) return null
  return Math.max(0, top - next)
}

function roundNumber(value: string | undefined): number | null {
  if (!value) return null
  const parsed = Number(value)
  return Number.isInteger(parsed) ? parsed : null
}
