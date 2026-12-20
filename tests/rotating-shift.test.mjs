import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cases, probeCase, classify } from '../src/shift-scenarios.mjs';
import { runRotatingShift } from '../src/rotating-shift.mjs';

test('rotation repairs three services and queues unsafe cases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rotation-'));
  const plans = [{ rename: { amount: 'total' } }, { number: ['price'] }, { unwrap: 'data' }];
  let count = 0;
  try {
    const options = { root, id: 'test', cycles: 6, intervalMs: 1,
      observe: probeCase, propose: async () => plans[count++] };
    const state = await runRotatingShift(options);
    assert.deepEqual(state.results.map(r => r.decision), ['repair', 'repair', 'repair', 'healthy', 'review', 'review']);
    assert.equal(count, 3);
    assert.ok(state.processingMs > 0 && state.waitingMs > 0);
    assert.deepEqual(await runRotatingShift(options), state);
    assert.equal(classify({ status: 503 }, cases[4]), 'review');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('duration mode accounts for processing and bounded waiting and checks resume settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rotation-duration-'));
  try {
    const options = { root, id: 'duration', durationMs: 40, intervalMs: 100,
      observe: probeCase, propose: async before => before.body.amount !== undefined
        ? { rename: { amount: 'total' } } : before.body.price !== undefined
          ? { number: ['price'] } : { unwrap: 'data' } };
    const state = await runRotatingShift(options);
    assert.equal(state.status, 'complete');
    assert.ok(state.processingMs + state.waitingMs >= 40);
    assert.ok(state.results.length >= 1);
    assert.deepEqual(await runRotatingShift(options), state);
    await assert.rejects(runRotatingShift({ ...options, durationMs: 41 }), /settings/);
    await assert.rejects(runRotatingShift({ ...options, id: 'bad', durationMs: -1 }), /configuration/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
