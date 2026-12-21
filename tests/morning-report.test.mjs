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
  assert.equal(report.qualityGate.final.status, 'pending');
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
