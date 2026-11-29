# AGENTS.md

Box this Lap!: React 19 + Vite SPA (`src/`) + Cloudflare Worker (`worker/src/`, KV cache) + Vercel edge relay (`api/upstream.ts`).

## Context & Token Discipline (CRITICAL)

- **Locate before reading:** `grep` symbol first, then `read` with `offset`/`limit`. Never read files >300 lines end-to-end.
- **Forbidden full reads:** `worker-configuration.d.ts`, `public/replays/*.json`, `public/circuits.json`. Use `grep`/`jq`.
- **Verify once at the end:** Run `npm run build` (and `npm run worker:typecheck` if `worker/` or `src/shared/` changed) **only once** after all edits are complete, never after each single file edit. Do not re-read edited files.
- **Batch commands:** Combine independent shell commands into one call.
- **Subagent discipline:** Use `explore` only for multi-file discovery (4+ files). For 1–3 known files, read directly inline. Never spawn parallel subagents for the same question.
- **Images/screenshots:** Inspect once, state the concrete CSS/JSX changes needed, and do not re-examine in later turns.
- **Be terse:** No recap of files already read. Never `git commit` or `git push`.

## Commands

- `npm run build` — `tsc -b && vite build` (checks `src/` only, **not** `worker/`)
- `npx oxlint` — linter (do **not** use `npm run lint`, RTK hook breaks on eslint wrapper)
- `npm test` — Vitest (`worker/test/**` + `src/lib/**`; single: `npm test -- -t "name"`)
- `npm run worker:typecheck` — required after any edit to `worker/`, `src/shared/`, or `src/api/types.ts`
- Dev servers: `npm run localdev` (Vite `:5173` + Wrangler `:8787`)

## Repo Map

- **Shell & UI (`src/`):** `main.tsx` → `App.tsx` (calendar) → `SeasonView.tsx` (6 tabs, featured event, circuit dialog). Local React state only, no router/store.
- **Styling:** `src/index.css` (global CSS custom properties, `data-theme` light/dark) + `components/BattleCarJitter.css`.
- **Key Components (`src/components/`):** `StartingGridView.tsx` (`Q`/`SQ` grid), `SessionResultTable.tsx` (results by session code), `RaceResults.tsx`, `DriverStandings.tsx`, `ConstructorStandings.tsx`, `SeasonChart.tsx`, `CompareDialog.tsx` (`Driver*`/`Constructor*`), `ReplayDialog.tsx` + `Replay*.tsx`, `BattleDialog.tsx` + `Battle*.tsx`, `Tabs.tsx`, `Modal.tsx`.
- **Pure Logic (`src/lib/`):** `grid.ts` (grid order/gaps), `schedule.ts` (weekend windows/default session), `format.ts` (UTC→local, bare dates), `compare.ts` / `driverCompare.ts` / `constructorCompare.ts`, `replay*.ts` / `battle*.ts` (IndexedDB + playback), `circuits.ts` / `circuitHistory.ts`.
- **API & Hooks (`src/api/`, `src/hooks/`):** `resultsService.ts` (only entry for result tables), `client.ts` (Ergast), `alpha.ts` (alpha rounds/index), `openf1.ts` (replay/battle serial queue), `news.ts` (RSS); `useFetch.ts`, `useSeasonRounds.ts`, `useNow.ts`, `useMediaQuery.ts`, `useMeasuredWidth.ts`.
- **Shared & Worker:** `src/shared/` (`results.ts`, `schedule.ts`, `alpha.ts`, `openf1Map.ts` — must stay isomorphic, no DOM/`import.meta.env`/ambient `Date`), `worker/src/` (`index.ts`, `results.ts`, `cache.ts`, `schedule.ts`, `config.ts`, `http.ts`, `relay.ts`, `sources/*`), `api/upstream.ts`.

## Coding & Architecture Rules

- **TypeScript:** `verbatimModuleSyntax` (`import type` required), `erasableSyntaxOnly` (no enums/namespaces/parameter properties), no unused locals/params. Style: no semicolons, single quotes, 100 cols, trailing commas (`.prettierrc`).
- **Data & Time:** Add network calls only in `src/api/` via `useFetch`. Never shift bare calendar dates (`src/lib/format.ts`). Pass explicit `now` in `src/shared/` and tests; use `useNow` in ticking UI.
- **Results UI:** Always branch on `ResultsResponse` (`state`/`source`); never assume `session` exists.
- **Proxies:** Any rewrite/proxy change must be mirrored in both `vite.config.ts` and `vercel.json`.
- **Tests:** Write/run component tests only at the end of a feature when explicitly asked, focusing on non-obvious edge cases.
- **Worker/Deploy/Replays:** Before modifying `worker/`, `wrangler.jsonc`, `api/upstream.ts`, or baked assets (`public/replays/*`), read the relevant section in `README.md` or `docs/results-cache-worker-plan.md` (§12.4).