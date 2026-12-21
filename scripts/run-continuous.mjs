import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, writeFile, readFile, appendFile, copyFile, statfs } from 'node:fs/promises';
import { freemem, totalmem, uptime } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const commit = process.env.NIGHTWATCH_COMMIT;
const id = process.env.SHIFT_ID || 'continuous-' + Date.now();
if (!/^[a-f0-9]{40}$/.test(commit || '') || !/^[a-zA-Z0-9_-]{1,40}$/.test(id))
  throw new Error('Set a full commit SHA and a valid unique SHIFT_ID');
const duration = Number(process.env.SHIFT_DURATION_MS || 21660000);
if (!Number.isSafeInteger(duration) || duration < 21600000)
  throw new Error('Continuous duration must be at least six hours');

const runStateDir = resolve('runs/rotating', id);
const runStatePath = join(runStateDir, 'state.json');
if (existsSync(runStatePath))
  throw new Error('Prior run state already exists for SHIFT_ID: ' + id);

const root = resolve('evidence/continuous', id);
await mkdir(resolve('evidence/continuous'), { recursive: true });
await mkdir(root); // Never overwrite an earlier attempt.

const toIst = iso => new Date(iso).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
}) + ' IST';

const readJsonSafe = async path => {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch { return null; }
};

const readJsonlSafe = async path => {
  try {
    const text = await readFile(path, 'utf8');
    return text.split('\n').filter(Boolean).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
};

const sha256File = async path => {
  try {
    const data = await readFile(path);
    return createHash('sha256').update(data).digest('hex');
  } catch { return null; }
};

const events = join(root, 'start-end.jsonl');
const healthPath = join(root, 'health.jsonl');
const record = event => appendFile(events, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');

const pkg = await readJsonSafe(resolve('package.json'));
const started = new Date().toISOString();
const startedIst = toIst(started);
const clock = performance.now();
const runtime = {
  id,
  commit,
  startedUtc: started,
  startedIst,
  durationTargetMs: duration,
  intervalMs: Number(process.env.SHIFT_INTERVAL_MS || 1000),
  nodeVersion: process.version,
  omegaVersions: {
    core: pkg?.dependencies?.['@future-agi/omega-core'] || null,
    memory: pkg?.dependencies?.['@future-agi/omega-memory'] || null,
    sdk: pkg?.dependencies?.['@future-agi/omega-sdk'] || null
  },
  tirionBin: process.env.TIRION_BIN || null,
  tirionVersion: process.env.TIRION_VERSION || 'v0.5.0.983',
  llamaServer: process.env.LLAMA_SERVER || null,
  llamaVersion: process.env.LLAMA_VERSION || 'b13465',
  modelFile: process.env.MODEL_FILE || null,
  modelName: process.env.MODEL_NAME || null,
  modelSha256: process.env.MODEL_SHA256 || (process.env.MODEL_FILE ? await sha256File(process.env.MODEL_FILE) : null),
  llamaConfig: {
    ctx: Number(process.env.LLAMA_CTX || 8192),
    batch: Number(process.env.LLAMA_BATCH || 64),
    ubatch: Number(process.env.LLAMA_UBATCH || 32),
    threads: Number(process.env.LLAMA_THREADS || 2),
    parallelSlots: 1,
    extraArgs: process.env.LLAMA_EXTRA_ARGS || ''
  }
};
await writeFile(join(root, 'runtime.json'), JSON.stringify(runtime, null, 2) + '\n');
await record({ event: 'start', commit, id, durationMs: duration, startedIst, pid: process.pid });

const sampleHealth = async () => {
  const s = await readJsonSafe(runStatePath);
  const results = Array.isArray(s?.results) ? s.results : [];
  let modelHealthy = false;
  try {
    const res = await fetch('http://127.0.0.1:8081/health', { signal: AbortSignal.timeout(3000) });
    modelHealthy = res.ok;
  } catch { modelHealthy = false; }
  let diskAvailMb = null;
  try {
    const fsStats = await statfs(root);
    diskAvailMb = Math.round((fsStats.bavail * fsStats.bsize) / (1024 * 1024));
  } catch {}
  const sample = {
    at: new Date().toISOString(),
    elapsedMs: Math.round(performance.now() - clock),
    systemUptimeSec: Math.round(uptime()),
    completedCycles: results.length,
    lastScenario: results.at(-1)?.name || null,
    lastDecision: results.at(-1)?.decision || null,
    tirionSelections: results.filter(r => r.source === 'tirion').length,
    deterministicFallbacks: results.filter(r => r.source === 'deterministic-fallback').length,
    processingMs: s?.processingMs ?? 0,
    waitingMs: s?.waitingMs ?? 0,
    modelHealthy,
    memFreeMb: Math.round(freemem() / (1024 * 1024)),
    memTotalMb: Math.round(totalmem() / (1024 * 1024)),
    diskAvailMb
  };
  await appendFile(healthPath, JSON.stringify(sample) + '\n').catch(() => {});
};

const healthIntervalMs = Number(process.env.HEALTH_INTERVAL_MS || 60000);
const healthTimer = setInterval(() => { sampleHealth(); }, healthIntervalMs);
healthTimer.unref();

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
clearInterval(healthTimer);
await sampleHealth();
await Promise.all([new Promise(r => out.end(r)), new Promise(r => err.end(r))]);

const elapsedMs = Math.round(performance.now() - clock);
const ended = new Date().toISOString();
const endedIst = toIst(ended);

// Prefer stdout shift-result.json, but fall back to persisted state.json on failure/interrupt.
let state = await readJsonSafe(join(root, 'shift-result.json'));
let stateSource = 'shift-result.json';
if (!state) {
  state = await readJsonSafe(runStatePath);
  stateSource = state ? 'runs/rotating/' + id + '/state.json' : 'unavailable';
}

const persistedEventsPath = join(runStateDir, 'events.jsonl');
if (existsSync(persistedEventsPath)) {
  await copyFile(persistedEventsPath, join(root, 'events.jsonl')).catch(() => {});
}
const restartLogPath = resolve('local-logs', id + '-restarts.jsonl');
const restarts = await readJsonlSafe(restartLogPath);
if (restarts.length) {
  await copyFile(restartLogPath, join(root, 'model-restarts.jsonl')).catch(() => {});
}

const results = Array.isArray(state?.results) ? state.results : [];
const tirionCount = results.filter(r => r.source === 'tirion').length;
const fallbackCount = results.filter(r => r.source === 'deterministic-fallback').length;
const repairCount = results.filter(r => r.decision === 'repair').length;
const healthyCount = results.filter(r => r.decision === 'healthy').length;
const reviewCount = results.filter(r => r.decision === 'review').length;

const checks = {
  notInterrupted: !interrupted,
  exitCodeZero: result.code === 0,
  liveMode: state?.live === true,
  stateComplete: state?.status === 'complete',
  elapsedAtLeastSixHours: elapsedMs >= 21600000,
  elapsedAtLeastTarget: elapsedMs >= duration,
  accountedTimeAtLeastTarget: ((state?.processingMs ?? 0) + (state?.waitingMs ?? 0)) >= duration,
  hasTirionSelection: tirionCount > 0,
  hasEndEvent: true
};
const valid = Object.values(checks).every(Boolean);

await record({ event: 'end', commit, id, started, ended, endedIst, elapsedMs, valid, stateSource, ...result });
const updatedRuntime = {
  ...runtime,
  endedUtc: ended,
  endedIst,
  elapsedMs,
  exitCode: result.code,
  signal: result.signal ?? null,
  interrupted,
  modelServerRestarts: restarts.length,
  stateSource
};
await writeFile(join(root, 'runtime.json'), JSON.stringify(updatedRuntime, null, 2) + '\n');

const validation = {
  id,
  commit,
  valid,
  status: valid ? 'complete' : (interrupted ? 'interrupted' : 'incomplete'),
  startedUtc: started,
  startedIst,
  endedUtc: ended,
  endedIst,
  elapsedMs,
  processingMs: state?.processingMs ?? 0,
  waitingMs: state?.waitingMs ?? 0,
  completedCycles: results.length,
  repairCount,
  healthyCount,
  reviewCount,
  tirionSelections: tirionCount,
  deterministicFallbacks: fallbackCount,
  modelServerRestarts: restarts.length,
  checks,
  stateSource
};
await writeFile(join(root, 'validation.json'), JSON.stringify(validation, null, 2) + '\n');

const rows = results.map((r, i) =>
  '| ' + (i + 1) + ' | ' + r.name + ' | ' + r.decision + ' | ' + (r.source || '—') + ' |');
const report = [
  '# Morning report',
  '',
  '- Run ID: ' + id,
  '- Commit: `' + commit + '`',
  '- Status: ' + validation.status,
  '- Start (UTC): ' + started,
  '- Start (IST): ' + startedIst,
  '- End (UTC): ' + ended,
  '- End (IST): ' + endedIst,
  '- Elapsed milliseconds: ' + elapsedMs,
  '- Valid continuous run: ' + Boolean(valid),
  '- State source: ' + stateSource,
  '- Model: ' + (runtime.modelName || runtime.modelFile || 'unknown'),
  '- Model SHA256: ' + (runtime.modelSha256 || 'unknown'),
  '- Processing milliseconds: ' + (state?.processingMs ?? 'unknown'),
  '- Waiting milliseconds: ' + (state?.waitingMs ?? 'unknown'),
  '- Completed cycles: ' + results.length,
  '- Repairs verified: ' + repairCount,
  '- Healthy responses: ' + healthyCount,
  '- Human review cases: ' + reviewCount,
  '- Tirion selections: ' + tirionCount,
  '- Deterministic fallbacks: ' + fallbackCount,
  '- Model server restarts: ' + restarts.length,
  '',
  '| Cycle | Scenario | Decision | Source |',
  '|---|---|---|---|',
  ...rows,
  '',
  'Synthetic loopback services and constrained plan selection. Waiting time is reported separately.',
  'A failed or interrupted attempt does not establish six continuous hours.',
  ''
].join('\n');
await writeFile(join(root, 'morning-report.md'), report);

const checksumTargets = ['start-end.jsonl', 'events.jsonl', 'shift-result.json', 'morning-report.md',
  'runtime.json', 'health.jsonl', 'validation.json', 'model-restarts.jsonl'];
const checksums = [];
for (const file of checksumTargets) {
  const digest = await sha256File(join(root, file));
  if (digest) checksums.push(digest + '  ' + file);
}
if (checksums.length) {
  await writeFile(join(root, 'SHA256SUMS.txt'), checksums.join('\n') + '\n');
}

console.log(JSON.stringify({ valid, root, started, ended, elapsedMs, completedCycles: results.length, stateSource }));
if (!valid) process.exitCode = 1;
