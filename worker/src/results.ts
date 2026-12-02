import type { AlphaSessionResults, Race, SessionCode } from '../../src/api/types'
import {
  classificationHash,
  emptySourceStatus,
  hasQualifyingTimes,
  mergeQualifyingTimes,
  type CachedResult,
  type ResultSource,
  type SourceCheck,
  type SourceStatus,
} from '../../src/shared/results'
import { sessionWindows } from '../../src/shared/schedule'
import { attachStartingGrid } from '../../src/shared/openf1Map'
import { readResult, writeResultIfNewer } from './cache'
import {
  CRON_SESSION_CAP,
  ERROR_RETRY_MS,
  FINAL_RECHECK_OFFSETS_MS,
  FREQUENT_POLL_WINDOW_MS,
  LOCK_RETRY_MS,
  PROVISIONAL_RECHECK_MS,
  type Env,
} from './config'
import {
  currentSeason,
  loadCalendar,
  loadExpectedDrivers,
  loadOpenF1Sessions,
  loadRoundIds,
  type SessionTarget,
} from './schedule'
import {
  fetchSessionResult as fetchJolpicaSession,
  type JolpicaSessionResult,
  type SourceOptions,
} from './sources/jolpica'
import {
  fetchSessionResult as fetchOpenF1Session,
  fetchStartingGrid,
  type OpenF1Outcome,
  type OpenF1SessionRow,
} from './sources/openf1'

/** A final result is a candidate for rechecks for a full week after the flag. */
const FINAL_CANDIDATE_WINDOW_MS = 7 * 24 * 60 * 60_000

export interface RefreshContext {
  env: Env
  now: number
  season: string
  races: Race[]
  roundIds: Record<string, string>
  expectedDrivers: number
  options: SourceOptions
  openF1Sessions: Promise<OpenF1SessionRow[]> | null
}

export async function createRefreshContext(
  env: Env,
  now: number,
  deadline?: number,
  season = currentSeason(now),
): Promise<RefreshContext> {
  const options: SourceOptions = deadline === undefined ? { now } : { now, deadline }

  const [races, roundIds, expectedDrivers] = await Promise.all([
    loadCalendar(env, season, options),
    loadRoundIds(env, season, options),
    loadExpectedDrivers(env, season, options),
  ])

  return {
    env,
    now,
    season,
    races,
    roundIds,
    expectedDrivers,
    options,
    openF1Sessions: null,
  }
}

function getOpenF1Sessions(context: RefreshContext): Promise<OpenF1SessionRow[]> {
  if (!context.openF1Sessions) {
    context.openF1Sessions = loadOpenF1Sessions(context.env, context.season, context.options)
  }
  return context.openF1Sessions
}

function iso(now: number): string {
  return new Date(now).toISOString()
}

function openF1Allowed(cached: CachedResult | null, now: number): boolean {
  const retryAt = cached?.sources.openf1.retryAt
  return !retryAt || Date.parse(retryAt) <= now
}

function isQualifying(code: SessionCode): boolean {
  return code === 'Q' || code === 'SQ'
}

/**
 * Grid slots already attached to a cached session. A recheck whose grid fetch
 * fails must not strip a grid the cache already has, so the previous slots are
 * the fallback until OpenF1 answers again.
 */
function cachedGrid(session: AlphaSessionResults | null): Map<number, number> | null {
  if (!session) return null

  const slots = session.results.flatMap((entry) => {
    const car = entry.car_number ?? entry.driver.permanent_car_number
    const position = entry.components?.GRID?.position
    return typeof car === 'number' && typeof position === 'number'
      ? ([[car, position]] as const)
      : []
  })

  return slots.length > 0 ? new Map(slots) : null
}

/** Apply the per-source backoff policy and record when it expires. */
function withRetry(check: SourceCheck, now: number): SourceCheck {
  if (check.state === 'locked') {
    return { ...check, retryAt: iso(now + Math.max(check.retryAfterMs ?? 0, LOCK_RETRY_MS)) }
  }
  if (check.state === 'error') {
    return { ...check, retryAt: iso(now + Math.max(check.retryAfterMs ?? 0, ERROR_RETRY_MS)) }
  }
  return check
}

function sameStatus(left: SourceStatus, right: SourceStatus): boolean {
  return (
    left.state === right.state &&
    left.count === right.count &&
    left.complete === right.complete &&
    (left.error ?? '') === (right.error ?? '') &&
    (left.retryAt ?? '') === (right.retryAt ?? '')
  )
}

