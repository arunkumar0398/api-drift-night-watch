# Demo guide

Keep the recording under three minutes.

1. Show the latest overnight workflow and its two successful jobs. Open the timing summary. Explain the 24 cycles, 12 constrained Tirion selections and the time spent waiting.
2. Show the recorded live recovery evidence. The worker saved the investigated checkpoint, received SIGKILL, and a new worker resumed. The verifier returned HTTP 200 with no issues.
3. Run `node scripts/recovery-demo.mjs` to demonstrate an actual local stop and restart with scripted Omega and the baseline repair. Label this mode clearly.
4. For a live model demonstration, use `bash scripts/run-recovery-live.sh` with the configured local tools. This can take several minutes. Record it beforehand and trim the recording while preserving the stop and restart sequence.
5. Show the morning report and the passing quality workflow. Explain that the live recovery uses a single order fixture and the rotating shift uses synthetic services.

The overnight run used two hosted segments. The artifacts are attached to the workflow. The timing summary is transcribed from the successful job logs.
