import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile, readFile, appendFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const commit = process.env.NIGHTWATCH_COMMIT;
const id = process.env.SHIFT_ID || 'continuous-' + Date.now();
if (!/^[a-f0-9]{40}$/.test(commit || '') || !/^[a-zA-Z0-9_-]{1,40}$/.test(id))
  throw new Error('Set a full commit SHA and a valid unique SHIFT_ID');
const duration = Number(process.env.SHIFT_DURATION_MS || 21660000);
if (!Number.isSafeInteger(duration) || duration < 21600000)
  throw new Error('Continuous duration must be at least six hours');
const root = resolve('evidence/continuous', id);
await mkdir(resolve('evidence/continuous'), { recursive: true });
await mkdir(root); // Never overwrite an earlier attempt.
const events = join(root, 'start-end.jsonl');
const record = event => appendFile(events, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');
const started = new Date().toISOString();
const clock = performance.now();
await record({ event: 'start', commit, id, durationMs: duration, pid: process.pid });
const out = createWriteStream(join(root, 'shift-result.json'));
const err = createWriteStream(join(root, 'runner.log'));
const child = spawn('bash', ['scripts/run-rotating-live.sh'], {
  env: { ...process.env, SHIFT_ID: id, SHIFT_DURATION_MS: String(duration) },
  stdio: ['ignore', 'pipe', 'pipe']
});
child.stdout.pipe(out);
child.stderr.pipe(err);
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  interrupted = true;
  child.kill(signal);
});
const result = await new Promise(resolveResult => {
  child.once('error', error => resolveResult({ code: 1, error: error.message }));
  child.once('close', (code, signal) => resolveResult({ code, signal }));
});
await Promise.all([new Promise(r => out.end(r)), new Promise(r => err.end(r))]);
const elapsedMs = Math.round(performance.now() - clock);
const ended = new Date().toISOString();
let state;
try { state = JSON.parse(await readFile(join(root, 'shift-result.json'), 'utf8')); } catch {}
const valid = !interrupted && result.code === 0 && state?.live === true &&
  state.status === 'complete' && elapsedMs >= duration &&
  state.processingMs + state.waitingMs >= duration &&
  state.results.some(r => r.source === 'tirion');
await record({ event: 'end', commit, id, started, ended, elapsedMs, valid, ...result });
const rows = (state?.results || []).map((r, i) =>
  '| ' + (i + 1) + ' | ' + r.name + ' | ' + r.decision + ' | ' + (r.source || '—') + ' |');
const report = [
  '# Morning report', '', '- Commit: ' + commit, '- Start: ' + started, '- End: ' + ended,
  '- Elapsed milliseconds: ' + elapsedMs, '- Valid continuous run: ' + Boolean(valid),
  '- Processing milliseconds: ' + (state?.processingMs ?? 'unknown'),
  '- Waiting milliseconds: ' + (state?.waitingMs ?? 'unknown'),
  '- Completed cycles: ' + rows.length,
  '- Tirion selections: ' + (state?.results || []).filter(r => r.source === 'tirion').length,
  '- Deterministic fallbacks: ' + (state?.results || []).filter(r => r.source === 'deterministic-fallback').length,
  '', '| Cycle | Scenario | Decision | Source |', '|---|---|---|---|', ...rows, '',
  'Synthetic loopback services and constrained plan selection. Waiting time is reported separately.',
  'A failed or interrupted attempt does not establish six continuous hours.', ''
].join('\n');
await writeFile(join(root, 'morning-report.md'), report);
console.log(JSON.stringify({ valid, root, started, ended, elapsedMs }));
if (!valid) process.exitCode = 1;
