import type { Race, SessionCode } from '../api/types'
import type { FeaturedEvent, SeasonPhase } from '../lib/schedule'
import { Empty } from './Feedback'
import { FeaturedEventPanel } from './FeaturedEvent'
import { NewsPanel } from './NewsPanel'
import { SeasonReview } from './SeasonReview'

/** How many headlines the home screen shows before the section takes over. */
const HOME_NEWS = 5

interface HomeProps {
  season: string
  featured: FeaturedEvent | null
  phase: SeasonPhase
  /** The year the review summarises, which may be the previous season. */
  reviewYear: string
  /** Rounds in the reviewed season, when its calendar is still loaded. */
  reviewRounds: number | null
  /** The reviewed season's final round, when its calendar is still loaded. */
  finalRound: string | null
  onOpenNews: () => void
  onShowCircuitInfo: (race: Race) => void
  onOpenSession: (round: string, session: SessionCode) => void
  onOpenFinalRace: (round: string) => void
}

export function Home({
  season,
  featured,
  phase,
  reviewYear,
  reviewRounds,
  finalRound,
  onOpenNews,
  onShowCircuitInfo,
  onOpenSession,
  onOpenFinalRace,
}: HomeProps) {
  return (
    <div className="home">
      {phase === 'review' ? (
        <SeasonReview
          season={reviewYear}
          rounds={reviewRounds}
          finalRound={finalRound}
          onOpenFinalRace={onOpenFinalRace}
        />
      ) : featured ? (
        <FeaturedEventPanel
          featured={featured}
          onOpenCircuitInfo={() => onShowCircuitInfo(featured.race)}
          onOpenSession={(session) => onOpenSession(featured.race.round, session)}
        />
      ) : (
        <Empty message={`No events found for the ${season} season.`} />
      )}
      <NewsPanel variant="home" limit={HOME_NEWS} onMore={onOpenNews} />
    </div>
  )
}
