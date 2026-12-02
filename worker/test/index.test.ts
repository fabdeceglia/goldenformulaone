import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index'
import { keys } from '../src/cache'
import type { Env } from '../src/config'
import type { OpenF1SessionRow } from '../src/sources/openf1'
import { FakeKV, makeCached, makeRace, makeSessionResults } from './fixtures'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeEnv(kv: FakeKV): Env {
  return {
    RESULTS: kv as unknown as KVNamespace,
    JOLPICA_BASE: 'https://jolpica.test',
    OPENF1_BASE: 'https://openf1.test',
  }
}

/** Seed the metadata the scheduled handler reads before touching a session. */
function seedMetadata(kv: FakeKV, now: number, race = makeRace()): void {
  const sessions: OpenF1SessionRow[] = [
    { session_key: 101, session_name: 'Practice 1', date_start: '2026-10-23T17:30:00Z' },
  ]

  kv.seed(keys.calendar('2026'), { savedAt: now, data: [race] })
  kv.seed(keys.rounds('2026'), { savedAt: now, data: { '18': 'round_test' } })
  kv.seed(keys.drivers('2026'), { savedAt: now, data: 2 })
  kv.seed(keys.openf1Sessions('2026'), { savedAt: now, data: sessions })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('results endpoint', () => {
  it('serves a fresh cached result without touching upstream metadata', async () => {
    const kv = new FakeKV()
    const now = Date.now()
    kv.seed(
      keys.result('2026', '18', 'FP1'),
      makeCached({
        state: 'final',
        complete: true,
        checkedAt: new Date(now).toISOString(),
        recheckAt: new Date(now + 60 * 60_000).toISOString(),
      }),
    )

    const fetchSpy = vi.fn(() => Promise.resolve(json([])))
    vi.stubGlobal('fetch', fetchSpy)

    const response = await worker.fetch(
      new Request('https://worker.test/api/results/2026/18/FP1'),
      makeEnv(kv),
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as { state: string; source: string }
    expect(body.state).toBe('final')
    expect(body.source).toBe('jolpica')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('revalidates a pending result once its error retry is due', async () => {
    const kv = new FakeKV()
    const now = Date.now()
    seedMetadata(kv, now)

    const checkedAt = new Date(now - 20 * 60_000).toISOString()
    const retryAt = new Date(now - 10 * 60_000).toISOString()
    kv.seed(
      keys.result('2026', '18', 'FP1'),
      makeCached({
        state: 'pending',
        source: null,
        complete: false,
        session: null,
        checkedAt,
        fetchedAt: checkedAt,
        nextAttemptAt: retryAt,
        recheckAt: null,
        sources: {
          jolpica: {
            state: 'error',
            count: 0,
            complete: false,
            checkedAt,
            error: 'HTTP 429',
            retryAt,
          },
          openf1: { state: 'empty', count: 0, complete: false, checkedAt },
        },
      }),
    )

    vi.stubGlobal(
      'fetch',
      vi.fn((input: unknown) =>
        Promise.resolve(
          String(input).includes('/f1/alpha/results/') ? json(makeSessionResults('FP1')) : json([]),
        ),
      ),
    )

    let background: Promise<unknown> = Promise.resolve()
    const response = await worker.fetch(
      new Request('https://worker.test/api/results/2026/18/FP1'),
      makeEnv(kv),
      {
        waitUntil: (promise: Promise<unknown>) => {
          background = promise
        },
      } as unknown as ExecutionContext,
    )

    expect(response.status).toBe(200)
    expect(((await response.json()) as { state: string }).state).toBe('pending')

    await background

    const stored = (await kv.get(keys.result('2026', '18', 'FP1'), { type: 'json' })) as {
      state: string
    }
    expect(stored.state).toBe('final')
  })

  it('keeps serving a provisional result inside the stale window', async () => {
    const kv = new FakeKV()
    const now = Date.now()
    kv.seed(
      keys.result('2026', '18', 'FP1'),
      makeCached({
        state: 'provisional',
        complete: true,
        checkedAt: new Date(now - 60_000).toISOString(),
        nextAttemptAt: new Date(now + 5 * 60_000).toISOString(),
      }),
    )

    const fetchSpy = vi.fn(() => Promise.resolve(json([])))
    vi.stubGlobal('fetch', fetchSpy)

    const response = await worker.fetch(
      new Request('https://worker.test/api/results/2026/18/FP1'),
      makeEnv(kv),
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )

    expect(((await response.json()) as { state: string }).state).toBe('provisional')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('scheduled handler', () => {
  it('refreshes a finished session and records a heartbeat', async () => {
    const kv = new FakeKV()
    // Twenty minutes after FP1's estimated end, still inside the 24h poll window.
    const now = Date.parse('2026-10-23T18:50:00Z')
    seedMetadata(kv, now)

    vi.stubGlobal(
      'fetch',
      vi.fn((input: unknown) =>
        Promise.resolve(
          String(input).includes('/f1/alpha/results/') ? json(makeSessionResults('FP1')) : json([]),
        ),
      ),
    )

    await worker.scheduled(
      { scheduledTime: now, cron: '*/2 * * * *', noRetry: () => undefined },
      makeEnv(kv),
      {} as ExecutionContext,
    )

    const stored = (await kv.get(keys.result('2026', '18', 'FP1'), { type: 'json' })) as {
      state: string
    }
    expect(stored.state).toBe('final')

    const status = (await kv.get(keys.status, { type: 'json' })) as {
      data: { lastRunAt: string; sessions: Array<{ code: string }> }
    }
    expect(status.data.lastRunAt).toBe(new Date(now).toISOString())
    expect(status.data.sessions.map((session) => session.code)).toContain('FP1')
  })

  it('does not refresh standings for a provisional session', async () => {
    const kv = new FakeKV()
    const now = Date.parse('2026-10-23T18:50:00Z')
    seedMetadata(kv, now)
    // Two rows would already be "complete" for a two-driver season, so raise the
    // expected count to keep this table genuinely provisional.
    kv.seed(keys.drivers('2026'), { savedAt: now, data: 20 })

    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((input: unknown) => {
        const url = String(input)
        urls.push(url)
        // One of the two expected drivers: ready but not complete, so the
        // session stays provisional instead of being classified.
        return Promise.resolve(
          url.includes('/f1/alpha/results/') ? json(makeSessionResults('FP1', 1)) : json([]),
        )
      }),
    )

    await worker.scheduled(
      { scheduledTime: now, cron: '*/2 * * * *', noRetry: () => undefined },
      makeEnv(kv),
      {} as ExecutionContext,
    )

    expect(urls.some((url) => url.includes('driverstandings'))).toBe(false)
    expect(kv.store.has(keys.standings('2026', 'drivers'))).toBe(false)
  })

  it('leaves a final result alone until its recheck is due', async () => {
    const kv = new FakeKV()
    const now = Date.parse('2026-10-23T19:00:00Z')
    seedMetadata(kv, now)

    // A final result checked a moment ago, with a recheck an hour away.
    const checkedAt = new Date(now - 60_000).toISOString()
    kv.seed(keys.result('2026', '18', 'FP1'), {
      v: 2,
      revision: 3,
      season: '2026',
      round: '18',
      code: 'FP1',
      state: 'final',
      source: 'jolpica',
      complete: true,
      session: makeSessionResults('FP1'),
      fetchedAt: checkedAt,
      checkedAt,
      nextAttemptAt: null,
      recheckAt: new Date(now + 60 * 60_000).toISOString(),
      sources: {
        jolpica: { state: 'ready', count: 2, complete: true, checkedAt },
        openf1: { state: 'empty', count: 0, complete: false, checkedAt },
      },
    })

    const fetchSpy = vi.fn(() => Promise.resolve(json([])))
    vi.stubGlobal('fetch', fetchSpy)

    await worker.scheduled(
      { scheduledTime: now, cron: '*/2 * * * *', noRetry: () => undefined },
      makeEnv(kv),
      {} as ExecutionContext,
    )

    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('status heartbeat', () => {
  const STORED = {
    season: '2026',
    round: '17',
    code: 'R',
    state: 'final' as const,
    source: 'jolpica' as const,
    checkedAt: '2026-10-23T16:00:00.000Z',
  }

  it('keeps the session list across a tick that has nothing due', async () => {
    const kv = new FakeKV()
    const now = Date.parse('2026-10-23T19:00:00Z')
    seedMetadata(kv, now)

    // FP1 is final with a recheck an hour away, so this tick has no work.
    kv.seed(
      keys.result('2026', '18', 'FP1'),
      makeCached({
        state: 'final',
        complete: true,
        checkedAt: new Date(now - 60_000).toISOString(),
        recheckAt: new Date(now + 60 * 60_000).toISOString(),
      }),
    )
    kv.seed(keys.status, {
      savedAt: now - 20 * 60_000,
      data: {
        lastRunAt: new Date(now - 20 * 60_000).toISOString(),
        lastError: null,
        sessions: [STORED],
      },
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json([]))),
    )

    await worker.scheduled(
      { scheduledTime: now, cron: '*/2 * * * *', noRetry: () => undefined },
      makeEnv(kv),
      {} as ExecutionContext,
    )

    const status = (await kv.get(keys.status, { type: 'json' })) as {
      data: { lastRunAt: string; sessions: Array<{ code: string }> }
    }
    expect(status.data.lastRunAt).toBe(new Date(now).toISOString())
    expect(status.data.sessions.map((session) => session.code)).toContain('R')
  })

  it('skips the heartbeat write inside the ten-minute window', async () => {
    const kv = new FakeKV()
    const now = Date.parse('2026-10-23T19:00:00Z')
    seedMetadata(kv, now)

    kv.seed(
      keys.result('2026', '18', 'FP1'),
      makeCached({
        state: 'final',
        complete: true,
        checkedAt: new Date(now - 60_000).toISOString(),
        recheckAt: new Date(now + 60 * 60_000).toISOString(),
      }),
    )
    kv.seed(keys.status, {
      savedAt: now - 5 * 60_000,
      data: {
        lastRunAt: new Date(now - 5 * 60_000).toISOString(),
        lastError: null,
        sessions: [STORED],
      },
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json([]))),
    )

    await worker.scheduled(
      { scheduledTime: now, cron: '*/2 * * * *', noRetry: () => undefined },
      makeEnv(kv),
      {} as ExecutionContext,
    )

    expect(kv.puts).toBe(0)
  })
})

describe('standings endpoint', () => {
  it('serves cached standings and marks them as stale when upstream fails', async () => {
    const kv = new FakeKV()
    const now = Date.now()
    const payload = {
      MRData: {
        StandingsTable: {
          season: '2026',
          round: '21',
          StandingsLists: [
            {
              DriverStandings: [
                {
                  position: '1',
                  positionText: '1',
                  points: '402',
                  wins: '9',
                  Driver: {
                    driverId: 'antonelli',
                    permanentNumber: '12',
                    code: 'ANT',
                    url: 'https://en.wikipedia.org/wiki/Andrea_Kimi_Antonelli',
                    givenName: 'Andrea Kimi',
                    familyName: 'Antonelli',
                    dateOfBirth: '2006-08-25',
                    nationality: 'Italian',
                  },
                  Constructors: [
                    {
                      constructorId: 'mercedes',
                      url: 'https://en.wikipedia.org/wiki/Mercedes-Benz_in_Formula_One',
                      name: 'Mercedes',
                      nationality: 'German',
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    }
    // Cache is older than STANDINGS_TTL_MS (5 min) so loadStandings will try upstream
    kv.seed(keys.standings('2026', 'drivers'), { savedAt: now - 10 * 60_000, data: payload })

    // Upstream is down; the cached copy should be served with stale=true
    const fetchSpy = vi.fn(() => Promise.reject(new Error('502')))
    vi.stubGlobal('fetch', fetchSpy)

    const response = await worker.fetch(
      new Request('https://worker.test/api/standings/2026/drivers'),
      makeEnv(kv),
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )

    expect(response.status).toBe(200)
    const body = (await response.json()) as typeof payload
    expect(body.MRData.StandingsTable.StandingsLists[0].DriverStandings[0].Driver.driverId).toBe(
      'antonelli',
    )
    expect(response.headers.get('x-standings-stale')).toBe('1')
    expect(fetchSpy).toHaveBeenCalled()
  })

  it('returns 502 when there is no cached data and upstream fails', async () => {
    const kv = new FakeKV()
    const fetchSpy = vi.fn(() => Promise.reject(new Error('502')))
    vi.stubGlobal('fetch', fetchSpy)

    const response = await worker.fetch(
      new Request('https://worker.test/api/standings/2026/drivers'),
      makeEnv(kv),
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )

    expect(response.status).toBe(502)
    const body = (await response.json()) as { error: string }
    expect(body.error).toBe('Standings are unavailable')
  })

  it('validates season parameter', async () => {
    const kv = new FakeKV()
    const response = await worker.fetch(
      new Request('https://worker.test/api/standings/not-a-year/drivers'),
      makeEnv(kv),
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )
    expect(response.status).toBe(400)
    const body = (await response.json()) as { error: string }
    expect(body.error).toBe('Invalid season')
  })

  it('validates table parameter', async () => {
    const kv = new FakeKV()
    const response = await worker.fetch(
      new Request('https://worker.test/api/standings/2026/invalid'),
      makeEnv(kv),
      { waitUntil: () => undefined } as unknown as ExecutionContext,
    )
    expect(response.status).toBe(400)
    const body = (await response.json()) as { error: string }
    expect(body.error).toBe('Invalid table')
  })
})

describe('standings cron refresh', () => {
  it('writes both tables to KV when upstream succeeds', async () => {
    const kv = new FakeKV()
    const now = Date.now()
    const payload = {
      MRData: {
        StandingsTable: {
          season: '2026',
          round: '21',
          StandingsLists: [{ DriverStandings: [] }],
        },
      },
    }
    const fetchSpy = vi.fn(() => Promise.resolve(json(payload)))
    vi.stubGlobal('fetch', fetchSpy)

    const { refreshStandingsCron } = await import('../src/standings')
    const env = makeEnv(kv)
    const updated = await refreshStandingsCron(env, '2026', now)

    expect(updated).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(kv.store.has('meta:standings:2026:drivers')).toBe(true)
    expect(kv.store.has('meta:standings:2026:constructors')).toBe(true)
  })

  it('does not rewrite tables that did not change', async () => {
    const kv = new FakeKV()
    const now = Date.now()
    const payload = {
      MRData: {
        StandingsTable: {
          season: '2026',
          round: '21',
          StandingsLists: [{ DriverStandings: [] }],
        },
      },
    }
    kv.seed(keys.standings('2026', 'drivers'), { savedAt: now - 10 * 60_000, data: payload })
    kv.seed(keys.standings('2026', 'constructors'), { savedAt: now - 10 * 60_000, data: payload })

    const fetchSpy = vi.fn(() => Promise.resolve(json(payload)))
    vi.stubGlobal('fetch', fetchSpy)

    const { refreshStandingsCron } = await import('../src/standings')
    const updated = await refreshStandingsCron(makeEnv(kv), '2026', now)

    expect(updated).toBe(false)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(kv.puts).toBe(0)
  })

  it('returns false when both upstream calls fail', async () => {
    const kv = new FakeKV()
    const now = Date.now()
    const fetchSpy = vi.fn(() => Promise.reject(new Error('502')))
    vi.stubGlobal('fetch', fetchSpy)

    const { refreshStandingsCron } = await import('../src/standings')
    const env = makeEnv(kv)
    const updated = await refreshStandingsCron(env, '2026', now)

    expect(updated).toBe(false)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(kv.store.has('meta:standings:2026:drivers')).toBe(false)
  })
})
