# AGENTS.md — 无限升级·成长助手

## 1. Mission and non-goals

Build a local-first, offline-capable, Chinese-language PWA for tracking progression in the idle game 《无限升级》. The five top-level routes are `/overview`, `/records`, `/forecast`, `/calculator`, `/guides`; `/settings` is secondary. Prioritize correct data semantics, reproducible mathematics, safe local persistence, and useful mobile UX over effects or feature count.

**MVP does not include** cloud accounts, game automation, community, payment, fabricated game mechanics, or claims of an optimal rebirth strategy. Screenshot OCR is a separately approved post-MVP feature on the records route. Do not implement unapproved scope.

## 2. Source of truth (read before working)

1. `docs/PRD.md` — product scope, interactions, domain contracts, milestones, and acceptance IDs. Primary product specification.
2. `docs/PREDICTION_SPEC.md` — detailed numerical and modeling reference. Use only where consistent with the PRD.
3. `docs/IMPLEMENTATION_PLAN.md` — current implementation phase, tasks, dependencies, and checkpoint status; create/update during initialization.
4. `docs/DECISIONS.md` — significant implementation choices with rationale; create/update during initialization.
5. `docs/KNOWN_LIMITATIONS.md` — unresolved mechanics, limitations, risks; create/update during initialization.
6. `fixtures/level_history_2026.txt` — required real-history input for import, cycle, power, and forecast regression tests. `fixtures/power_regression.json` holds independent expected values for the math checks.
7. `design/UI_CONCEPT.png` — visual inspiration only; screenshot text, dates, and numbers are **not** validated domain data.
8. [ICM 系统地图](docs/map/AGENTS.md) — 按对象或玩家操作查找当前实现、变更影响和回归测试。

If requirements conflict, explain the conflict in `docs/DECISIONS.md` and favor explicit confirmed game rules and `docs/PRD.md`. Never silently rewrite a business rule. Keep this file short: put detailed specifications in `docs/`.

## 3. Confirmed domain invariants (do not violate)

- `powerRaw = level³`, with **integer** level and arbitrary-precision computation (`bigint`). Persist large numbers as decimal strings in JSON; never persist `bigint` directly or cube unsafe JavaScript `number` values.
- Use the game unit ladder in `docs/PRD.md` §6.1. `K = 10^6`, `M = 10^9`, `B = 10^12`, `T = 10^15`, and `AA = 10^18` raw power. Each subsequent repeated-letter unit through `ZZ` is 1000 times the previous unit. Unlisted units require verification. Cover early-game values as well as million- and ten-million-level accounts.
- Separate **potential power at observed level**, **actual settled rebirth power**, **estimated settlement**, and **owned/spent balance**. Never display theoretical or estimated values as actual settled balance.
- Observations, rebirths, realm changes, talent changes, and upgrade events are distinct domain objects. A realm is not a talent tier; a displayed 255% talent value is not automatically an EXP formula.
- Same-time records must retain stable source sequence; `dt=0` produces no rate. Every level-1 record starts a rebirth cycle. A recorded rebirth supplies level 1 at its exact time. Pair a co-timed adjacent level-1 record once and preserve source order.
- `2026-10-19` is a **date-precision** change to 遗忘 IV; exact change time is unknown. Do not fabricate midnight as the timestamp.
- No confirmed level-to-EXP curve, rebirth bonus formula, offline multiplier, or upgrade cost function. No invented optimization or confidence intervals.
- Historical timestamps default to configurable `Asia/Shanghai`; never implicitly interpret source text using the runtime machine timezone.
- Predictions start from the **last observation**, not an inferred current level. Keep model, sample, environment and extrapolation details in developer diagnostics. Player screens show the result, units and actions. Backtests must be walk-forward without future leakage.

## 4. Engineering baseline

- React + TypeScript (strict) + Vite; mobile-first Tailwind CSS; React Router for navigation; Dexie/IndexedDB for local storage; ECharts for charts; Vitest for unit/integration testing; Playwright for E2E; a PWA integration in the offline phase. No backend in MVP.
- Use `npm` and commit a lockfile. Inspect the local environment and select mutually compatible maintained releases; do not blindly hardcode version numbers.
- Keep business logic pure, independently testable, and outside React components. Proposed boundaries: `src/domain`, `src/import`, `src/analysis`, `src/forecast`, `src/storage`, `src/format`, `src/pages`, `src/components`, `src/guides`.
- `src/domain` must not import from UI, browser database, router, or charting layers.
- Use typed interfaces, explicit error states, deterministic injected time (`asOf`), source/provenance tracking, and schema migrations for saved user data.
- The UI should be dark, restrained, legible and inspired by the supplied concept board. User-facing copy is Simplified Chinese. Use keyboard-accessible controls, visible labels, and clear empty/loading/error states.
- Never use real game images as distributable app assets without authorization. Avoid embedding the concept screenshot in the shipped runtime; it is only a reference.

## 5. How to work

1. Read this file, relevant product docs, and the current implementation plan. Inspect `git status`, directory contents, package scripts and test status before editing.
2. For multi-file work, state a brief plan, restrict changes to the current milestone, and keep changes reviewable. **Do not delete or overwrite any unrelated or old App project.**
3. Preserve raw imported data and provenance. Treat derived data and model outputs as recomputable; never mutate source records just to fit a prediction.
4. When requirements are underspecified, implement the smallest safe behavior, document the assumption, and avoid fabricating results or UI claims.
5. Add/change tests for mathematical rules, parsing, cycle boundaries and prediction behavior when editing those modules. Read the current history fixture for history regressions, use explicit cutoffs for dated expectations, and supplement with synthetic cases for unit boundaries and edge conditions. Reproduce failures before changing a tested algorithm.
6. Run applicable scripts (at minimum `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`; and `npm run test:e2e` for relevant flows). Never report unexecuted tests as passed.
7. Update `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md`, and `docs/KNOWN_LIMITATIONS.md` for material changes. End each task with concise results: files changed, checks run and observed output, limitations, next milestone.
8. 每次完成功能更新，把 `Start.command` 的 `launcher_version` 更新为当日的下一个版本号（`YYYY-MM-DD.N`）。交付前核对已有预览时再次启动可打开本次生产构建，并保留 `127.0.0.1:5173` 和同一浏览器的数据。

## 6. Phase gate

For the **initialization task**, perform **M0 only**: safe greenfield scaffold, install/configure tooling, establish file structure/docs/scripts, create four route shells and a few deterministic math/smoke tests. Do **not** begin M1–M4 or present a decorative mock as a completed feature. Begin later milestones only on a separate user instruction.

If tooling, network access, or browser installation is blocked, produce the best runnable scaffold possible, record the concrete blocker, and do not claim those validations succeeded.
