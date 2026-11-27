import { describe, expect, it } from 'vitest'
import { reviewHeadline } from './seasonReview'

describe('reviewHeadline', () => {
  it('names the champion and the free stats when the table is complete', () => {
    expect(
      reviewHeadline({
        season: '2026',
        rounds: 24,
        standingsRound: 24,
        championName: 'Max Verstappen',
        winners: 6,
        margin: 42,
      }),
    ).toEqual({
      title: "Max Verstappen · 2026 Drivers' Champion",
      meta: '24 rounds · 6 winners · 42 pts margin',
      complete: true,
    })
  })

  it('stays neutral when the standings lag the last race', () => {
    expect(
      reviewHeadline({
        season: '2026',
        rounds: 24,
        standingsRound: 22,
        championName: 'Max Verstappen',
        winners: 6,
        margin: 42,
      }),
    ).toEqual({
      title: '2026 season complete',
      meta: '24 rounds · standings after round 22',
      complete: false,
    })
  })

  it('drops the round count when the calendar belongs to another season', () => {
    expect(
      reviewHeadline({
        season: '2026',
        rounds: null,
        standingsRound: 24,
        championName: 'Max Verstappen',
        winners: 6,
        margin: 42,
      }),
    ).toEqual({
      title: '2026 season complete',
      meta: 'standings after round 24',
      complete: false,
    })
  })

  it('says only that the season is complete before anything has loaded', () => {
    expect(
      reviewHeadline({
        season: '2026',
        rounds: 24,
        standingsRound: null,
        championName: null,
        winners: null,
        margin: null,
      }),
    ).toEqual({
      title: '2026 season complete',
      meta: '24 rounds',
      complete: false,
    })
  })

  it('pluralises the single-round case', () => {
    expect(
      reviewHeadline({
        season: '1950',
        rounds: 1,
        standingsRound: 1,
        championName: 'Giuseppe Farina',
        winners: 1,
        margin: 3,
      }),
    ).toEqual({
      title: "Giuseppe Farina · 1950 Drivers' Champion",
      meta: '1 round · 1 winner · 3 pts margin',
      complete: true,
    })
  })
})
