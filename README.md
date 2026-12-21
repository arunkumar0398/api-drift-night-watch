# API Drift Night Watch

**API Drift Night Watch investigates API contract changes, applies policy-approved response transformations, independently verifies repairs and produces an evidence-backed morning report.**

> **Qualification Status (Dec 21, 2026):** Continuous single-process qualification run `continuous-20261221-061938` is **in progress** on frozen commit `e21f9a5852952557143a0569b92637567776eb1c` (expected completion ~5:55 PM IST). **No six-hour continuous completion claim is made until it finishes and passes independent validation.**

[Morning Report Dashboard](dashboard/index.html) · [Independent Validator](scripts/validate-evidence.mjs) · [Demo Guide](docs/demo-script.md) · [Submission Draft](docs/submission-draft.md) · [Judge Review](docs/judge-review.md)

### Scope Distinctions (Read First)
- **Original order fixture recovery workflow** (`src/workflow.mjs`, `evidence/live-worker-recovery.json`): single order fixture demonstrating live `SIGKILL` recovery (`PID 2450 → SIGKILL → PID 2467`). **This does not by itself prove identical `SIGKILL` recovery behavior for every rotating workflow.**
- **Rotating schema-driven monitoring workflow** (`src/rotating-shift.mjs`, `src/shift-scenarios.mjs`): rotates 6 scenarios across 4 synthetic loopback services (`orders`, `products`, `users`, `payments`) with atomic cycle checkpoints.
- **Constrained Tirion selection** vs. **Tirion-assisted development**: at runtime, Tirion selects only among declared JSON transform plans (`rename`, `number`, `unwrap`) with tools disabled; separately, Tirion assisted with project development.
- **Deterministic fallback**: triggered only after two invalid Tirion attempts when a unique schema-valid choice exists, and explicitly recorded as `source: "deterministic-fallback"`.
- **Synthetic loopback upstream services**: all monitored endpoints are local test servers, not external production APIs.

---

## 1. Problem Statement

Upstream HTTP APIs silently drift: a numeric field arrives as a string (`"37.25"`), a key is renamed (`total` → `amount`), or a payload gets wrapped in `{ "data": ... }`. Teams usually discover these breakages during morning triage or production outages — and naive "let an LLM rewrite the server overnight" loops are unsafe because unconstrained edits can corrupt business logic or mask real `503` outages.

**API Drift Night Watch** solves this with a bounded, auditable overnight loop:
- Detect contract drift against real loopback HTTP endpoints.
- Restrict repairs to **explicitly declared JSON transformation policies** — never arbitrary code execution.
- Verify every repair independently with a separate Omega verifier agent.
- Persist atomic checkpoints after every phase so a `SIGKILL` crash resumes without duplicating or losing work.
- Escalate ambiguous or upstream-failure responses to a **Human Review Queue** instead of guessing.

---

## 2. Practical Developer Use Case

Suppose your backend integrates with four internal/partner services: `orders`, `products`, `users`, and `payments`. Overnight, a partner deploys a schema tweak:
- `orders` renames `total` to `amount`.
- `products` serializes `price` as `"37.25"`.
- `users` wraps the payload inside `{ "data": { ... } }`.
- `payments` returns HTTP `503 Unavailable`.

Instead of waking up to silent `NaN` totals or broken dashboards, you open the **Morning Report Dashboard** and see:
- Which drifts were safely auto-adapted and verified (`HTTP 200`, zero contract issues).
- Whether **Tirion** selected the repair plan or a validated deterministic fallback was used.
- Which responses were **healthy** and left untouched.
- Which responses (`payments-unavailable`, `orders-ambiguous`) were **held for human review** because auto-repair would be unsafe.
- Exact timestamps, processing vs. waiting time, restart history, and SHA-256 checksums.

---

## 3. Architecture

