# Tirion Development Provenance

This document records the authentic engineering roles for **API Drift Night Watch**, separating historical overnight runtime execution from post-qualification software development.

## 1. Historical Overnight Runtime Usage (Frozen Qualification)

- **Commit:** `e21f9a5852952557143a0569b92637567776eb1c` (`main`)
- **Qualification Run:** `continuous-20261221-133210` (`23,407,233 ms`, **6h 30m 7.2s**)
- **Role:** Tirion `v0.5.0.983` ran offline against local `llama.cpp` `b13465` (`Qwen3-1.7B-Q4_K_M`) with tools disabled (`--deny-tool *`) and selected **`31 / 31`** policy-approved JSON repair plans with **`0`** deterministic fallbacks.
- **Evidence:** [`evidence/continuous/continuous-20261221-133210/`](../evidence/continuous/continuous-20261221-133210/) and [`runs/continuous-20261221-133210/`](../runs/continuous-20261221-133210/).

*Note: Runtime model selection is distinct from development-time authoring and is not presented as proof of retroactive authorship of earlier commits.*

## 2. Post-Qualification Tirion Software Development (Vertex AI `google/gemini-3.5-flash`)

After the 6h 30m qualification completed and PR #1 merged to `main` (`be501c1a4d9934c3fdd5974e25f5a4fbe0c5d632`), **Tirion `0.5.0.983+a793bae22837`** was run with Vertex AI (`google/gemini-3.5-flash`, `global`, workload ADC) in isolated clean checkouts to author, test, and iteratively refine the standalone **Human-Review Resolution & Replay** feature:

| Checkpoint | Tirion Session ID | Scope Authored by Tirion | Outcome |
|---|---|---|---|
| **11B** | `sess_6154cdcbf838a362` | Inspected repository, designed and implemented `src/review-resolver.mjs` + `tests/review-resolver.test.mjs`, ran `npm test`, refined ambiguity handling via `apply_patch`. | `9/9` resolver tests, `90/90` repo tests passing (`19` tool calls, `592,706` in / `22,913` out tokens). |
| **11C** | `sess_14b45cac3f905de6` | Fixed deterministic replay for `orders-ambiguous` (`deleteDestinations` conflict resolution), added `replayResolution()`, JSON round-trip & strict consistency checks, expanded tests. | `12/12` resolver tests, `93/93` repo tests passing (`28/28` tool calls, `894,158` in / `24,242` out tokens). |
| **11D** | `sess_48fc15cf618d2101` | Hardened replay checks, implemented offline CLI `scripts/resolve-review.mjs` (`list`, `approve`, `reject`, `replay`), added CLI integration tests. | `15/15` new tests, `96/96` repo tests passing (`91.66%` line coverage). |

## 3. Infrastructure, Local Hardening & Independent Review

- **Antigravity:** Orchestrated isolated Batch execution, retrieved and verified evidence archives, ran Playwright visual QA, and applied the narrowly scoped **Checkpoint 11E** local hardening fixes identified during independent review:
  1. Included `scripts/resolve-review.mjs` in the cumulative patch.
  2. Replaced destructive `rmSync('resolutions')` in tests with isolated `mkdtemp(tmpdir())` directories and configurable `--out-dir`.
  3. Enforced canonical review identifiers (`/^review-([1-9]\d*)$/` + safe-integer check), exclusive file creation (`flag: 'wx'`), and per-shift directory isolation.
  4. Removed fallback to `item.schema` / `item.policy` so approvals strictly require trusted application-provided context via `options`.
- **ChatGPT & Codex:** Performed independent architecture assessment, security/replay review (identifying the 11B replay defect, 11C trusted-context/consistency findings, and 11D patch/ID/cleanup defects), and submission readiness review.
