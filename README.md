# API Drift Night Watch

## Latest overnight result

The [rotating live workflow](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50649337917) completed two sequential three-hour segments. It recorded 24 cycles, 12 constrained Tirion selections and zero deterministic fallbacks. Processing took 1,079,549 ms and waiting took 20,520,630 ms. The sum is 6 hours and 179 ms, excluding setup and handoff. Most recorded time was waiting between probes. The services are synthetic loopback endpoints.

[Timing summary](evidence/rotating-six-hour-summary.json) · [Full run artifacts](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50649337917#artifacts) · [Recovery evidence](evidence/live-worker-recovery.json) · [Demo guide](docs/demo-script.md)

An overnight API contract regression worker for a small order service. An Omega investigator probes the API, Tirion proposes a restricted repair, and a separate Omega verifier checks the HTTP response. The worker saves checkpoints and produces a morning report.

## Quick start

Requires Node.js 22.18 or newer.

```sh
npm ci
npm test
npm run demo -- demo-001 investigated
npm run demo -- demo-001
npm run report -- demo-001
```

The default demo uses Omega's scripted test provider and a deterministic baseline repair. Reusing an ID resumes the checkpoint. Tests kill a worker at a saved boundary and restart it.

## Rotating shift pilot

```sh
node scripts/rotating-shift.mjs
```

The runner rotates orders, products, users and payments responses. It uses Omega to probe and verify repairs, a schema adapter to apply approved transformations, and a bounded Tirion selection step. If Tirion selects an invalid plan twice, the runner can use a unique schema-valid policy choice and records the fallback.

The [short live pilot](evidence/rotating-live-pilot.json) recorded 395169 ms of processing and 4999 ms of waiting. Three repairs passed, one response was healthy and two were queued for review. All three repairs used the deterministic fallback. The hosted pilot lasted about 400 seconds and does not establish a new six-hour result. [Hosted run](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50638054727).

## Schema-driven adapter prototype

```sh
node scripts/contract-adapter-demo.mjs
node --test tests/contract-adapter.test.mjs
```

Tirion can propose a JSON transformation plan from a schema, policy and observed response. The adapter applies approved renames, envelope removal, numeric conversions and declared defaults. It preserves unrelated fields and rejects ambiguous operations. The [live result](evidence/live-contract-adapter.json) verifies one generated plan against three sets of values in the same response shape. [Hosted verification](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50634163223) passed.

This prototype supports a limited flat-object JSON Schema subset. The earlier six-hour shift and worker recovery still use the original fixture and repair path. Integration of the schema adapter into the shift remains open.

## Morning report dashboard

Generate the report from the committed evidence and open `dashboard/index.html` in a browser.

```sh
node scripts/build-morning-report.mjs
```

The dashboard shows the shift summary, cycle timeline, live scenario comparisons, recovery events and review queue. It uses recorded evidence from separate runs. Regenerate it after changing evidence. The included HTML works offline.

## Multiple response scenarios

```sh
node scripts/multi-scenario.mjs
node --test tests/scenarios.test.mjs
```

This separate deterministic checkpoint probes real loopback HTTP responses for renamed fields, numeric strings, missing currency, nested data and an approved 201 status. It applies only declared migrations and independently checks the resulting HTTP response. An upstream 503 is escalated for review. The currency default and accepted status are explicit contract assumptions.

The [offline results](evidence/multi-scenario-offline.json) cover five repairs and one escalation. This suite does not use Tirion or Omega. The existing live shift still uses the original order fixture and its evidence remains unchanged.

## Scenario agents

```sh
npm ci
node scripts/agent-scenarios.mjs
```

The [verified live scenario results](evidence/live-scenarios.json) record five verified migrations and one escalation in [the hosted run](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50624429243). Approved HTTP status mapping is applied by the contract adapter before proposal validation. Tirion proposals must match the declared migration. The default run uses Omega's scripted provider with deterministic migrations. The [live scenario workflow](.github/workflows/scenario-live.yml) runs local Omega investigators and verifiers and requests JSON proposals from Tirion. Proposals must match the declared migration before verification. Unsupported upstream errors are escalated. To run locally, configure the tools as below and use `bash scripts/run-scenarios-live.sh`.

## Local live run

Install Tirion and llama.cpp separately. Supply absolute paths to the executables and a tool-capable GGUF model. The earlier single-task run used [Qwen3-4B-Instruct-2507 Q4_K_M](https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF), SHA-256 `2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e`. Verify the model checksum before use.

```sh
export LLAMA_SERVER=/absolute/path/to/llama-server
export MODEL_FILE=/absolute/path/to/model.gguf
export TIRION_BIN=/absolute/path/to/tirion
bash scripts/run-local-live.sh live-001
```

The model binds to loopback port 8081. CPU inference may take many minutes. Tirion receives a tightly specified proposal request with tools disabled. A fixture-specific validator rejects any unexpected source shape. This is a narrow demonstration and does not support arbitrary repairs.

## Unattended shift

```sh
bash scripts/run-night-shift-live.sh night-shift
```

This starts the local model and runs fresh, verified cycles at intervals for at least six hours of measured process time. Each cycle uses two Omega agents and Tirion. The shift writes `runs/shifts/night-shift/state.json` and `events.jsonl`. Individual runs retain their checkpoints and logs under `runs/`. Stop with Ctrl+C and rerun the same command to resume. Downtime is excluded. A failed cycle stops the shift and retains the pending ID for inspection and retry.

After an unclean kill, inspect the process and remove `runs/shifts/night-shift/writer.lock` only after confirming no writer is running. Keep local logs, model files and `.nightshift-private/` private. A completed shift is only a candidate for the event evidence requirement. Review timestamps and logs, and retain the actual live evidence.

## Hosted shift

The manually dispatchable Hosted live night shift workflow runs on standard GitHub-hosted Linux runners. It uses checksum-verified local tools and a local model. The first job pauses after approximately five hours of active time and transfers a checkpoint to a second job. The second job resumes until six active hours have elapsed. The handoff is recorded in the session log and downtime is excluded. The final artifact contains the validated cycle logs and shift state. A failed live cycle stops the workflow; inspect its logs before starting a new run. The workflow can also be started by changing `.github/night-shift-request.txt` on main. Hosted execution requires network access for the pinned downloads and sufficient runner disk and memory.

## Live process recovery

The [live recovery evidence](evidence/live-worker-recovery.json) records a worker killed with SIGKILL after the investigation checkpoint was saved. A new worker resumed, used Tirion for the repair and completed Omega verification with HTTP 200 and no contract issues. The [hosted run](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50628748587) includes the control and workflow timestamps.

```sh
node scripts/recovery-demo.mjs
bash scripts/run-recovery-live.sh
```

The first command uses scripted agents. The second requires the local tools configured above. Termination is deliberately triggered at the saved checkpoint to make recovery reproducible.

## Quality gate

The GitHub Actions workflow runs tests, collects LCOV coverage, and waits for the SonarQube Cloud quality gate. The repository is linked to the [SonarQube Cloud project](https://sonarcloud.io/project/overview?id=arunkumar0398_api-drift-night-watch). CI analysis uses the default Sonar way gate and requires this GitHub repository secret.

- Secret `SONAR_TOKEN` with analysis permission

The workflow fails if the token is missing. Automatic analysis must be off while CI-based analysis runs. Confirm the gate for the main-branch commit in SonarQube Cloud. Do not weaken the event gate.

## Evidence and limitations

`evidence/live-run-report.json` records the earlier single-task live run with one Omega investigator and a constrained Tirion proposal. `evidence/tirion-proposal.mjs` is its accepted output. The full session export remains private. Earlier offline evidence is also in `evidence/`.

The second Omega agent and shift runner were added after the earlier live run. A successful two-agent local pilot is recorded in [evidence/two-agent-live-pilot.json](evidence/two-agent-live-pilot.json). The [hosted live shift evidence](evidence/six-hour-live-shift.json) records 6 hours of active process time and 22 verified cycles. The run used two sessions with a 39.64-second checkpoint handoff, excluded from active time. Each cycle used the same order fixture and accepted repair hash. See the [successful hosted workflow](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50587609223) and its downloadable evidence artifact. This is a narrow repeated-fixture demonstration. The SonarQube Cloud gate passed on main at [commit 701dd05](https://github.com/arunkumar0398/api-drift-night-watch/commit/701dd052e668379da47eb0592a18b348a814afd1) in [this CI run](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50568068374). SonarQube reported 83.2% overall coverage. The runner supports one writer per shift and per run ID. State and event writes are separate, so inspect logs after an abrupt crash.

## Night Shift submission

The [event rules](https://www.wemakedevs.org/hackathons/nightshift/rules) require a public licensed repository, Tirion and Omega usage, a passing main-branch SonarQube Cloud gate, a genuine six-hour unattended log, a demo of at most three minutes showing the stop and restart, and feedback. The deadline is December 23, 2026, 11:59 PM IST. This repository has not been submitted.

## References

- [Omega local models](https://docs.futureagi.com/docs/omega/how-to/models/use-a-local-model)
- [Tirion local models](https://www.tirioncode.com/reference/models/local-and-offline/)
- [SonarQube Cloud GitHub integration](https://docs.sonarsource.com/sonarqube-cloud/discovering-sonarcloud/integration-with-devops-platforms/github)

MIT license.

## Rotating live shift

The rotating pilot covers renamed fields, numeric conversion, nested responses, healthy responses and cases requiring review. The planner offers schema- and policy-validated choices to Tirion. Selection is constrained and some cases have only one valid choice. The [live pilot evidence](evidence/rotating-model-selection.json) records the actual model and fallback sources. [Hosted pilot](https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50648258097).

The long rotating workflow runs two sequential three-hour segments on hosted runners. Each segment records processing and waiting time separately, plus cycle decisions and source. The runner handoff and setup are excluded. Download both artifacts from the workflow to verify the combined duration. This remains a synthetic service demonstration.
