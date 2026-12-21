# Judge-Facing Review & Final Integration Checklist

> **Prepared during parallel submission preparation (`submission-prep`).** Does not modify the frozen qualification execution commit `e21f9a5852952557143a0569b92637567776eb1c`.

---

## 1. Evaluation Across 9 Judging Categories

| Category | Current Strength | Gap / Honest Risk |
|---|---|---|
| **Tirion and Sonar integration** | Tirion (`v0.5.0.983`) runs offline with tools disabled for constrained plan selection; SonarQube Cloud CI enforces `sonar.qualitygate.wait=true` with LCOV coverage. | Final `main` commit needs a fresh SonarQube Cloud green gate after merging `submission-prep` + validated evidence. |
| **Omega integration** | Genuine two-role separation: Omega Investigator probes HTTP endpoints and Omega Verifier independently checks repaired responses. | Live recovery and rotating pilot use synthetic loopback servers rather than external staging APIs. |
| **How the tools work together** | Tight closed loop: Omega detects → Policy bounds → Tirion selects → Adapter transforms → Separate Omega verifies → Checkpoint persists → Sonar gates code quality. | Clearer visual side-by-side in the demo video will make the handoff instantly legible. |
| **Practical usefulness** | Solves silent API schema drift with strict safety boundaries (`503` outages & ambiguous aliases go to Human Review Queue instead of silent corruption). | Currently limited to a flat-object JSON Schema subset. |
| **Demo quality** | Complete 150–165s script, exact commands, and explicit mode labels (dev vs. runtime, scripted vs. live recovery). | Actual demo video **cannot** be recorded until qualification completes and is validated. |
| **Originality** | Combines bounded autonomous API adaptation, `SIGKILL`-verified atomic checkpoint recovery, and a **read-only adversarial evidence validator** that rejects split/incomplete runs. | Make the validator's rejection of split runs a centerpiece moment in the video. |
| **Engineering quality** | Modular ESM codebase, single-writer `writer.lock` guards, atomic `rename()` checkpoints, 0-vulnerability deps, high test coverage. | Need final post-merge CI pass on `main`. |
| **Reproducibility** | Clear `npm ci --ignore-scripts && npm test`, standalone offline dashboard, checksum-verified model/evidence manifest, MIT license. | Full live-model reproduction still requires external `llama-server`, GGUF model, and `tirion` binary downloads. |
| **Evidence credibility** | Very strong: preserves incomplete runs honestly (`continuous-dec21-partial.json`), separates historical vs. frozen vs. final Sonar states, never invents metrics, scans for secret leaks. | Contingent on `continuous-20261221-061938` finishing cleanly and passing `14/14` validator checks. |

---

## 2. Five Highest-Impact Remaining Improvements

### Mandatory Before Submission
1. **Complete & validate `continuous-20261221-061938`:** Retrieve the full evidence directory once finished, verify `SHA256SUMS.txt`, and confirm `node scripts/validate-evidence.mjs` exits `0` (`14/14 PASS`).
2. **Re-run SonarQube Cloud gate on the final `main` commit:** Ensure the submitted commit (not just historical `701dd05`) shows a green quality gate and real coverage percentage in the dashboard and README.
3. **Record the genuine 150–165s demo video:** Capture real Tirion development interaction, Omega before/after investigation & verification, an isolated uncut `SIGKILL` → PID-change resume, validator output, and the green SonarQube gate.

### Valuable If Time Permits
4. **Publish the static dashboard on GitHub Pages** via the staged manual-only workflow `.github/workflows/pages-preview.yml` (`confirm_deploy=DEPLOY`) so judges can click a live URL directly from the README.

### Post-Hackathon Improvements
5. **Expand adapter schema support & external connectors:** Add nested arrays, discriminated unions, OpenAPI/webhook diffing, and PR-draft generation for human-review queue escalations.

---

## 3. Validator Thresholds & Official vs. Internal Checks

