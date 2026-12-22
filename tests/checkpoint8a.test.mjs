import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildDashboardReport } from '../src/morning-report.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CONT_DIR = path.join(ROOT, 'evidence/continuous/continuous-20261221-133210');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function readJsonl(p) {
  return fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function loadEmbeddedReport() {
  const html = fs.readFileSync(path.join(ROOT, 'dashboard/index.html'), 'utf8');
  const m = html.match(/const REPORT = (\{[\s\S]*?\});\r?\n/);
  assert.ok(m, 'dashboard/index.html must embed const REPORT = {...}; JSON');
  return { html, report: JSON.parse(m[1]) };
}

test('continuous dataset contains exact recorded scenario outcomes with no legacy contamination', () => {
  const { report } = loadEmbeddedReport();
  const cont = report.datasets.continuous;
  assert.ok(cont, 'continuous dataset must exist');
  assert.equal(cont.completedCycles, 61);
  assert.equal(cont.verifiedRepairs, 31);
  assert.equal(cont.healthyResponses, 10);
  assert.equal(cont.reviewQueue, 20);
  assert.equal(cont.tirionSelections, 31);
  assert.equal(cont.deterministicFallbacks, 0);

  const byScenario = new Map();
  for (const r of cont.results) {
    const key = `${r.name}:${r.decision}`;
    byScenario.set(key, (byScenario.get(key) || 0) + 1);
  }
  assert.equal(byScenario.get('orders-renamed:repair'), 11);
  assert.equal(byScenario.get('products-numeric:repair'), 10);
  assert.equal(byScenario.get('users-nested:repair'), 10);
  assert.equal(byScenario.get('orders-healthy:healthy'), 10);
  assert.equal(byScenario.get('payments-unavailable:review'), 10);
  assert.equal(byScenario.get('orders-ambiguous:review'), 10);

  const serializedCont = JSON.stringify(cont.results);
  assert.equal(serializedCont.includes('249.5'), false, 'continuous dataset must not include legacy 249.5 fixture');
});

test('historical datasets remain isolated from continuous qualification', () => {
  const { report } = loadEmbeddedReport();
  const cont = report.datasets.continuous;
  const pilot = report.datasets.pilot;
  assert.ok(pilot, 'pilot dataset must exist');
  assert.notEqual(cont.id, pilot.id);
  assert.equal(cont.results.length, 61);
  assert.equal(pilot.isContinuousSingleRun, false);
  assert.equal(report.datasets.rotatingSplit.isContinuousSingleRun, false);
  assert.equal(report.datasets.legacyShift.isContinuousSingleRun, false);
});

test('dashboard template derives scenarios strictly from selected dataset and supports heartbeat keyboard focus', () => {
  const tpl = fs.readFileSync(path.join(ROOT, 'dashboard/template.html'), 'utf8');
  assert.equal(tpl.includes('REPORT.scenarios'), false, 'template must not fall back to global REPORT.scenarios');
  assert.equal(tpl.includes('REPORT.datasets[activeKey]'), true);
  assert.equal(tpl.includes("bar.addEventListener('focus'"), true, 'heartbeat SVG bars must support keyboard focus');
});

test('heartbeat summary accurately captures 390 samples, 389 healthy, and verified expected post-shutdown sample', () => {
  const { report } = loadEmbeddedReport();
  const hb = report.datasets.continuous.heartbeatSummary;
  assert.ok(hb, 'heartbeatSummary must be present');
  assert.equal(hb.totalSamples, 390);
  assert.equal(hb.healthySamples, 389);
  assert.equal(hb.unhealthySamples, 1);
  assert.equal(hb.finalShutdownSampleExpected, true);
  assert.equal(hb.shutdownClassification, 'expected-post-shutdown');
  assert.equal(hb.cleanEndEventVerified, true);
  assert.equal(hb.memoryReleasedOnExit, true);
  assert.ok(hb.maxHeartbeatGapMs > 59000 && hb.maxHeartbeatGapMs < 65000);
});

