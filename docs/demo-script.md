# API Drift Night Watch — 150–165 Second Demo Production Guide

> **Safety Rule:** Do **NOT** terminate, restart, pause, or touch the running qualification worker (`continuous-20261221-061938`) for recording. Run the isolated recovery demonstration **only after qualification completes**, in a separate checkout or directory. Do **NOT** fabricate terminal output.

Target final runtime: **2:40 (160 seconds)** — squarely inside **150–165 seconds**.

---

## Segment Plan & Complete Narration Script

### 00:00–00:15 (15s) — Problem & Project Introduction
- **On screen:** Browser Tab 1 — Repository `README.md` top banner + Mermaid architecture diagram.
- **Narration:**
  > "Upstream APIs drift overnight — numeric fields turn into strings, keys get renamed, payloads get nested. Teams wake up to broken dashboards, yet letting an unconstrained LLM rewrite code unattended is unsafe. This is **API Drift Night Watch**: an autonomous, crash-recoverable watchtower that detects drift, applies only policy-approved repairs, verifies every response independently, and delivers a morning report."

### 00:15–00:40 (25s) — Tirion Building the Project + Bounded Runtime Selection
- **On screen:** Split/quick-cut showing **actual Tirion development interaction** (terminal/session showing Tirion editing a module or validator test, git diff of the repository change, and `npm test` passing), followed by a 5-second cut to `evidence/rotating-model-selection.json` showing `"source": "tirion"` runtime selections.
- **Narration:**
  > "First, **Tirion-assisted development**: here you see Tirion actually interacting with our repository, making a real code change, and our test suite passing right after. Second, **Tirion runtime selection**: during the overnight shift, Tirion runs locally with tools disabled and selects only from policy-approved JSON transforms — rename, numeric coercion, or envelope unwrap — never arbitrary code execution. In our live rotating pilot, Tirion selected all three repairs cleanly across orders, products, and users."

### Explicit Mode Distinctions (Label On-Screen)
| Mode | On-Screen Label | What It Shows |
|---|---|---|
| Tirion-assisted development | `MODE: Tirion Dev Session` | Actual Tirion CLI interaction, repo diff, and `npm test` pass |
| Tirion runtime plan selection | `MODE: Tirion Runtime (Constrained)` | Local model choosing approved JSON transform plan |
| Omega investigation | `MODE: Omega Investigator` | Probing loopback HTTP endpoint & reporting contract issues |
| Omega independent verification | `MODE: Omega Verifier` | Separate agent confirming `HTTP 200` and `issues: []` |
| Scripted recovery demo | `MODE: Scripted SIGKILL Recovery` | Fast isolated `node scripts/recovery-demo.mjs` (clearly labeled scripted) |
| Live model recovery | `MODE: Live Model SIGKILL Recovery` | Real `evidence/live-worker-recovery.json` (`PID 2450 → SIGKILL → PID 2467`) |

### 00:40–01:10 (30s) — Omega Investigation & Independent Verification
- **On screen:** Browser Tab 2 — `dashboard/index.html` → API Scenarios panel, click `orders-renamed`, `products-numeric`, `payments-unavailable` (show Before vs After JSON).
- **Narration:**
  > "Omega handles two strictly separated roles. First, the Omega investigator probes each loopback HTTP service and reports exact contract issues. Next, after the adapter applies Tirion's approved plan, a separate Omega verifier re-probes the response and confirms HTTP 200 with zero remaining issues. Here you can inspect the before-and-after payloads: `amount` becomes `total`, string `\"37.25\"` becomes numeric `37.25`, and upstream 503 errors are never masked — they're queued for a human."

### 01:10–01:50 (40s) — Actual SIGKILL & Checkpoint Resume
- **On screen:** Terminal running the **isolated** recovery demonstration (recorded **after** qualification completes). Show the actual `PID`, `checkpoint_confirmed`, `SIGKILL`, new `PID`, and `recovery_verified`.
- **Narration:**
  > "Overnight workers crash, so every phase writes an atomic checkpoint and append-only event log. Watch this isolated recovery demo: Worker one starts, Omega completes the investigation, and the checkpoint is confirmed on disk. We send a real `SIGKILL` — no graceful shutdown hook. Now a brand-new process starts with a different PID. It loads the saved checkpoint, skips the completed investigation, runs the repair, and completes independent verification with HTTP 200 and zero issues. We also have live-model SIGKILL evidence from GitHub Actions proving the exact same resume path."

### 01:50–02:15 (25s) — Six-Hour Evidence & Morning Report
- **On screen:** Terminal running `node scripts/validate-evidence.mjs` on the completed continuous run directory (real output!), then switching to the downloaded `morning-report.md`.
- **Narration:**
  > "To prevent unverified claims, we built a read-only independent evidence validator checking 14 rules: wall-clock elapsed time over 21.6 million milliseconds, monotonic clocks, gap detection, cycle and Tirion/fallback reconciliation, frozen commit SHA, SHA-256 checksums, and secret-leak scanning. Earlier two-segment runs are explicitly rejected as non-continuous. Only a single completed continuous run passes — and its exact data feeds the morning report."