| Check ID | Category | Threshold / Rule | Justification |
|---|---|---|---|
| `single_continuous_run` | **Official eligibility** | 1 session, 0 handoffs | Night Shift requires a single uninterrupted run, not stitched segments. |
| `start_end_timestamps` | **Official eligibility** | Valid ISO `start < end` | Establishes verifiable wall-clock window. |
| `minimum_elapsed_ms` | **Official eligibility** | `>= 21,600,000 ms` (6h) | Official 6-hour minimum requirement. |
| `tirion_selection_reconciliation` | **Official eligibility** | `tirionResults > 0` & reconciled | Proves Tirion actually participated (rejects all-fallback runs). |
| `credential_leakage` | **Official eligibility / Security** | 0 secret-pattern matches | Prevents accidental token leaks in public evidence. |
| `monotonic_duration` | Internal quality | Non-decreasing clocks, in-window | Prevents reordered or backdated log entries. |
| `missing_or_duplicated_events` | Internal quality | Exact 1 `start`, 1 `end`, 1 `shift_completed`, 0 malformed/dup lines | Catches truncated JSONL, missing finish, or double-counted cycles. |
| `unexplained_execution_gaps` | Internal quality | `<= 900,000 ms` (15m) + health coverage | Catches silent hangs/pauses without over-penalizing normal CPU inference cycles or planned waits. |
| `cycle_count_reconciliation` | Internal quality | `>= 2` cycles, all repairs verified `HTTP 200` with `issues: []` | Rejects empty 6h sleep runs and false-positive completions. |
| `fallback_reconciliation` | Internal quality | Matches raw `events.jsonl` & `validation.json` | Guarantees transparent fallback reporting. |
| `restart_history` | Internal quality | Monotonic & count-reconciled | Tracks supervised model-server restarts accurately. |
| `processing_waiting_totals` | Internal quality | Reconciled against raw `events.jsonl` (`<= 5,000 ms` tolerance) | Tolerance accounts for event-flush rounding without hiding tampering. |
| `frozen_execution_commit` | Internal quality | Single 40-char SHA matching `--expected-commit` | Ties evidence cryptographically to the audited code version. |
| `evidence_checksums` | Internal quality | 100% SHA-256 match & all core files listed | Detects tampered artifacts or deleted manifest entries. |

---

## 4. Final Integration Checklist (Execute ONLY After Qualification Finishes)

1. [ ] **Completion of active continuous run:** Confirm `continuous-20261221-061938` has exited cleanly (process gone, end event written).
2. [ ] **Evidence retrieval and backup:** Copy `evidence/continuous/continuous-20261221-061938/` intact + create an off-machine archive backup.
3. [ ] **Independent validator execution:** Run `node scripts/validate-evidence.mjs evidence/continuous/continuous-20261221-061938 --expected-commit e21f9a5852952557143a0569b92637567776eb1c` and require exit code `0` (`14/14 PASS`).
4. [ ] **SHA256 checksum verification:** Independently verify `sha256sum -c SHA256SUMS.txt` inside the evidence directory.
5. [ ] **Evidence sanitization:** Verify zero tokens, private paths, model binaries, or `.nightshift-private/` files are staged.
6. [ ] **Dashboard regeneration:** Run `node scripts/build-morning-report.mjs --continuous evidence/continuous/continuous-20261221-061938` and verify `dashboard/index.html` renders `complete` with real figures.
7. [ ] **README status update:** Replace the "in progress" banner in `README.md` with the validated run ID, timestamps, cycle counts, and validator result.
8. [ ] **Submission draft completion:** Fill `[PENDING]` fields in `docs/submission-draft.md` with verified numbers and final links.
9. [ ] **Preparation branch integration:** Open PR from `submission-prep` to `main`, review diff, and merge cleanly.
10. [ ] **Full test execution:** Confirm `npm ci --ignore-scripts && npm test` passes on `main`.
11. [ ] **Final main-branch SonarQube verification:** Confirm GitHub Actions `Tests and SonarQube Cloud` passes on the final `main` commit; record its real coverage in the dashboard's `final` slot.
12. [ ] **Dashboard deployment (optional):** Manually dispatch `.github/workflows/pages-preview.yml` with `confirm_deploy=DEPLOY`.
13. [ ] **Actual demo recording:** Record and edit the 150–165s video (using an isolated recovery demo, never touching qualification archives).
14. [ ] **Public access verification:** Test repo URL, dashboard URL, LICENSE, and video link in an incognito browser.
15. [ ] **Submission approval:** Final human sign-off and submit before **December 23, 2026, 11:59 PM IST**.