```mermaid
flowchart TD
    A["Overnight Runner\n(scripts/run-continuous.mjs)"] --> B["Omega Investigator\nProbes loopback HTTP service"]
    B --> C{"Contract Classifier\n(src/shift-scenarios.mjs)"}
    C -->|"HTTP 200 & zero issues"| H["Record: healthy\nNo repair applied"]
    C -->|"Non-200 or ambiguous aliases"| R["Human Review Queue\nEscalated safely"]
    C -->|"Recoverable schema drift"| D["Policy-Bounded Planner\nValid JSON transform choices"]
    D --> E["Tirion Selection\n(local llama.cpp model)"]
    E -->|"Valid plan"| F["Contract Adapter\nApply transform"]
    E -->|"Invalid twice + unique valid choice"| G["Deterministic Fallback\nRecorded explicitly"]
    G --> F
    F --> V["Separate Omega Verifier\nIndependent HTTP & schema check"]
    V -->|"HTTP 200 & zero issues"| CP["Atomic Checkpoint\n(state.json + events.jsonl)"]
    H --> CP
    R --> CP
    CP --> MR["Morning Report & Dashboard\n(dashboard/index.html)"]
    CP -.->|"SIGKILL recovery"| B
    CI["SonarQube Cloud CI\n(LCOV + Quality Gate)"] -.-> A
```

---

## 4. Component Responsibilities

| Component | Role in Night Watch | Evidence / Implementation |
|---|---|---|
| **Tirion** (`v0.5.0.983`) | Selects a constrained, schema- and policy-valid transformation plan from candidate choices (local model inference via `llama.cpp`, tools disabled for safety). In the earlier single-fixture flow, generates a strictly validated code proposal. | [`src/shift-planner.mjs`](src/shift-planner.mjs), [`evidence/rotating-model-selection.json`](evidence/rotating-model-selection.json) |
| **Omega** (`1.5.0`) | Runs **two separate roles**: (1) **Investigator** probes the HTTP endpoint and reports contract violations; (2) **Verifier** independently re-checks the repaired response to confirm `HTTP 200` and zero issues. | [`src/shift-observer.mjs`](src/shift-observer.mjs), [`src/investigate.mjs`](src/investigate.mjs), [`src/verify.mjs`](src/verify.mjs) |
| **SonarQube Cloud** | Enforces static analysis, security checks, and LCOV coverage gate on CI (`sonar.qualitygate.wait=true`). | [`sonar-project.properties`](sonar-project.properties), [`.github/workflows/quality.yml`](.github/workflows/quality.yml) |
| **Independent Validator** | Read-only auditor verifying 14 qualification checks: elapsed time, monotonicity, event integrity, gaps, cycle/Tirion/fallback/restart reconciliation, commit SHA, SHA-256 checksums, and secret-leak scanning. | [`src/evidence-validator.mjs`](src/evidence-validator.mjs), [`scripts/validate-evidence.mjs`](scripts/validate-evidence.mjs) |

---

## 5. Before-and-After API Response Examples

Real outputs recorded in [`evidence/rotating-model-selection.json`](evidence/rotating-model-selection.json) (all 3 repairs selected by Tirion):

### Renamed field (`orders-renamed`)
```json
// Before (issues: ["Missing total"])
{ "status": 200, "body": { "id": "O81", "amount": 15.5 } }

// Approved plan applied by adapter
{ "rename": { "amount": "total" } }

// After (verified by Omega, issues: [])
{ "status": 200, "body": { "id": "O81", "total": 15.5 } }
```

### Numeric string (`products-numeric`)
```json
// Before (issues: ["Invalid type for price"])
{ "status": 200, "body": { "sku": "P42", "price": "37.25" } }

// Approved plan applied by adapter
{ "number": ["price"] }

// After (verified by Omega, issues: [])
{ "status": 200, "body": { "sku": "P42", "price": 37.25 } }
```

### Nested envelope (`users-nested`)
```json
// Before (issues: ["Missing id", "Missing name"])
{ "status": 200, "body": { "data": { "id": "U19", "name": "Sam" } } }

// Approved plan applied by adapter
{ "unwrap": "data" }

// After (verified by Omega, issues: [])
{ "status": 200, "body": { "id": "U19", "name": "Sam" } }
```

---

## 6. All Six Supported Scenarios

Defined in [`src/shift-scenarios.mjs`](src/shift-scenarios.mjs) and rotated across continuous cycles:

