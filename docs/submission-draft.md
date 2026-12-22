# Night Shift Hackathon — Submission Draft

> **STATUS: DRAFT — NOT SUBMITTED.** Replace the placeholder `[PENDING: continuous-20261221-061938]` fields only after the frozen qualification run finishes and passes `scripts/validate-evidence.mjs`.

---

## 1. Project Title
**API Drift Night Watch**

## 2. One-Line Description
An autonomous, crash-recoverable overnight API contract watchtower that detects response drift, applies only policy-approved repairs, independently verifies HTTP outputs, and delivers a morning report.

## 3. Detailed Project Explanation
Modern backends break silently when upstream APIs change field names (`total` → `amount`), stringify numbers (`"37.25"`), or wrap payloads in envelopes (`{ "data": ... }`). **API Drift Night Watch** automates overnight contract monitoring safely:

- It probes synthetic loopback services across `orders`, `products`, `users`, and `payments`.
- It classifies every response deterministically into **healthy**, **repairable drift**, or **human review required**.
- For repairable drift, **Tirion** selects from explicitly approved, schema-validated JSON transformation plans — never arbitrary code execution.
- A separate **Omega** verifier independently checks the repaired HTTP response before accepting it.
- Atomic phase checkpoints ensure a hard `SIGKILL` crash resumes from disk without repeating finished work or corrupting state.
- An independent read-only validator audits 14 qualification rules (elapsed time, monotonicity, gaps, counts, commit SHA, checksums, and secret leaks), and a zero-dependency dashboard visualizes everything honestly.

## 4. Technical Architecture
- **Runner:** `scripts/run-continuous.mjs` supervises a single-process continuous shift (`src/rotating-shift.mjs`), records runtime metadata, samples health every 60s, logs model restarts, and generates `SHA256SUMS.txt`.
- **Investigator & Verifier:** Two separated Omega roles (`src/shift-observer.mjs`) probe real loopback HTTP servers before and after repair.
- **Bounded Planner & Adapter:** `src/shift-planner.mjs` and `src/contract-adapter.mjs` restrict Tirion to declared transforms (`rename`, `number`, `unwrap`) and record explicit `deterministic-fallback` usage when applicable.
- **Checkpointing:** Atomic temp-file + `rename()` writes to `state.json` paired with append-only `events.jsonl` and `writer.lock` single-writer guards.
- **Validation:** `src/evidence-validator.mjs` / `scripts/validate-evidence.mjs` perform read-only verification across 14 checks.
- **Dashboard:** `dashboard/index.html` built by `scripts/build-morning-report.mjs` (offline-capable, downloadable JSON & Markdown reports).
- **CI Quality Gate:** `.github/workflows/quality.yml` runs unit tests, collects LCOV coverage, and enforces the SonarQube Cloud quality gate.

## 5. Problem Solved
Developers lose morning productivity triaging silent API schema drift, yet giving an unconstrained autonomous agent full code-edit permissions overnight creates unacceptable regression risk. API Drift Night Watch demonstrates **bounded autonomy**: safe auto-repair for declared drift classes, hard escalation for outages (`503`) and conflicting fields, independent verification, and cryptographic evidence auditing.

## 6. Tirion Usage
- Version: `v0.5.0.983` with local `llama.cpp` (`b13465`) quantized GGUF inference and tools disabled.
- Used to select a constrained, policy-approved JSON transformation plan from candidate choices (`evidence/rotating-model-selection.json`: 3/3 live pilot repairs selected by Tirion with 0 fallbacks).
- Also used in the earlier single-fixture flow (`evidence/live-run-report.json` and `evidence/live-worker-recovery.json`) to produce a tightly validated repair proposal.

## 7. Omega Usage
- Version: `1.5.0` (`@future-agi/omega-core`, `@future-agi/omega-memory`, `@future-agi/omega-sdk`).
- Used in **two distinct agent roles**:
  1. **Investigator:** Probes the target HTTP endpoint and extracts contract violations.
  2. **Verifier:** Independently re-probes the adapted response to confirm `HTTP 200` and zero remaining issues.