### 02:15–02:40 (25s) — Dashboard & Quality Verification
- **On screen:** Browser Tab 2 (`dashboard/index.html` showing KPIs, Tirion vs Fallback bar, Processing vs Waiting bar, Recovery Timeline, Validator table) → Browser Tab 3 (GitHub Actions SonarQube Cloud passing run).
- **Narration:**
  > "The morning report dashboard works completely offline, distinguishes incomplete from complete runs without inventing metrics, breaks down processing versus waiting time by service, and exports JSON or Markdown reports in one click. Finally, SonarQube Cloud CI enforces our quality gate and coverage threshold on main. API Drift Night Watch — safe, recoverable, evidence-backed overnight engineering."

---

## Exact Terminal Commands (Run Only in Isolated Checkout After Qualification)

```sh
# 1. Verify you are in an isolated checkout (NOT the qualification working directory)
pwd
git status --short

# 2. Rebuild the dashboard with the validated continuous run directory
node scripts/build-morning-report.mjs --continuous evidence/continuous/continuous-20261221-061938

# 3. Validate the completed continuous run (must exit 0, 14/14 PASS)
node scripts/validate-evidence.mjs \
  evidence/continuous/continuous-20261221-061938 \
  --expected-commit e21f9a5852952557143a0569b92637567776eb1c

# 4. Show validator rejecting historical split/incomplete evidence (honesty check)
node scripts/validate-evidence.mjs evidence/rotating-six-hour-summary.json
node scripts/validate-evidence.mjs evidence/continuous-dec21-partial.json

# 5. Isolated scripted SIGKILL checkpoint recovery demo (fast, safe, clearly labeled)
node scripts/recovery-demo.mjs

# 6. Optional live-model SIGKILL recovery demo (ONLY after qualification finishes & GPU/CPU is free)
# export LLAMA_SERVER=/abs/path/to/llama-server
# export MODEL_FILE=/abs/path/to/model.gguf
# export TIRION_BIN=/abs/path/to/tirion
# bash scripts/run-recovery-live.sh
```

---

## Screen Recording Sequence

| Shot # | Timestamp | Window / Source | Key Visual Action |
|---|---|---|---|
| 1 | 00:00–00:15 | Browser Tab 1 (`README.md`) | Show title, 1-line summary, scroll smoothly to Mermaid diagram |
| 2 | 00:15–00:40 | Editor / Browser Tab 4 | Show `src/shift-planner.mjs` + `evidence/rotating-model-selection.json` |
| 3 | 00:40–01:10 | Browser Tab 2 (Dashboard) | Click `orders-renamed`, `products-numeric`, `payments-unavailable` |
| 4 | 01:10–01:50 | Terminal (clean font 16pt+) | Run `node scripts/recovery-demo.mjs`; highlight `PID`, `SIGKILL`, new `PID`, `HTTP 200` |
| 5 | 01:50–02:15 | Terminal | Run `validate-evidence.mjs` on continuous run + historical split run |
| 6 | 02:15–02:40 | Browser Tab 2 → Tab 3 | Pan dashboard KPIs/bars/validator table → SonarQube Cloud green gate |

---

## Required Browser Tabs (Pre-Open Before Recording)

1. **Tab 1:** GitHub repo root (`README.md` with rendered Mermaid diagram).
2. **Tab 2:** Local `dashboard/index.html` (rebuilt with validated continuous run evidence).
3. **Tab 3:** SonarQube Cloud project overview / passing GitHub Actions CI run for `main`.
4. **Tab 4:** GitHub view of `evidence/live-worker-recovery.json` (backup proof of live-model SIGKILL recovery).

---

## Recording Checklist

- [ ] Qualification run `continuous-20261221-061938` has **completed** and been validated.
- [ ] Screen resolution 1920×1080 (16:9), browser zoom 110–125% for readable text.
- [ ] Terminal font >= 16pt, high-contrast dark theme, clean prompt, no private paths or env tokens visible.
- [ ] Notifications muted (Do Not Disturb on).
- [ ] Scripted vs. live recovery mode clearly labeled on screen.
- [ ] Audio recorded cleanly with minimal background noise (or clear captions added).

---

## Editing Instructions

- Keep total runtime strictly between **150s and 165s** (target **160s**).
- Use subtle chapter title cards (1s lower-third fade) at `00:00`, `00:15`, `00:40`, `01:10`, `01:50`, `02:15`.
- **Never splice or fake** the `SIGKILL` → restart sequence; keep the PID change, `checkpoint_confirmed`, and `recovery_verified` lines uncut so judges can verify authenticity.
- If using the live-model recovery recording (which takes several minutes), speed up **only** the model inference wait with an explicit `8x` badge — never cut out the kill/restart transition.
- Export as MP4 (H.264, 1080p, 30 fps, AAC audio).

---

## Final Verification Checklist (Before Upload)

- [ ] Duration is between 2:30 (150s) and 2:45 (165s).
- [ ] No API keys, tokens, emails, or private filesystem paths visible in any frame.
- [ ] Actual `SIGKILL` and PID change are clearly legible.
- [ ] Validator output matches committed evidence files (zero fabricated metrics).
- [ ] Unlisted/public link tested in an incognito window.
