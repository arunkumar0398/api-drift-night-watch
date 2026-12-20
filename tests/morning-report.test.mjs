import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildMorningReport } from '../src/morning-report.mjs';
test('report summarizes committed evidence', async () => {
  const read = async name => JSON.parse(await readFile(new URL('../evidence/' + name, import.meta.url), 'utf8'));
  const report = buildMorningReport(await read('six-hour-live-shift.json'),
    await read('live-scenarios.json'), await read('live-worker-recovery.json'));
  assert.equal(report.shift.cycles, report.shift.verified);
  assert.ok(report.scenarios.some(s => s.outcome === 'review'));
  assert.ok(report.recovery.control.some(e => e.signal === 'SIGKILL'));
});
test('invalid evidence is rejected', () => assert.throws(() => buildMorningReport({}, {}, {})));
