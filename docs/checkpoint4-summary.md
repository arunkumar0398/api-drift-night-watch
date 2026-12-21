# Checkpoint 4 — Independent Review Corrections & Frozen-Runner Compatibility Report

## 1. Independent Review Corrections Resolved

| Finding | Fix Applied | Files |
|---|---|---|
| Repairs missing `after` escaped `failedVerifications` (`r.after !== undefined`) | Added `validateRepairVerification()` requiring plain object `after`, contract HTTP `200`, explicit empty `issues: []`, plain object `body`, and scenario field/type checks for `orders-renamed`, `products-numeric`, `users-nested`. Healthy/review decisions continue to omit `after`. | `src/evidence-validator.mjs`, `tests/evidence-validator.test.mjs` |
| Commit provenance used `.filter(Boolean)`, concealing missing mandatory commit fields | Enforced all 4 mandatory sources (`runtime.json`, `start` event, `end` event, `validation.json`) for `continuous-dir`, rejecting missing, invalid-length, inconsistent, or wrong `--expected-commit` SHAs with exact missing source reporting. | `src/evidence-validator.mjs`, `tests/evidence-validator.test.mjs` |
| Synthetic test fixture lacked realistic `after` objects | Updated `buildValidContinuousDir()` with full synthetic `before`, `plan`, `after`, `health.jsonl`, `runtime.json`, `start-end.jsonl`, and `validation.json` structures clearly marked as synthetic test data. | `tests/evidence-validator.test.mjs` |
| Dashboard typography, section priority, defensive wording, metadata prominence | Increased typography (`16px` base, `32px` KPIs), reordered sections (Status → KPIs → Before/After → Human Review → Processing vs Waiting → Recovery → Validation → expandable Technical Metadata), removed `"Zero fabricated metrics"`, tuned for `1280×720` demo recording. | `dashboard/template.html`, `dashboard/index.html` |
| Duplicate `dashboard-recovery.png` and `dashboard-validation.png` SHA-256 checksums | Captured 6 distinct screenshots (`overview`, `before_after`, `review_queue`, `recovery`, `validation`, `mobile`) and verified 6 unique SHA-256 digests. | Artifact directory + v2 ZIP |
| README scope conflated original order-fixture `SIGKILL` recovery with rotating workflow | Rewrote opening tagline and added explicit **Scope Distinctions** separating original fixture recovery, rotating monitoring, constrained Tirion runtime selection, Tirion-assisted development, deterministic fallback, and synthetic loopback servers. | `README.md` |

## 2. Frozen-Runner Compatibility Verdict

**Verdict: `COMPATIBLE` (commit `e21f9a5852952557143a0569b92637567776eb1c`)**

Verified field-by-field against frozen scripts:
- `scripts/run-continuous.mjs`:
  - `runtime.json`: emits `commit`, `id`, `startedUtc`, `endedUtc`, `elapsedMs`, `durationTargetMs`, `intervalMs`, `exitCode`, `signal`, `interrupted`, `modelServerRestarts`, `stateSource`. **Match.**
  - `start-end.jsonl`: both `start` and `end` events emit `commit`. **Match.**
  - `validation.json`: emits `commit`, `valid`, `status`, `completedCycles`, `repairCount`, `healthyCount`, `reviewCount`, `tirionSelections`, `deterministicFallbacks`, `modelServerRestarts`, `stateSource`. **Match.**
  - `health.jsonl`: emits `at`, `elapsedMs`, `systemUptimeSec`, `completedCycles`, `lastScenario`, `lastDecision`, `tirionSelections`, `deterministicFallbacks`, `processingMs`, `waitingMs`, `modelHealthy`, `memFreeMb`, `memTotalMb`, `diskAvailMb`. **Match.**
  - `SHA256SUMS.txt`: covers all present core files (`start-end.jsonl`, `events.jsonl`, `shift-result.json`, `morning-report.md`, `runtime.json`, `health.jsonl`, `validation.json`, and `model-restarts.jsonl` when non-empty). **Match.**
- `scripts/run-rotating-live.sh`:
  - `model-restarts.jsonl`: `{ at, event: "model_server_restart", restartCount, previousPid, memAvailableKb }`, omitted when 0 restarts. **Match.**
- `src/rotating-shift.mjs` & `src/shift-scenarios.mjs`:
  - `repair` results always include `plan`, `source`, and `after: { status: 200, body, issues: [] }` (throws at line 60 if `after.issues.length > 0`).
  - `healthy` and `review` results omit `plan`, `after`, and `source`.
  - `events.jsonl`: emits `cycle_completed`, `wait_completed`, and exactly one `shift_completed`. **Match.**

No validator checks were weakened to pass compatibility.

## 3. Known Note on `after.body` Validation Scope
`KNOWN_SCENARIO_SCHEMAS` validates required keys and types for the 3 repairable rotating scenarios (`orders-renamed`, `products-numeric`, `users-nested`) defined in frozen `src/shift-scenarios.mjs`. Any future custom scenario with a non-200 contract status would need an explicit entry added there.