function mergeSource(
  previous: SourceStatus | undefined,
  check: SourceCheck | undefined,
  nowIso: string,
): SourceStatus {
  if (!check) return previous ?? emptySourceStatus()

  const next: SourceStatus = {
    state: check.state,
    count: check.count,
    complete: check.complete,
    checkedAt: nowIso,
    ...(check.error ? { error: check.error } : {}),
    ...(check.retryAt ? { retryAt: check.retryAt } : {}),
  }

  // Keep the old `checkedAt` when nothing material changed, so the durable
  // record only records transitions rather than every two-minute tick.
  return previous && sameStatus(previous, next) ? previous : next
}

function mergeSources(
  cached: CachedResult | null,
  checks: Partial<Record<ResultSource, SourceCheck>>,
  nowIso: string,
): CachedResult['sources'] {
  return {
    jolpica: mergeSource(cached?.sources.jolpica, checks.jolpica, nowIso),
    openf1: mergeSource(cached?.sources.openf1, checks.openf1, nowIso),
  }
}

function nextRecheckAt(baseIso: string, now: number): string | null {
  const base = Date.parse(baseIso)
  if (!Number.isFinite(base)) return iso(now + FINAL_RECHECK_OFFSETS_MS[0])

  for (const offset of FINAL_RECHECK_OFFSETS_MS) {
    if (base + offset > now + 1_000) return iso(base + offset)
  }
  return null
}

function failedRecheckAt(cached: CachedResult, now: number): string | null {
  const base = cached.fetchedAt ? Date.parse(cached.fetchedAt) : Number.NaN
  const lastOffset = FINAL_RECHECK_OFFSETS_MS[FINAL_RECHECK_OFFSETS_MS.length - 1]
  if (Number.isFinite(base) && now + 60 * 60_000 > base + lastOffset) return null
  return iso(now + 60 * 60_000)
}

function baseResult(
  target: SessionTarget,
  cached: CachedResult | null,
  ctx: RefreshContext,
  fields: {
    state: CachedResult['state']
    source: ResultSource | null
    complete: boolean
    session: AlphaSessionResults | null
    sources: CachedResult['sources']
    nextAttemptAt: string | null
    recheckAt: string | null
  },
): CachedResult {
  const nowIso = iso(ctx.now)
  const sameSession =
    !!cached?.session &&
    !!fields.session &&
    classificationHash(cached.session) === classificationHash(fields.session)

  return {
    v: 2,
    revision: 0,
    season: target.season,
    round: target.round,
    code: target.code,
    state: fields.state,
    source: fields.source,
    complete: fields.complete,
    session: fields.session,
    fetchedAt: fields.session ? (sameSession ? (cached?.fetchedAt ?? nowIso) : nowIso) : null,
    checkedAt: nowIso,
    nextAttemptAt: fields.nextAttemptAt,
    recheckAt: fields.recheckAt,
    sources: fields.sources,
  }
}

function finalCandidate(
  target: SessionTarget,
  session: AlphaSessionResults,
  cached: CachedResult | null,
  ctx: RefreshContext,
  sources: CachedResult['sources'],
): CachedResult {
  const result = baseResult(target, cached, ctx, {
    state: 'final',
    source: 'jolpica',
    complete: true,
    session,
    sources,
    nextAttemptAt: null,
    recheckAt: null,
  })

  return {
    ...result,
    recheckAt: nextRecheckAt(result.fetchedAt ?? iso(ctx.now), ctx.now),
  }
}

function chooseProvisional(
  target: SessionTarget,
  jolpica: JolpicaSessionResult,
  jolpicaCheck: SourceCheck,
  openf1: OpenF1Outcome | null,
  cached: CachedResult | null,
  ctx: RefreshContext,
  sources: CachedResult['sources'],
  gridByDriver: ReadonlyMap<number, number> | null,
): CachedResult {
  const jolpicaSession =
    jolpica.check.state === 'ready' && jolpica.session?.results.length
      ? attachStartingGrid(jolpica.session, gridByDriver)
      : null
  const openf1Session =
    openf1?.check.state === 'ready' && openf1.session?.results.length
      ? attachStartingGrid(openf1.session, gridByDriver)
      : null

  if (openf1Session && openf1?.check.complete) {
    return baseResult(target, cached, ctx, {
      state: 'provisional',
      source: 'openf1',
      complete: true,
      session: openf1Session,
      sources,
      nextAttemptAt: iso(ctx.now + PROVISIONAL_RECHECK_MS),
      recheckAt: null,
    })
  }

  if (jolpicaSession && (!openf1Session || jolpica.check.count >= (openf1?.check.count ?? 0))) {
    return baseResult(target, cached, ctx, {
      state: 'provisional',
      source: 'jolpica',
      complete: false,
      session: jolpicaSession,
      sources,
      nextAttemptAt: iso(ctx.now + PROVISIONAL_RECHECK_MS),
      recheckAt: null,
    })
  }

  if (openf1Session) {
    return baseResult(target, cached, ctx, {
      state: 'provisional',
      source: 'openf1',
      complete: false,
      session: openf1Session,
      sources,
      nextAttemptAt: iso(ctx.now + PROVISIONAL_RECHECK_MS),
      recheckAt: null,
    })
  }

  return pendingCandidate(target, cached, ctx, sources, jolpicaCheck)
}

