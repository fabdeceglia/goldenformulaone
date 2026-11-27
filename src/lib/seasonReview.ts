export interface ReviewHeadlineInput {
  /** The year being summarised, not necessarily jolpica's "current" season. */
  season: string
  /** Rounds in the season, when the calendar still belongs to it. */
  rounds: number | null
  /** The round the standings are "after". */
  standingsRound: number | null
  /** The standings leader's name, only used when the table is complete. */
  championName: string | null
  /** Distinct race winners, counted from the standings rows. */
  winners: number | null
  /** P1–P2 points gap, only meaningful on a complete table. */
  margin: number | null
}

export interface ReviewHeadline {
  title: string
  meta: string
  /** Whether the standings cover the whole season. */
  complete: boolean
}

/**
 * The review hero's copy. A champion is only named when the standings cover
 * every round: stale data must not be dressed up as a final table, and the
 * repo has no clinch helper to decide a title from a points gap.
 */
export function reviewHeadline(input: ReviewHeadlineInput): ReviewHeadline {
  const { season, rounds, standingsRound, championName, winners, margin } = input
  const complete = rounds !== null && standingsRound === rounds

  const title =
    complete && championName
      ? `${championName} · ${season} Drivers' Champion`
      : `${season} season complete`

  const parts: string[] = []
  if (rounds !== null) parts.push(`${rounds} ${rounds === 1 ? 'round' : 'rounds'}`)

  if (complete) {
    if (winners !== null) parts.push(`${winners} ${winners === 1 ? 'winner' : 'winners'}`)
    if (margin !== null) parts.push(`${margin} pts margin`)
  } else if (standingsRound !== null) {
    parts.push(`standings after round ${standingsRound}`)
  }

  return { title, meta: parts.join(' · '), complete }
}
