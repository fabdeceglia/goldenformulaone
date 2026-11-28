import { keys, readMeta, writeMeta } from './cache'
import { STANDINGS_TTL_MS, type Env } from './config'
import { fetchStandings, type StandingsPayload, type StandingsTable } from './sources/jolpica'

/**
 * The driver and constructor tables, cached in KV.
 *
 * jolpica is the only source for standings and it does go down; when it does,
 * its Cloudflare front end answers 502 for any URL it has no stale copy of.
 * Keeping the last good table means the Grid and Constructors sections render
 * through an outage instead of replacing a finished season with an error.
 */

export interface StandingsResult {
  data: StandingsPayload
  /** When the upstream body was fetched, not when this response was built. */
  savedAt: number
  /** True when the refresh failed and the previous copy is being served. */
  stale: boolean
}

/** A body worth caching: an error page or a bare `{}` must not overwrite one. */
function isStandingsPayload(value: unknown): value is StandingsPayload {
  const lists = (value as StandingsPayload | null)?.MRData?.StandingsTable?.StandingsLists
  return Array.isArray(lists)
}

export async function loadStandings(
  env: Env,
  season: string,
  table: StandingsTable,
  now: number,
): Promise<StandingsResult> {
  const key = keys.standings(season, table)
  const cached = await readMeta<StandingsPayload>(env, key)
  const previous = cached && isStandingsPayload(cached.data) ? cached : null

  if (previous && now - previous.savedAt < STANDINGS_TTL_MS) {
    return { data: previous.data, savedAt: previous.savedAt, stale: false }
  }

  try {
    const data = await fetchStandings(season, table, env, { now })
    if (!isStandingsPayload(data)) throw new Error('Malformed standings payload')
    await writeMeta(env, key, data, now)
    return { data, savedAt: now, stale: false }
  } catch (cause) {
    if (previous) return { data: previous.data, savedAt: previous.savedAt, stale: true }
    throw cause
  }
}

/**
 * Proactive refresh for the cron. Fetches both tables and writes to KV
 * regardless of TTL. Returns true if at least one table was updated.
 */
export async function refreshStandingsCron(
  env: Env,
  season: string,
  now: number,
): Promise<boolean> {
  let updated = false
  for (const table of ['drivers', 'constructors'] as const) {
    try {
      const data = await fetchStandings(season, table, env, { now })
      if (isStandingsPayload(data)) {
        await writeMeta(env, keys.standings(season, table), data, now)
        updated = true
      }
    } catch {
      // Cron must not fail if one table errors; the on-demand path retries.
      console.error(
        JSON.stringify({
          event: 'standings.cron.error',
          season,
          table,
        }),
      )
    }
  }
  return updated
}
