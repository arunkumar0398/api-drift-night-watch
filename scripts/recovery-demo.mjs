import { fork } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { report } from '../src/workflow.mjs';

const root = await mkdtemp(join(tmpdir(), 'nightwatch-recovery-'));
const workerPath = fileURLToPath(new URL('./recovery-worker.mjs', import.meta.url));
const live = process.argv.includes('--live');
const events = [];
const record = (event, details = {}) => events.push({ at: new Date().toISOString(), event, ...details });
function launch(pause) {
  const child = fork(workerPath, [], {
    env: { ...process.env, RECOVERY_ROOT: root, RECOVERY_LIVE: live ? '1' : '0', RECOVERY_PAUSE: pause ? '1' : '0' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  const closed = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal, stderr })));
  return { child, closed };
}
let active;
try {
  const first = launch(true);
  active = first.child;
  record('worker_started', { pid: active.pid });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Checkpoint timeout')), 900000);
    first.child.once('message', msg => {
      clearTimeout(timeout);
      msg.phase === 'investigated' ? resolve() : reject(new Error('Unexpected checkpoint'));
    });
    first.child.once('error', error => { clearTimeout(timeout); reject(error); });
    first.closed.then(result => { clearTimeout(timeout); reject(new Error('Worker exited early: ' + result.stderr)); });
  });
  const saved = JSON.parse(await readFile(join(root, 'recovery', 'state.json'), 'utf8'));
  if (saved.phase !== 'investigated') throw new Error('Checkpoint was not persisted');
  record('checkpoint_confirmed', { phase: saved.phase });
  active.kill('SIGKILL');
  const stopped = await first.closed;
  record('worker_stopped', { signal: stopped.signal });
  if (stopped.signal !== 'SIGKILL') throw new Error('Worker was not killed');
  const second = launch(false);
  active = second.child;
  record('worker_restarted', { pid: active.pid });
  const finished = await second.closed;
  if (finished.code !== 0) throw new Error('Resume failed: ' + finished.stderr);
  const result = await report({ root, id: 'recovery' });
  const count = event => result.events.filter(e => e.event === event).length;
  if (result.phase !== 'complete' || result.verification.issues.length ||
      count('investigated') !== 1 || count('repair_attempted') !== 1 || count('verified') !== 1)
    throw new Error('Recovery verification failed');
  record('recovery_verified', { phase: result.phase, hash: result.verification.hash });
  const evidence = { mode: live ? 'live' : 'scripted', control: events, workflow: result.events,
    verification: result.verification };
  const out = process.env.RECOVERY_OUTPUT;
  if (out) {
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'recovery.json'), JSON.stringify(evidence, null, 2) + '\n');
  } else console.log(JSON.stringify(evidence, null, 2));
} finally {
  if (active && active.exitCode === null && active.signalCode === null) active.kill('SIGKILL');
  await rm(root, { recursive: true, force: true });
}
