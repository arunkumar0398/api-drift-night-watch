import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildMorningReport, buildDashboardReport } from '../src/morning-report.mjs';
const read = async name => JSON.parse(await readFile(new URL('../evidence/' + name, import.meta.url), 'utf8'));
test('report summarizes committed evidence', async () => {
  const report = buildMorningReport(await read('six-hour-live-shift.json'),
    await read('live-scenarios.json'), await read('live-worker-recovery.json'));
  assert.equal(report.shift.cycles, report.shift.verified);
  assert.ok(report.scenarios.some(s => s.outcome === 'review'));
  assert.ok(report.recovery.control.some(e => e.signal === 'SIGKILL'));
});
test('invalid evidence is rejected', () => assert.throws(() => buildMorningReport({}, {}, {})));
test('dashboard report separates historical, frozen, and final SonarQube states and preserves nulls', async () => {
  const report = buildDashboardReport({
    continuous: { partial: await read('continuous-dec21-partial.json') },
    pilot: await read('rotating-model-selection.json'),
    rotatingSummary: await read('rotating-six-hour-summary.json'),
    legacyShift: await read('six-hour-live-shift.json'),
    scenarios: await read('live-scenarios.json'),
    recovery: await read('live-worker-recovery.json')
  });
  assert.equal(report.datasets.continuous.status, 'incomplete');
  assert.equal(report.datasets.continuous.elapsedMs, null);
  assert.equal(report.datasets.pilot.tirionSelections, 3);
  assert.equal(report.datasets.pilot.services.length, 4);
  assert.equal(report.datasets.rotatingSplit.isContinuousSingleRun, false);
  assert.equal(report.datasets.legacyShift.isContinuousSingleRun, false);
  assert.equal(report.qualityGate.historical.status, 'passed-historical');
  assert.equal(report.qualityGate.frozen.coveragePct, null);
  assert.equal(report.qualityGate.final.status, 'passed-main');
  assert.equal(report.qualityGate.final.commit, 'be501c1a4d9934c3fdd5974e25f5a4fbe0c5d632');
});
test('dashboard report handles completed continuous run bundle', () => {
  const report = buildDashboardReport({
    continuous: {
      runtime: { id: 'c1', commit: 'a'.repeat(40), startedUtc: '2026-12-21T00:00:00.000Z', endedUtc: '2026-12-21T06:01:00.000Z', elapsedMs: 21660000, modelName: 'Qwen3-1.7B' },
      state: {
        id: 'c1', status: 'complete', processingMs: 120000, waitingMs: 21540000,
        results: [
          { name: 'orders-renamed', service: 'orders', decision: 'repair', source: 'tirion', processingMs: 60000 },
          { name: 'orders-healthy', service: 'orders', decision: 'healthy', processingMs: 30000 },
          { name: 'payments-unavailable', service: 'payments', decision: 'review', before: { status: 503 }, processingMs: 30000 }
        ]
      },
      validation: { status: 'complete' },
      restarts: []
    }
  });
  assert.equal(report.datasets.continuous.status, 'complete');
  assert.equal(report.datasets.continuous.verifiedRepairs, 1);
  assert.equal(report.datasets.continuous.healthyResponses, 1);
  assert.equal(report.datasets.continuous.reviewQueue, 1);
  assert.equal(report.datasets.continuous.services.length, 2);
});
test('dashboard report accurately aggregates verified continuous-20261221-133210 without double-counting historical runs', async () => {
  const base = new URL('../evidence/continuous/continuous-20261221-133210/', import.meta.url);
  const readC = async name => JSON.parse(await readFile(new URL(name, base), 'utf8'));
  const healthText = await readFile(new URL('health.jsonl', base), 'utf8');
  const health = healthText.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const startEndText = await readFile(new URL('start-end.jsonl', base), 'utf8');
  const startEnd = startEndText.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const eventsText = await readFile(new URL('events.jsonl', base), 'utf8');
  const events = eventsText.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const report = buildDashboardReport({
    continuous: {
      runtime: await readC('runtime.json'),
      state: await readC('shift-result.json'),
      validation: await readC('validation.json'),
      restarts: [],
      health,
      startEnd,
      events
    },
    pilot: await read('rotating-model-selection.json'),
    rotatingSummary: await read('rotating-six-hour-summary.json'),
    legacyShift: await read('six-hour-live-shift.json')
  });
  const c = report.datasets.continuous;
  assert.equal(c.id, 'continuous-20261221-133210');
  assert.equal(c.status, 'complete');
  assert.equal(c.completedCycles, 61);
  assert.equal(c.verifiedRepairs, 31);
  assert.equal(c.healthyResponses, 10);
  assert.equal(c.reviewQueue, 20);
  assert.equal(c.verifiedRepairs + c.healthyResponses + c.reviewQueue, c.completedCycles);
  assert.equal(c.tirionSelections, 31);
  assert.equal(c.deterministicFallbacks, 0);
  assert.equal(c.processingMs, 5266580);
  assert.equal(c.waitingMs, 18133501);
  assert.equal(c.scenarios.length, 6);
  assert.equal(c.heartbeatSummary.totalSamples, 390);
  assert.equal(c.heartbeatSummary.healthySamples, 389);
  assert.equal(c.heartbeatSummary.unhealthySamples, 1);
  assert.equal(c.heartbeatSummary.finalShutdownSampleExpected, true);
  // Historical runs remain strictly separated from continuous qualification counts.
  assert.equal(report.datasets.pilot.isContinuousSingleRun, false);
  assert.equal(report.datasets.rotatingSplit.isContinuousSingleRun, false);
  assert.equal(report.datasets.legacyShift.isContinuousSingleRun, false);
  assert.equal(report.qualityGate.frozen.status, 'passed');
});