function pendingCandidate(
  target: SessionTarget,
  cached: CachedResult | null,
  ctx: RefreshContext,
  sources: CachedResult['sources'],
  jolpicaCheck?: SourceCheck,
): CachedResult {
  const retryAt = jolpicaCheck?.state === 'error' ? jolpicaCheck.retryAt : undefined

  return baseResult(target, cached, ctx, {
    state: 'pending',
    source: null,
    complete: false,
    session: null,
    sources,
    nextAttemptAt: retryAt ?? null,
    recheckAt: null,
  })
}

function finalRecheckCandidate(
  cached: CachedResult,
  jolpica: JolpicaSessionResult,
  session: AlphaSessionResults | null,
  ctx: RefreshContext,
  sources: CachedResult['sources'],
): CachedResult {
  const nowIso = iso(ctx.now)

  if (jolpica.check.complete && session) {
    const changed = classificationHash(cached.session) !== classificationHash(session)
    const fetchedAt = changed ? nowIso : (cached.fetchedAt ?? nowIso)

    return {
      ...cached,
      state: 'final',
      source: 'jolpica',
      complete: true,
      session: changed ? session : cached.session,
      fetchedAt,
      checkedAt: nowIso,
      nextAttemptAt: null,
      recheckAt: nextRecheckAt(fetchedAt, ctx.now),
      sources,
    }
  }

  // A failed or incomplete recheck keeps the canonical table and pushes the
  // next check forward instead of retrying on every tick.
  return {
    ...cached,
    state: 'final',
    complete: true,
    checkedAt: nowIso,
    nextAttemptAt: null,
    recheckAt: failedRecheckAt(cached, ctx.now),
    sources,
  }
}

/**
 * Refresh one session: jolpica first, OpenF1 for every session when jolpica is
 * incomplete, then one guarded write that cannot downgrade a final result.
 *
 * `cached` is the value the caller already read (the cron peeks every session
 * before it decides which ones are due). Passing it in keeps one KV read per
 * session per tick instead of two; omit it to read from KV.
 */
export async function refreshSession(
  target: SessionTarget,
  ctx: RefreshContext,
  cachedInput?: CachedResult | null,
): Promise<CachedResult> {
  const cached =
    cachedInput === undefined
      ? await readResult(ctx.env, target.season, target.round, target.code)
      : cachedInput

  if (
    cached?.state === 'final' &&
    cached.recheckAt !== null &&
    ctx.now < Date.parse(cached.recheckAt)
  ) {
    return cached
  }

  const isFinal = cached?.state === 'final'
  const roundId = ctx.roundIds[target.round] ?? null
  const jolpica = await fetchJolpicaSession(
    roundId,
    target.code,
    ctx.expectedDrivers,
    ctx.env,
    ctx.options,
  )
  const checks: Partial<Record<ResultSource, SourceCheck>> = {}
  const jolpicaCheck = withRetry(jolpica.check, ctx.now)
  checks.jolpica = jolpicaCheck

  // jolpica has published qualifying classifications with positions but no
  // Q1/Q2/Q3 times. OpenF1's session_result carries the same segment durations,
  // so fetch it and merge instead of promoting a table full of blanks.
  const needsTiming =
    isQualifying(target.code) &&
    jolpica.check.state === 'ready' &&
    jolpica.session != null &&
    !hasQualifyingTimes(jolpica.session)

  let openf1: OpenF1Outcome | null = null
  if ((needsTiming || (!isFinal && !jolpica.check.complete)) && openF1Allowed(cached, ctx.now)) {
    const sessions = await getOpenF1Sessions(ctx)
    openf1 = await fetchOpenF1Session(
      target.race,
      target.code,
      sessions,
      ctx.expectedDrivers,
      ctx.env,
      ctx.options,
    )
    checks.openf1 = withRetry(openf1.check, ctx.now)
  }

  const sources = mergeSources(cached, checks, iso(ctx.now))
  const timing = openf1?.check.state === 'ready' ? openf1.session : null
  const finalSession = !jolpica.session
    ? null
    : needsTiming
      ? timing && hasQualifyingTimes(timing)
        ? mergeQualifyingTimes(jolpica.session, timing)
        : null
      : jolpica.session

  // The starting grid is a separate feed from the classification, and the only
  // place the grid penalties appear. Fetch it for qualifying even when jolpica
  // already has the complete classification, but only after the session has
  // ended: OpenF1 does not publish a grid while the cars are still running.
  let gridByDriver: Map<number, number> | null = null
  if (isQualifying(target.code) && ctx.now >= target.window.end && openF1Allowed(cached, ctx.now)) {
    try {
      const sessions = await getOpenF1Sessions(ctx)
      gridByDriver = await fetchStartingGrid(
        target.race,
        target.code,
        sessions,
        ctx.env,
        ctx.options,
      )
    } catch (cause) {
      if (ctx.options.signal?.aborted) throw cause
    }
  }

  const gridForSession =
    gridByDriver && gridByDriver.size > 0
      ? gridByDriver
      : isQualifying(target.code)
        ? cachedGrid(cached?.session ?? null)
        : null

  const finalWithGrid = finalSession ? attachStartingGrid(finalSession, gridForSession) : null

  if (cached?.state === 'final') {
    return writeResultIfNewer(
      ctx.env,
      finalRecheckCandidate(cached, jolpica, finalWithGrid, ctx, sources),
      cached,
    )
  }

  if (jolpica.check.complete && finalWithGrid) {
    return writeResultIfNewer(
      ctx.env,
      finalCandidate(target, finalWithGrid, cached, ctx, sources),
      cached,
    )
  }

  if (
    jolpica.check.state === 'ready' ||
    openf1?.check.state === 'ready' ||
    openf1?.session != null
  ) {
    return writeResultIfNewer(
      ctx.env,
      chooseProvisional(target, jolpica, jolpicaCheck, openf1, cached, ctx, sources, gridByDriver),
      cached,
    )
  }

  return writeResultIfNewer(
    ctx.env,
    pendingCandidate(target, cached, ctx, sources, jolpicaCheck),
    cached,
  )
}