test('unexpected final unhealthy sample is classified as unexplained without shutdown evidence', () => {
  const built = buildDashboardReport({
    continuous: {
      runtime: {
        runId: 'test-unexplained',
        startedUtc: '2026-12-21T00:00:00.000Z',
        endedUtc: '2026-12-21T00:10:00.000Z',
        elapsedMs: 600000
      },
      state: {
        status: 'complete',
        processingMs: 10000,
        waitingMs: 590000,
        results: [{ name: 'orders-healthy', service: 'orders', decision: 'healthy', processingMs: 10000 }]
      },
      validation: { valid: true, status: 'complete', checks: [] },
      health: [
        { at: '2026-12-21T00:01:00.000Z', modelHealthy: true, completedCycles: 1, memTotalMb: 8000, memFreeMb: 5000 },
        { at: '2026-12-21T00:09:59.500Z', modelHealthy: false, completedCycles: 1, memTotalMb: 8000, memFreeMb: 5000 }
      ],
      startEnd: [{ event: 'end', code: 0, valid: true }],
      events: []
    }
  });
  const hb = built.datasets.continuous.heartbeatSummary;
  assert.equal(hb.finalShutdownSampleExpected, false);
  assert.equal(hb.shutdownClassification, 'unexplained');
});

test('missing heartbeat samples produce null summary honestly', () => {
  const built = buildDashboardReport({
    continuous: {
      runtime: { runId: 'test-no-hb', startedUtc: null, endedUtc: null, elapsedMs: null },
      state: { status: 'complete', results: [] },
      validation: { valid: false, status: 'incomplete', checks: [] },
      health: []
    }
  });
  assert.equal(built.datasets.continuous.heartbeatSummary, null);
});

test('processing and waiting totals reconcile against continuous cycle_completed events, shift-result, and runtime', () => {
  const shiftResult = readJson(path.join(CONT_DIR, 'shift-result.json'));
  const runtime = readJson(path.join(CONT_DIR, 'runtime.json'));
  const events = readJsonl(path.join(CONT_DIR, 'events.jsonl'));
  const sumEvents = events
    .filter((e) => e.event === 'cycle_completed')
    .reduce((acc, e) => acc + (e.processingMs || 0), 0);
  assert.equal(shiftResult.processingMs, sumEvents);
  assert.equal(shiftResult.processingMs, 5266580);
  assert.equal(shiftResult.waitingMs, 18133501);
  assert.equal(runtime.elapsedMs, 23407233);
  assert.ok(shiftResult.processingMs + shiftResult.waitingMs <= runtime.elapsedMs);
});

test('human review queue contains exactly 20 escalations (10 outages + 10 ambiguous)', () => {
  const { report } = loadEmbeddedReport();
  const reviews = report.datasets.continuous.results.filter((r) => r.decision === 'review');
  assert.equal(reviews.length, 20);
  assert.equal(reviews.filter((r) => r.name === 'payments-unavailable').length, 10);
  assert.equal(reviews.filter((r) => r.name === 'orders-ambiguous').length, 10);
});

test('continuous evidence SHA256SUMS.txt manifest exists and references all 7 core files', () => {
  const manifestPath = path.join(CONT_DIR, 'SHA256SUMS.txt');
  assert.equal(fs.existsSync(manifestPath), true);
  const lines = fs.readFileSync(manifestPath, 'utf8').trim().split('\n').filter(Boolean);
  assert.equal(lines.length, 7);
  for (const line of lines) {
    const [, filename] = line.trim().split(/\s+/);
    assert.equal(fs.existsSync(path.join(CONT_DIR, filename)), true, `missing manifested file ${filename}`);
  }
});

test('all relative markdown links in README.md resolve on disk', () => {
  const md = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
  const broken = [];
  let match;
  while ((match = linkRe.exec(md)) !== null) {
    const target = match[1].trim();
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const clean = target.split('#')[0];
    if (!fs.existsSync(path.resolve(ROOT, clean))) {
      broken.push(target);
    }
  }
  assert.deepEqual(broken, [], `broken README links: ${broken.join(', ')}`);
});

test('quality gate distinguishes frozen qualification CI from merged main evidence commit', () => {
  const { report } = loadEmbeddedReport();
  const qg = report.qualityGate;
  assert.ok(qg.frozen, 'frozen quality gate entry required');
  assert.equal(qg.frozen.status, 'passed');
  assert.equal(qg.frozen.ciRunUrl.includes('50741807016'), true);
  assert.ok(qg.final, 'final quality gate entry required');
  assert.equal(qg.final.status, 'passed-main');
  assert.equal(qg.final.commit, 'be501c1a4d9934c3fdd5974e25f5a4fbe0c5d632');
  assert.equal(qg.final.ciRunUrl.includes('50960484539'), true);
});

test('public progress-snapshots-inventory.txt does not expose private GCS bucket URI', () => {
  const inv = fs.readFileSync(path.join(CONT_DIR, 'progress-snapshots-inventory.txt'), 'utf8');
  assert.equal(inv.includes('gs://nightwatch-evidence-'), false);
  assert.equal(inv.includes('TOTAL: 25 objects'), true);
});
