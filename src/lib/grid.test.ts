import { describe, expect, it } from 'vitest'
import type { AlphaSessionEntry, AlphaSessionResults } from '../api/types'
import { gridRows } from './grid'

function entry(
  car: number,
  position: number | null,
  time: string | undefined,
  grid?: number,
): AlphaSessionEntry {
  return {
    driver: {
      id: String(car),
      given_name: `Driver${car}`,
      family_name: 'Test',
      permanent_car_number: car,
    },
    team: { id: 'team', name: 'Team' },
    position: position ?? Number.MAX_SAFE_INTEGER,
    position_text: position === null ? 'NC' : String(position),
    time,
    is_classified: position !== null,
    car_number: car,
    components: {
      ...(time ? { Q3: { key: 'Q3', name: 'Qualifying 3', time } } : {}),
      ...(grid !== undefined
        ? { GRID: { key: 'GRID', name: 'Grid Position', position: grid } }
        : {}),
    },
  }
}

function session(results: AlphaSessionEntry[]): AlphaSessionResults {
  return {
    code: 'Q',
    title: 'Qualifying',
    timestamp: '2026-10-24T21:00:00Z',
    round: { id: 'round', number: 18, name: 'Test Grand Prix' },
    results,
  }
}

describe('gridRows', () => {
  it('falls back to the classification order when no grid was published', () => {
    const layout = gridRows(
      session([entry(1, 1, '1:15.000'), entry(2, 2, '1:15.100'), entry(3, null, undefined)]),
    )

    expect(layout.applied).toBe(false)
    expect(layout.grid.map((row) => row.entry.car_number)).toEqual([1, 2])
    expect(layout.unclassified.map((row) => row.entry.car_number)).toEqual([3])
    expect(layout.grid.map((row) => row.slot)).toEqual([null, null])
    expect(layout.grid.map((row) => row.delta)).toEqual([null, null])
  })

  it('orders by the published grid and reports the net movement', () => {
    const layout = gridRows(
      session([
        entry(1, 1, '1:15.000', 1),
        entry(2, 2, '1:15.100', 4),
        entry(4, 4, '1:15.300', 2),
        entry(3, null, undefined, 3),
      ]),
    )

    expect(layout.applied).toBe(true)
    expect(layout.grid.map((row) => row.entry.car_number)).toEqual([1, 4, 3, 2])
    expect(layout.grid.map((row) => row.slot)).toEqual([1, 2, 3, 4])
    expect(layout.grid.map((row) => row.delta)).toEqual([0, -2, null, 2])
    expect(layout.unclassified).toEqual([])
  })

  it('keeps a classified car off the grid when it holds no published slot', () => {
    const layout = gridRows(
      session([entry(1, 1, '1:15.000', 1), entry(2, 2, '1:15.100', 2), entry(3, 3, '1:15.200')]),
    )

    expect(layout.grid.map((row) => row.entry.car_number)).toEqual([1, 2])
    expect(layout.unclassified.map((row) => row.entry.car_number)).toEqual([3])
  })

  it('measures the gap against the classification leader, not the first plate', () => {
    const layout = gridRows(
      session([entry(1, 1, '1:15.000', 3), entry(2, 2, '1:15.100', 1), entry(3, 3, '1:15.500', 2)]),
    )

    expect(layout.grid.map((row) => row.entry.car_number)).toEqual([2, 3, 1])
    expect(layout.grid.map((row) => row.gap)).toEqual(['+0.100', '+0.500', null])
  })
})