## 8. SonarQube Usage
- Project: `arunkumar0398_api-drift-night-watch` on SonarQube Cloud (`sonar.qualitygate.wait=true`, LCOV coverage upload via `coverage/lcov.info`).
- Historical main-branch gate passed at commit `701dd05` ([CI Run 50568068374](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50568068374)) with **83.2%** coverage.
- `[PENDING]` Re-confirm passing SonarQube Cloud gate on final merged `main` commit after qualification completes.

## 9. Challenges Encountered
1. **CPU inference latency:** Local quantized model inference takes tens of seconds per repair cycle on CPU runners, requiring careful tuning of context size, batch size, and wait intervals.
2. **Continuous vs. split runner constraints:** Earlier 6-hour runs split execution across two sequential GitHub Actions jobs/sessions. We replaced that with a single-process continuous runner (`scripts/run-continuous.mjs`) and enforced single-run validation in `scripts/validate-evidence.mjs`.
3. **Abrupt disconnection recovery:** An earlier continuous attempt (`continuous-dec21-d`) disconnected mid-run at 97 cycles without an end event. We preserved it honestly as incomplete evidence and hardened model server supervision & health logging in commit `e21f9a5`.
4. **Constrained model output reliability:** Small local models occasionally emit malformed JSON; adding strict schema validation, two-attempt retries, and a transparently recorded unique-choice deterministic fallback made the loop robust without hiding fallbacks.

## 10. Recovery Mechanism
- Every workflow phase (`created`, `investigated`, `repaired`, `verified`, `complete`) persists an atomic `state.json` (temp write + `rename`) plus append-only `events.jsonl`.
- Single-writer `writer.lock` directories prevent concurrent corruption.
- Proven with real `SIGKILL` termination (`evidence/live-worker-recovery.json`, [Actions Run 50628748587](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50628748587)): `PID 2450` killed immediately after `investigated` checkpoint, resumed by `PID 2467`, and verified `HTTP 200` with zero issues.

## 11. Genuine Tool Feedback
- **Tirion:** Running offline against a local `llama.cpp` server with tools disabled made constrained JSON selection predictable and safe. Clearer structured-output schema enforcement flags and lower startup overhead on CPU-only runners would make long unattended loops even smoother.
- **Omega:** Separating investigator and verifier roles cleanly improved auditability. Having built-in checkpoint/resume hooks and standardized telemetry event schemas for long-running loops would reduce custom wrapper code.
- **SonarQube Cloud:** CI quality gate blocking (`sonar.qualitygate.wait=true`) with LCOV integration was straightforward and caught real maintainability issues early. Better documentation around Node.js ESM native `node --test` LCOV generation would save initial setup time.

## 12. Future Improvements
- Extend `src/contract-adapter.mjs` beyond flat objects to support nested arrays, discriminated unions, and versioned multi-step migrations.
- Integrate real webhook/OpenAPI contract diffing against staging environments instead of synthetic loopback fixtures.
- Add PR-draft generation for human-review queue items (`orders-ambiguous`, `payments-unavailable`) with suggested contract discussions.
- Add automatic alerting/notification sinks (Slack/Discord/email) for morning reports.

## 13. Submission Checklist
- [ ] `continuous-20261221-061938` completed cleanly on frozen commit `e21f9a5852952557143a0569b92637567776eb1c`.
- [ ] `node scripts/validate-evidence.mjs` exits `0` (`14/14 PASS`) on the continuous run directory.
- [ ] Real evidence directory & checksums committed (verified zero credential leaks).
- [ ] `dashboard/index.html` rebuilt with `--continuous evidence/continuous/continuous-20261221-061938`.
- [ ] Final `main` commit passes **SonarQube Cloud Quality Gate** in GitHub Actions.
- [ ] 150–165s demo video recorded (with real `SIGKILL` + PID change), edited, and uploaded.
- [ ] Public repository visibility confirmed; MIT `LICENSE` present.
- [ ] GitHub Pages deployment enabled (optional, only after final merge & validation).
- [ ] Submission form reviewed and submitted before **Dec 23, 2026, 11:59 PM IST**.
