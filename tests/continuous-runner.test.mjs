import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runRotatingShift } from '../src/rotating-shift.mjs';
import { probeCase } from '../src/shift-scenarios.mjs';

const execFileAsync = promisify(execFile);
const runnerScript = resolve('scripts/run-continuous.mjs');
const validCommit = '764b919130860e31c56cfc21871f95f20e4f194d';

test('run-continuous rejects invalid commit, ID, and shortened duration', async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [runnerScript], {
      env: { ...process.env, NIGHTWATCH_COMMIT: 'short', SHIFT_ID: 'bad-commit', SHIFT_DURATION_MS: '21660000' }
    }),
    /full commit SHA/
  );
  await assert.rejects(
    execFileAsync(process.execPath, [runnerScript], {
      env: { ...process.env, NIGHTWATCH_COMMIT: validCommit, SHIFT_ID: 'bad/id', SHIFT_DURATION_MS: '21660000' }
    }),
    /valid unique SHIFT_ID/
  );
  await assert.rejects(
    execFileAsync(process.execPath, [runnerScript], {
      env: { ...process.env, NIGHTWATCH_COMMIT: validCommit, SHIFT_ID: 'too-short', SHIFT_DURATION_MS: '1000' }
    }),
    /at least six hours/
  );
});

test('run-continuous refuses to reuse prior run state', async () => {
  const work = await mkdtemp(join(tmpdir(), 'continuous-reuse-'));
  const id = 'existing-run';
  try {
    await mkdir(join(work, 'runs/rotating', id), { recursive: true });
    await writeFile(join(work, 'runs/rotating', id, 'state.json'), '{}');
    await assert.rejects(
      execFileAsync(process.execPath, [runnerScript], {
        cwd: work,
        env: { ...process.env, NIGHTWATCH_COMMIT: validCommit, SHIFT_ID: id, SHIFT_DURATION_MS: '21660000' }
      }),
      /Prior run state already exists/
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('rotating shift records source in events.jsonl', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rotation-events-'));
  try {
    const plans = [{ rename: { amount: 'total' } }, { number: ['price'] }, { unwrap: 'data' }];
    let i = 0;
    await runRotatingShift({
      root, id: 'ev-test', cycles: 3, intervalMs: 1,
      observe: probeCase,
      propose: async () => ({ plan: plans[i++], source: 'tirion' })
    });
    const events = (await readFile(join(root, 'ev-test', 'events.jsonl'), 'utf8'))
      .trim().split('\n').map(line => JSON.parse(line));
    const completed = events.filter(e => e.event === 'cycle_completed');
    assert.equal(completed.length, 3);
    assert.ok(completed.every(e => e.source === 'tirion'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