/** A session the cron wants to refresh, with the value it already read. */
export interface DueSession {
  target: SessionTarget
  cached: CachedResult | null
}

/**
 * Sessions a cron tick should consider. Reads are cheap and bounded: only
 * sessions from the last week are candidates, and the batch is rotated by the
 * persisted `checkedAt` so every session gets a turn. The value read here is
 * handed to `refreshSession` so a tick does not read the same key twice.
 */
export async function dueSessions(ctx: RefreshContext, now: number): Promise<DueSession[]> {
  const items: Array<DueSession & { checkedAt: number }> = []

  for (const race of ctx.races) {
    for (const window of sessionWindows(race)) {
      if (now < window.end) continue
      if (now > window.end + FINAL_CANDIDATE_WINDOW_MS) continue

      const cached = await readResult(ctx.env, ctx.season, race.round, window.entry.code)
      const isFinal = cached?.state === 'final'

      if (isFinal) {
        // After the last amendment check `recheckAt` is null: stop polling.
        // `checkedAt` is not persisted when nothing changes, so the old
        // "revalidate a day later" fallback could never expire and re-fetched
        // the same final every two minutes until it left the candidate window.
        // An old final is still revalidated on demand (see `isFresh`).
        if (cached.recheckAt === null || now < Date.parse(cached.recheckAt)) continue
      } else if (now > window.end + FREQUENT_POLL_WINDOW_MS) {
        continue
      }

      if (cached?.nextAttemptAt && now < Date.parse(cached.nextAttemptAt)) continue

      items.push({
        target: {
          season: ctx.season,
          round: race.round,
          code: window.entry.code,
          race,
          window,
        },
        cached,
        checkedAt: cached?.checkedAt ? Date.parse(cached.checkedAt) : 0,
      })
    }
  }

  items.sort((left, right) => left.checkedAt - right.checkedAt)
  return items.slice(0, CRON_SESSION_CAP).map(({ target, cached }) => ({ target, cached }))
}

export interface RefreshBatch {
  results: CachedResult[]
  errors: string[]
}

/** Run a cron batch without letting one bad session fail the whole tick. */
export async function refreshDueSessions(ctx: RefreshContext, now: number): Promise<RefreshBatch> {
  const due = await dueSessions(ctx, now)
  const settled = await Promise.allSettled(
    due.map(({ target, cached }) => refreshSession(target, ctx, cached)),
  )

  const results: CachedResult[] = []
  const errors: string[] = []

  settled.forEach((outcome, index) => {
    if (outcome.status === 'fulfilled') {
      results.push(outcome.value)
    } else {
      const { target } = due[index]
      const message =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
      errors.push(`${target.season}/${target.round}/${target.code}: ${message}`)
    }
  })

  return { results, errors }
}
