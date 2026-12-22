# Qualification Provenance & Independent Review Observations

- **Run ID:** `continuous-20261221-133210`
- **Frozen Execution Commit:** `e21f9a5852952557143a0569b92637567776eb1c` (`main`, passed SonarQube CI run [`50741807016`](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50741807016))
- **Execution Platform:** Google Cloud Batch (`nightwatch-qual-20261221-133049`, `e2-standard-2`, `STANDARD`, `maxRetryCount: 0`, `us-central1`)
- **Raw Archive SHA-256:** `b7919282f998cedbe19cb6dd54dd055e4ff4cca989406fd757b4797a49ab5c92`
- **Start / End (UTC):** `2026-12-21T13:47:24.378Z` → `2026-12-21T20:17:31.702Z` (`23,407,233 ms` = **6h 30m 7.2s**)
- **Start / End (IST):** `21/12/2026, 19:17:24 IST` → `22/12/2026, 01:47:31 IST`
- **Independent Validator (`submission-prep`):** `VALID (14/14 checks passed)`

Private raw logs (`runner.log`, `local-logs/continuous-20261221-133210-server.log`) are retained outside the public evidence directory to avoid publishing temporary session paths or noisy inference logs. The 7 core files listed in `SHA256SUMS.txt` are unmodified originals.

## Observation 1 — Final `health.jsonl` sample has `modelHealthy: false`

- **Observed:** Samples `0–388` (`13:48:24.606Z` → `20:16:43.302Z`) are all `modelHealthy: true` (`memFreeMb` steady at `5,116–5,305 MiB`). Sample `389` at `2026-12-21T20:17:31.700Z` reports `modelHealthy: false` and `memFreeMb: 7,306 MiB` (`+2.19 GiB` freed).
- **Root cause (expected shutdown ordering):**
  - The `llama-server` log shows a clean shutdown at `390.06.401s` (`srv operator(): cleaning up before exit...`) triggered by `scripts/run-rotating-live.sh`'s `EXIT` trap after all 61 cycles completed.
  - `scripts/run-continuous.mjs` executes one final `await sampleHealth()` **after** `child.once('close')` and **2 ms before** writing `ended = 2026-12-21T20:17:31.702Z`.
- **Impact:** None during active monitoring. It is an expected post-shutdown health sample, not a mid-run model failure.

## Observation 2 — Single observer retry in `runner.log`

- **Observed line in private `runner.log`:** `Observer attempt failed, retrying: investigator 1 Agent did not probe`
- **Scenario attribution:** **Cannot be determined from `runner.log` alone** (the frozen logger in `src/shift-observer.mjs` logs `role`, `attempt`, and `error.message` without a timestamp or scenario name). We do not infer a scenario.
- **Retry policy:** `src/shift-observer.mjs` allows up to **3 attempts** (`maxAttempts = live ? 3 : 1`) with `OMEGA_RETRY_DELAY_MS=3000` (3 s delay) in live mode.
- **Outcome:** Only one retry occurred across the entire 6h 30m shift; all **61 / 61** cycles completed with **0** failed verifications and **0** deterministic fallbacks.

## Observation 3 — Two `1 ms` `processingMs` differences

| Cycle | Scenario | Decision | `events.jsonl` | `shift-result.json` | Diff |
|---|---|---|---|---|---|
| 21 | `users-nested` | `repair` | `142,503 ms` | `142,502 ms` | `+1 ms` |
| 22 | `orders-healthy` | `healthy` | `10,860 ms` | `10,859 ms` | `+1 ms` |

- **Root cause:** Frozen `src/rotating-shift.mjs` records an **outer** `Math.round(performance.now() - start)` around `await processCase(...)`, while `src/shift-scenarios.mjs` records an **inner** `Math.round(performance.now() - start)` inside `processCase`. Separate floating-point timer pairs rounded across a `0.5 ms` boundary account for the `±1 ms` rounding delta.
- **Totals:** `state.processingMs = 5,266,580 ms` matches `sum(events.jsonl) = 5,266,580 ms` exactly; `sum(shift-result.json) = 5,266,578 ms` (`2 ms` delta = **0.000038%**).
- **Impact:** Negligible rounding artifact; zero impact on elapsed duration or qualification validity.
