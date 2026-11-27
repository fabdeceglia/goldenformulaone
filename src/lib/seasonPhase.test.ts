import { describe, expect, it } from 'vitest'
import type { Race } from '../api/types'
import { reviewSeason, seasonPhase } from './schedule'

function race(round: number, date: string, cancelled = false): Race {
  return {
    season: '2026',
    round: String(round),
    url: '',
    raceName: `Round ${round}`,
    Circuit: {
      circuitId: 'test',
      url: '',
      circuitName: 'Test Circuit',
      Location: { lat: '0', long: '0', locality: 'Test', country: 'Test' },
    },
    date,
    ...(cancelled ? { is_cancelled: true } : {}),
  }
}

// No times on the fixtures: a bare date is the same local day in every zone,
// which is exactly what `eventWindow` compares.
const CALENDAR = [race(1, '2026-03-08'), race(2, '2026-03-15')]

describe('seasonPhase', () => {
  it('is live inside a round window', () => {
    expect(seasonPhase(CALENDAR, '2026-03-08')).toBe('live')
    expect(seasonPhase(CALENDAR, '2026-03-15')).toBe('live')
  })

  it('is upcoming between rounds', () => {
    expect(seasonPhase(CALENDAR, '2026-03-11')).toBe('upcoming')
  })

  it('is review after the last round', () => {
    expect(seasonPhase(CALENDAR, '2026-03-16')).toBe('review')
    expect(seasonPhase(CALENDAR, '2026-12-05')).toBe('review')
  })

  it('is review before the first round', () => {
    expect(seasonPhase(CALENDAR, '2026-01-10')).toBe('review')
  })

  it('does not review an empty calendar', () => {
    expect(seasonPhase([], '2026-12-05')).toBe('upcoming')
  })

  it('ignores a cancelled closing round', () => {
    const calendar = [...CALENDAR, race(3, '2026-03-22', true)]
    expect(seasonPhase(calendar, '2026-03-18')).toBe('review')
    expect(seasonPhase(calendar, '2026-03-22')).toBe('review')
  })

  it('keeps the final weekend live, then reviews the days after', () => {
    // The 2026 Abu Dhabi finale: qualifying 5 Dec, race 6 Dec.
    const finale = [...CALENDAR, { ...race(23, '2026-12-06'), Qualifying: { date: '2026-12-05' } }]
    expect(seasonPhase(finale, '2026-12-05')).toBe('live')
    expect(seasonPhase(finale, '2026-12-06')).toBe('live')
    expect(seasonPhase(finale, '2026-12-10')).toBe('review')
  })
})

describe('reviewSeason', () => {
  it('keeps the calendar season once its first round has passed', () => {
    expect(reviewSeason(CALENDAR, '2026', '2026-12-05')).toBe('2026')
  })

  it('summarises the previous year when the calendar has rolled over', () => {
    const next = [race(1, '2027-03-14')]
    expect(reviewSeason(next, '2027', '2026-12-05')).toBe('2026')
  })

  it('keeps the current year once the next calendar is running', () => {
    const next = [race(1, '2027-03-14')]
    expect(reviewSeason(next, '2027', '2027-03-14')).toBe('2027')
  })

  it('leaves an empty calendar alone', () => {
    expect(reviewSeason([], '2027', '2026-12-05')).toBe('2027')
  })
})