| # | Scenario | Service | Drift / Condition | Expected Action | Safety Policy |
|---|---|---|---|---|---|
| 1 | `orders-renamed` | `orders` | `total` sent as `amount` | `repair` (`rename`) | Only declared alias `amount → total` allowed |
| 2 | `products-numeric` | `products` | `price` sent as `"37.25"` | `repair` (`number`) | Strict finite numeric conversion |
| 3 | `users-nested` | `users` | Payload wrapped in `{ data: ... }` | `repair` (`unwrap`) | Only declared envelope `data` allowed |
| 4 | `orders-healthy` | `orders` | Valid schema (`HTTP 200`) | `healthy` | No mutation performed |
| 5 | `payments-unavailable` | `payments` | Upstream `HTTP 503` outage | `review` | Never fabricate data for outages |
| 6 | `orders-ambiguous` | `orders` | Both `total: 7` and `amount: 8` present | `review` | Never guess between conflicting values |

*(A separate earlier prototype in [`evidence/live-scenarios.json`](evidence/live-scenarios.json) also tested `missing-currency` default and `changed-status` `201 → 200` normalization.)*

---

## 7. Autonomous Repair Decision Process

1. **Probe & Validate:** Omega Investigator fetches the synthetic loopback HTTP endpoint and checks status code + JSON Schema conformance.
2. **Classify:** [`classify()`](src/shift-scenarios.mjs#L39-L47) routes the response deterministically:
   - Non-expected HTTP status (e.g., `503`) → `review`.
   - Multiple conflicting alias keys present (e.g., both `total` and `amount`) → `review`.
   - Zero schema issues → `healthy`.
   - Otherwise → `repair`.
3. **Constrained Selection:** The planner enumerates only schema- and policy-valid transformation plans and asks Tirion to select one.
4. **Validated Fallback:** If Tirion returns an invalid plan twice **and** a unique schema-valid choice exists, the runner applies the deterministic fallback and explicitly records `source: "deterministic-fallback"`.
5. **Independent Verification:** A separate Omega Verifier probes the adapted output. If any issue remains, the cycle fails hard — no silent acceptance.

---

## 8. Human Review & Safety Boundaries

- **No arbitrary code execution** in the rotating shift: repairs are declarative JSON plans (`rename`, `number`, `unwrap`), executed by [`src/contract-adapter.mjs`](src/contract-adapter.mjs).
- **No outage masking:** `503` responses are immediately queued for human review.
- **No silent conflict resolution:** When both `total` and `amount` appear with different values (`7` vs `8`), the worker refuses to pick one and escalates.
- **Single-writer locks:** Both the shift runner and individual run checkpoints enforce atomic `writer.lock` directories to prevent concurrent state corruption.
- **Credential-leak scanning:** The independent validator scans all evidence files for token/key patterns without echoing matched values.

---

## 9. Checkpoint & Recovery Architecture

Every workflow phase (`created` → `investigated` → `repaired` → `verified` → `complete`) writes an atomic temp-file + `rename()` checkpoint alongside an append-only `events.jsonl` log:

- On restart, the worker reads `state.json` and resumes strictly from the last committed phase — **never re-running completed investigation work**.
- In the **live SIGKILL recovery evidence** ([`evidence/live-worker-recovery.json`](evidence/live-worker-recovery.json), [Actions run 50628748587](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50628748587)):
  - `13:04:19.408Z` — Worker started (`PID 2450`)
  - `13:04:45.905Z` — `checkpoint_confirmed` (`phase: "investigated"`)
  - `13:04:45.915Z` — `worker_stopped` (`SIGKILL`)
  - `13:04:45.918Z` — `worker_restarted` (`PID 2467`)
  - `13:07:32.615Z` — `recovery_verified` (`phase: "complete"`, `HTTP 200`, `issues: []`, hash `84cc2b41…bb062`)

---

## 10. Execution Evidence

| Evidence Artifact | Type | Status | Summary |
|---|---|---|---|
| `continuous-20261221-061938` | Single-process continuous run | **In progress** | Frozen commit `e21f9a5852952557143a0569b92637567776eb1c`; expected ~5:55 PM IST Dec 21, 2026. Not yet validated. |
| [`evidence/rotating-model-selection.json`](evidence/rotating-model-selection.json) | Live rotating pilot | Verified (6 cycles) | 3/3 repairs selected by Tirion, 1 healthy, 2 review, 0 fallbacks ([Run 50648258097](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50648258097)). |
| [`evidence/live-worker-recovery.json`](evidence/live-worker-recovery.json) | Live SIGKILL recovery | Verified | Killed at `investigated` checkpoint, resumed by new PID, verified `HTTP 200` ([Run 50628748587](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50628748587)). |
| [`evidence/live-scenarios.json`](evidence/live-scenarios.json) | Live scenario suite | Verified | 5 verified migrations + 1 `503` escalation ([Run 50624429243](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50624429243)). |
| [`evidence/rotating-six-hour-summary.json`](evidence/rotating-six-hour-summary.json) | Historical split run (2 × 3 h) | **Non-continuous** | 24 cycles, 12 Tirion selections, 0 fallbacks; **2 sequential segments** — rejected by validator as a single continuous run. |
| [`evidence/six-hour-live-shift.json`](evidence/six-hour-live-shift.json) | Legacy split run (2 sessions) | **Non-continuous** | 22 cycles on single fixture with 39.64 s handoff — rejected by validator as a single continuous run. |
| [`evidence/continuous-dec21-partial.json`](evidence/continuous-dec21-partial.json) | Partial snapshot | **Incomplete** | Disconnected at 97 cycles, no end event — rejected by validator. |
| [SonarQube Cloud CI](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50568068374) | Main-branch quality gate | Passed (historical) | Passed at commit `701dd05` with **83.2%** coverage. Re-verification required after qualification merge. |

---

## 11. Dashboard Demonstration

Build and open the offline-capable, zero-CDN Morning Report Dashboard:

```sh
node scripts/build-morning-report.mjs
# After a continuous run finishes, bind its evidence directory:
node scripts/build-morning-report.mjs --continuous evidence/continuous/continuous-20261221-061938
```

The dashboard displays shift status & elapsed time, completed investigations, verified repairs, healthy responses, human review queue, Tirion vs. fallback bar, processing vs. waiting bar, service-level breakdown, recovery timeline, model restart history, quality gate status, evidence timestamps (UTC + IST), validator checks, and **one-click JSON / Markdown morning report downloads**.

A manual-only GitHub Pages workflow is staged at [`.github/workflows/pages-preview.yml`](.github/workflows/pages-preview.yml) and intentionally **not enabled** for public deployment until qualification completes.

---

## 12. Reproduction Instructions

Requires Node.js **>= 22.18.0**.

```sh
# 1. Install dependencies & run unit tests (offline scripted Omega provider)
npm ci
npm test

# 2. Run the independent read-only evidence validator
node scripts/validate-evidence.mjs evidence/rotating-six-hour-summary.json
node scripts/validate-evidence.mjs evidence/continuous-dec21-partial.json
node scripts/validate-evidence.mjs evidence/continuous/<run-id> --expected-commit e21f9a5852952557143a0569b92637567776eb1c

# 3. Rebuild the Morning Report Dashboard
node scripts/build-morning-report.mjs

# 4. Run an isolated scripted SIGKILL checkpoint recovery demo
node scripts/recovery-demo.mjs
```

For full live model execution (requires separately installed `llama-server`, checksum-verified GGUF model, and `tirion` binary):

```sh
export LLAMA_SERVER=/absolute/path/to/llama-server
export MODEL_FILE=/absolute/path/to/model.gguf
export TIRION_BIN=/absolute/path/to/tirion
bash scripts/run-recovery-live.sh
```

---

## 13. Honest Limitations

- **Synthetic loopback endpoints:** All services (`orders`, `products`, `users`, `payments`) are local synthetic HTTP servers, not external production APIs.
- **Constrained plan selection:** Tirion chooses from a bounded set of schema- and policy-approved JSON transforms (`rename`, `number`, `unwrap`) rather than synthesizing arbitrary patches.
- **Flat-object schema subset:** Deeply nested arrays, polymorphic unions, and multi-step migrations are out of scope for the current adapter.
- **CPU inference latency:** Local quantized model inference takes tens of seconds per repair cycle on CPU runners; wait intervals account for a substantial portion of long-shift wall time.
- **Single-writer architecture:** Concurrent writers to the same shift ID or run ID are rejected by design; stale lock cleanup after an abrupt kill requires confirming no writer process is active.
- **Historical vs. continuous qualification:** Earlier 6-hour runs used 2 sequential jobs/sessions and are explicitly excluded from single-run continuous qualification by the independent validator.

---

Licensed under the [MIT License](LICENSE).
