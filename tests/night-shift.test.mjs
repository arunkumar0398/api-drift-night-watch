import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runShift } from '../src/night-shift.mjs';
import { verify } from '../src/verify.mjs';

const result = { phase: 'complete', verification: { issues: [], hash: 'test-hash' } };
test('offline shift records cycles and elapsed time without claiming live qualification', async () => {
  const root = await mkdtemp(join(tmpdir(), 'shift-test-'));
  let time = 0;
  const ids = [];
  try {
    const state = await runShift({ root, durationMs: 100, intervalMs: 40,
      now: () => time, sleep: async ms => { time += ms; },
      workflow: async ({ id, investigator, repair }) => {
        ids.push(id);
        assert.equal(investigator, 'scripted');
        assert.equal(repair, 'baseline');
        return result;
      } });
    assert.equal(state.status, 'complete');
    assert.equal(state.activeMs, 100);
    assert.equal(state.sixHourLiveCandidate, false);
    assert.deepEqual(ids, ['night-shift-1', 'night-shift-2', 'night-shift-3']);
    const log = await readFile(join(root, 'shifts/night-shift/events.jsonl'), 'utf8');
    assert.equal(log.trim().split('\n').map(JSON.parse).filter(e => e.event === 'cycle_completed').length, 3);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('paused shifts resume without counting downtime and reject changed settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'shift-resume-'));
  const controller = new AbortController();
  let time = 0;
  const options = { root, durationMs: 100, intervalMs: 40, now: () => time,
    workflow: async () => result };
  try {
    const paused = await runShift({ ...options, signal: controller.signal,
      sleep: async ms => { time += ms; controller.abort(); } });
    assert.equal(paused.status, 'paused');
    assert.equal(paused.activeMs, 40);
    time += 10000;
    await assert.rejects(runShift({ ...options, live: true }), /Cannot change/);
    const done = await runShift({ ...options, sleep: async ms => { time += ms; } });
    assert.equal(done.activeMs, 100);
    assert.equal(done.status, 'complete');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('failed cycle retains pending ID and concurrent writers are refused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'shift-fail-'));
  try {
    await assert.rejects(runShift({ root, workflow: async () => { throw new Error('provider unavailable'); } }), /provider unavailable/);
    const state = JSON.parse(await readFile(join(root, 'shifts/night-shift/state.json'), 'utf8'));
    assert.equal(state.status, 'failed');
    assert.equal(state.pending, 'night-shift-1');
    await mkdir(join(root, 'shifts/night-shift/writer.lock'));
    await assert.rejects(runShift({ root }), { code: 'EEXIST' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('verifier rejects unknown providers', async () => {
  await assert.rejects(verify('/unused', { provider: 'unknown' }), /Unknown verifier provider/);
});
