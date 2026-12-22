import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { validateEvidencePath, MIN_CONTINUOUS_MS } from '../src/evidence-validator.mjs';

const FROZEN_COMMIT = 'e21f9a5852952557143a0569b92637567776eb1c';
const sha256 = str => createHash('sha256').update(str).digest('hex');

async function buildValidContinuousDir(overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'nw-val-'));
  const startMs = Date.parse('2026-12-21T06:19:38.000Z');
  const elapsedMs = overrides.elapsedMs ?? 21_660_000;
  const endMs = startMs + elapsedMs;
  const startedUtc = new Date(startMs).toISOString();
  const endedUtc = new Date(endMs).toISOString();
  const commit = overrides.commit ?? FROZEN_COMMIT;
  const id = overrides.id ?? 'continuous-test-valid';

  // Synthetic test fixture matching exact schema of frozen src/shift-scenarios.mjs (NOT real run evidence)
  const results = overrides.results ?? [
    {
      name: 'orders-renamed', service: 'orders', decision: 'repair', source: 'tirion', processingMs: 30_000,
      before: { status: 200, body: { id: 'O81', amount: 15.5 }, issues: ['Missing total'] },
      plan: { rename: { amount: 'total' } },
      after: { status: 200, body: { id: 'O81', total: 15.5 }, issues: [] }
    },
    {
      name: 'products-numeric', service: 'products', decision: 'repair', source: 'tirion', processingMs: 30_000,
      before: { status: 200, body: { sku: 'P42', price: '37.25' }, issues: ['Invalid type for price'] },
      plan: { number: ['price'] },
      after: { status: 200, body: { sku: 'P42', price: 37.25 }, issues: [] }
    },
    {
      name: 'users-nested', service: 'users', decision: 'repair', source: 'deterministic-fallback', processingMs: 30_000,
      before: { status: 200, body: { data: { id: 'U19', name: 'Sam' } }, issues: ['Missing id', 'Missing name'] },
      plan: { unwrap: 'data' },
      after: { status: 200, body: { id: 'U19', name: 'Sam' }, issues: [] }
    },
    {
      name: 'orders-healthy', service: 'orders', decision: 'healthy', processingMs: 10_000,
      before: { status: 200, body: { id: 'O82', total: 9 }, issues: [] }
    },
    {
      name: 'payments-unavailable', service: 'payments', decision: 'review', processingMs: 10_000,
      before: { status: 503, body: { error: 'Unavailable' }, issues: ['Unexpected HTTP status 503', 'Missing id', 'Missing amount'] }
    },
    {
      name: 'orders-ambiguous', service: 'orders', decision: 'review', processingMs: 10_000,
      before: { status: 200, body: { id: 'O83', total: 7, amount: 8 }, issues: [] }
    }
  ];
  const totalProc = overrides.processingMs ?? 120_000;
  const waitPerCycle = Math.floor((elapsedMs - totalProc) / results.length);
  const totalWait = waitPerCycle * results.length;

  let cursor = startMs;
  const events = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    cursor += r.processingMs ?? 0;
    events.push({
      at: new Date(cursor).toISOString(),
      event: 'cycle_completed',
      name: r.name,
      decision: r.decision,
      ...(r.source ? { source: r.source } : {}),
      processingMs: r.processingMs ?? 0
    });
    if (i < results.length - 1 || totalWait > 0) {
      cursor += waitPerCycle;
      events.push({
        at: new Date(cursor).toISOString(),
        event: 'wait_completed',
        waitingMs: waitPerCycle
      });
    }
  }
  events.push({ at: endedUtc, event: 'shift_completed', processingMs: totalProc, waitingMs: totalWait });

  const finalEvents = overrides.events ?? events;

  // Health samples every 5 minutes (300,000 ms) matching scripts/run-continuous.mjs
  const health = [];
  for (let t = startMs; t <= endMs; t += 300_000) {
    health.push({
      at: new Date(t).toISOString(),
      elapsedMs: t - startMs,
      systemUptimeSec: 1200 + Math.floor((t - startMs) / 1000),
      completedCycles: results.length,
      lastScenario: results.at(-1)?.name || null,
      lastDecision: results.at(-1)?.decision || null,
      tirionSelections: results.filter(r => r.source === 'tirion').length,
      deterministicFallbacks: results.filter(r => r.source === 'deterministic-fallback').length,
      processingMs: totalProc,
      waitingMs: totalWait,
      modelHealthy: true,
      memFreeMb: 2048,
      memTotalMb: 4096,
      diskAvailMb: 10240
    });
  }
  const finalHealth = overrides.health ?? health;

  const restarts = overrides.restarts ?? [];
  const startCommit = Object.hasOwn(overrides, 'startCommit') ? overrides.startCommit : commit;
  const endCommit = Object.hasOwn(overrides, 'endCommit') ? overrides.endCommit : commit;
  const runtimeCommit = Object.hasOwn(overrides, 'runtimeCommit') ? overrides.runtimeCommit : commit;
  const validationCommit = Object.hasOwn(overrides, 'validationCommit') ? overrides.validationCommit : commit;

  const startEndEvents = overrides.startEndEvents ?? [
    { at: startedUtc, event: 'start', ...(startCommit !== undefined ? { commit: startCommit } : {}), id, durationMs: MIN_CONTINUOUS_MS, pid: 1001 },
    { at: endedUtc, event: 'end', ...(endCommit !== undefined ? { commit: endCommit } : {}), id, started: startedUtc, ended: endedUtc, elapsedMs, valid: true, stateSource: 'shift-result.json', code: 0, signal: null }
  ];

  const runtime = {
    id,
    ...(runtimeCommit !== undefined ? { commit: runtimeCommit } : {}),
    startedUtc,
    endedUtc,
    elapsedMs,
    durationTargetMs: elapsedMs,
    intervalMs: 1000,
    exitCode: 0,
    signal: null,
    interrupted: false,
    modelServerRestarts: overrides.runtimeRestartCount ?? restarts.length,
    stateSource: 'shift-result.json'
  };

  const state = {
    id,
    live: true,
    target: results.length,
    intervalMs: 1000,
    durationMs: elapsedMs,
    status: overrides.stateStatus ?? 'complete',
    results,
    processingMs: totalProc,
    waitingMs: overrides.waitingMs ?? totalWait
  };

  const validation = {
    id,
    ...(validationCommit !== undefined ? { commit: validationCommit } : {}),
    valid: true,
    status: 'complete',
    startedUtc,
    endedUtc,
    elapsedMs,
    processingMs: totalProc,
    waitingMs: totalWait,
    completedCycles: overrides.validationCycles ?? results.length,
    repairCount: results.filter(r => r.decision === 'repair').length,
    healthyCount: results.filter(r => r.decision === 'healthy').length,
    reviewCount: results.filter(r => r.decision === 'review').length,
    tirionSelections: overrides.validationTirion ?? results.filter(r => r.source === 'tirion').length,
    deterministicFallbacks: overrides.validationFallback ?? results.filter(r => r.source === 'deterministic-fallback').length,
    modelServerRestarts: restarts.length,
    stateSource: 'shift-result.json'
  };

  const files = {
    'runtime.json': JSON.stringify(runtime, null, 2) + '\n',
    'shift-result.json': JSON.stringify(state, null, 2) + '\n',
    'validation.json': JSON.stringify(validation, null, 2) + '\n',
    'start-end.jsonl': startEndEvents.map(e => JSON.stringify(e)).join('\n') + '\n',
    'events.jsonl': finalEvents.map(e => JSON.stringify(e)).join('\n') + '\n',
    'health.jsonl': finalHealth.map(h => JSON.stringify(h)).join('\n') + '\n',
    'model-restarts.jsonl': restarts.length ? restarts.map(r => JSON.stringify(r)).join('\n') + '\n' : ''
  };
  if (overrides.extraFile) {
    files[overrides.extraFile.name] = overrides.extraFile.content;
  }

  for (const [name, content] of Object.entries(files)) {
    if (content === '' && name === 'model-restarts.jsonl') continue;
    await writeFile(join(dir, name), content);
  }

  const checksumLines = Object.entries(files)
    .filter(([name, content]) => !(content === '' && name === 'model-restarts.jsonl'))
    .map(([name, content]) => `${sha256(content)}  ${name}`);
  if (overrides.tamperChecksum) {
    checksumLines[0] = '0'.repeat(64) + '  runtime.json';
  }
  await writeFile(join(dir, 'SHA256SUMS.txt'), checksumLines.join('\n') + '\n');

  return dir;
}

test('valid continuous evidence bundle passes all 14 checks', async () => {
  const dir = await buildValidContinuousDir();
  try {
    const res = await validateEvidencePath(dir, { expectedCommit: FROZEN_COMMIT });
    assert.equal(res.valid, true, JSON.stringify(res.checks.filter(c => !c.passed), null, 2));
    assert.equal(res.passedCount, 14);
    assert.equal(res.totalChecks, 14);
    assert.equal(res.summary.tirionSelections, 2);
    assert.equal(res.summary.deterministicFallbacks, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('historical split rotating summary MUST fail as non-continuous', async () => {
  const res = await validateEvidencePath(resolve('evidence/rotating-six-hour-summary.json'));
  assert.equal(res.valid, false);
  assert.ok(res.failedCheckIds.includes('single_continuous_run'), 'must reject split workflow');
});

test('historical two-session six-hour shift MUST fail as non-continuous', async () => {
  const res = await validateEvidencePath(resolve('evidence/six-hour-live-shift.json'));
  assert.equal(res.valid, false);
  assert.ok(res.failedCheckIds.includes('single_continuous_run'), 'must reject 2-session shift');
});

test('incomplete continuous snapshot MUST fail validation', async () => {
  const res = await validateEvidencePath(resolve('evidence/continuous-dec21-partial.json'));
  assert.equal(res.valid, false);
  assert.ok(res.failedCheckIds.includes('start_end_timestamps'));
  assert.ok(res.failedCheckIds.includes('minimum_elapsed_ms'));
  assert.ok(res.failedCheckIds.includes('missing_or_duplicated_events'));
});

test('short duration (< 21,600,000 ms) fails minimum_elapsed_ms', async () => {
  const dir = await buildValidContinuousDir({ elapsedMs: 10_000_000 });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('minimum_elapsed_ms'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('non-monotonic health elapsedMs fails monotonic_duration', async () => {
  const dir = await buildValidContinuousDir({
    health: [
      { at: '2026-12-21T06:20:00.000Z', elapsedMs: 1000 },
      { at: '2026-12-21T06:25:00.000Z', elapsedMs: 500 }
    ]
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('monotonic_duration'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('duplicated start event fails missing_or_duplicated_events', async () => {
  const dir = await buildValidContinuousDir({
    startEndEvents: [
      { at: '2026-12-21T06:19:38.000Z', event: 'start', commit: FROZEN_COMMIT, id: 'dup' },
      { at: '2026-12-21T06:19:39.000Z', event: 'start', commit: FROZEN_COMMIT, id: 'dup' },
      { at: '2026-12-21T12:20:38.000Z', event: 'end', commit: FROZEN_COMMIT, id: 'dup', started: '2026-12-21T06:19:38.000Z', ended: '2026-12-21T12:20:38.000Z', elapsedMs: 21_660_000 }
    ]
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('missing_or_duplicated_events'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unexplained execution gap fails unexplained_execution_gaps', async () => {
  const dir = await buildValidContinuousDir({
    health: [
      { at: '2026-12-21T06:20:00.000Z', elapsedMs: 1000 },
      { at: '2026-12-21T07:05:00.000Z', elapsedMs: 2_701_000 } // 45 min gap
    ]
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('unexplained_execution_gaps'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cycle, tirion, fallback, and restart reconciliation failures are caught', async () => {
  const dir = await buildValidContinuousDir({
    validationCycles: 99,
    validationTirion: 42,
    validationFallback: 7,
    runtimeRestartCount: 3
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('cycle_count_reconciliation'));
    assert.ok(res.failedCheckIds.includes('tirion_selection_reconciliation'));
    assert.ok(res.failedCheckIds.includes('fallback_reconciliation'));
    assert.ok(res.failedCheckIds.includes('restart_history'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('wrong commit, tampered checksum, and credential leakage are caught', async () => {
  const fakeToken = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const dir = await buildValidContinuousDir({
    tamperChecksum: true,
    extraFile: { name: 'runner.log', content: `debug header token=${fakeToken}\n` }
  });
  try {
    const res = await validateEvidencePath(dir, { expectedCommit: 'a'.repeat(40) });
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('frozen_execution_commit'));
    assert.ok(res.failedCheckIds.includes('evidence_checksums'));
    assert.ok(res.failedCheckIds.includes('credential_leakage'));
    // Ensure the secret value itself is never leaked in validator output
    assert.equal(JSON.stringify(res).includes(fakeToken), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('missing shift_completed event is rejected', async () => {
  const dir = await buildValidContinuousDir({
    events: [
      { at: '2026-12-21T06:20:08.000Z', event: 'cycle_completed', name: 'orders-renamed', decision: 'repair', source: 'tirion', processingMs: 30_000 },
      { at: '2026-12-21T06:20:38.000Z', event: 'cycle_completed', name: 'products-numeric', decision: 'repair', source: 'tirion', processingMs: 30_000 }
    ]
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('missing_or_duplicated_events'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('failed verification on repair decision is rejected even if summary says complete', async () => {
  const dir = await buildValidContinuousDir({
    results: [
      { name: 'orders-renamed', service: 'orders', decision: 'repair', source: 'tirion', processingMs: 30_000, after: { status: 200, issues: ['Missing total'] } },
      { name: 'products-numeric', service: 'products', decision: 'repair', source: 'tirion', processingMs: 30_000, after: { status: 200, issues: [] } },
      { name: 'users-nested', service: 'users', decision: 'repair', source: 'deterministic-fallback', processingMs: 30_000, after: { status: 200, issues: [] } },
      { name: 'orders-healthy', service: 'orders', decision: 'healthy', processingMs: 10_000 },
      { name: 'payments-unavailable', service: 'payments', decision: 'review', processingMs: 10_000 },
      { name: 'orders-ambiguous', service: 'orders', decision: 'review', processingMs: 10_000 }
    ]
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('cycle_count_reconciliation'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('missing intermediate health records are rejected', async () => {
  const dir = await buildValidContinuousDir({
    health: [{ at: '2026-12-21T06:20:00.000Z', elapsedMs: 1000 }]
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('unexplained_execution_gaps'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('omitting core file from SHA256SUMS.txt is rejected', async () => {
  const dir = await buildValidContinuousDir();
  try {
    await writeFile(join(dir, 'SHA256SUMS.txt'), `${sha256(await (await import('node:fs/promises')).readFile(join(dir, 'runtime.json'), 'utf8'))}  runtime.json\n`);
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('evidence_checksums'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('all-fallback run with zero Tirion selections is rejected', async () => {
  const dir = await buildValidContinuousDir({
    results: [
      { name: 'orders-renamed', service: 'orders', decision: 'repair', source: 'deterministic-fallback', processingMs: 30_000 },
      { name: 'products-numeric', service: 'products', decision: 'repair', source: 'deterministic-fallback', processingMs: 30_000 }
    ]
  });
  try {
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('tirion_selection_reconciliation'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('reordered timestamps, truncated JSONL, and handoff events are rejected', async () => {
  const dir = await buildValidContinuousDir({
    events: [
      { at: '2026-12-21T07:00:00.000Z', event: 'cycle_completed', name: 'a', decision: 'repair', source: 'tirion', processingMs: 1000 },
      { at: '2026-12-21T06:30:00.000Z', event: 'handoff', from: 'seg1', to: 'seg2' },
      { at: '2026-12-21T12:20:38.000Z', event: 'shift_completed', processingMs: 1000, waitingMs: 0 }
    ]
  });
  try {
    await writeFile(join(dir, 'events.jsonl'), '{"broken": \n', { flag: 'a' });
    const res = await validateEvidencePath(dir);
    assert.equal(res.valid, false);
    assert.ok(res.failedCheckIds.includes('single_continuous_run'));
    assert.ok(res.failedCheckIds.includes('monotonic_duration'));
    assert.ok(res.failedCheckIds.includes('missing_or_duplicated_events'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('distinguishes official eligibility checks from internal quality checks', async () => {
  const dir = await buildValidContinuousDir();
  try {
    const res = await validateEvidencePath(dir, { expectedCommit: FROZEN_COMMIT });
    assert.ok(res.checks.some(c => c.category === 'official_eligibility'));
    assert.ok(res.checks.some(c => c.category === 'internal_quality'));
    assert.ok(res.thresholds?.minElapsedMs === MIN_CONTINUOUS_MS);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --- Verification evidence regression tests (Checkpoint 4) ---
const validBaseResults = () => [
  { name: 'orders-renamed', service: 'orders', decision: 'repair', source: 'tirion', processingMs: 30_000, after: { status: 200, body: { id: 'O81', total: 15.5 }, issues: [] } },
  { name: 'products-numeric', service: 'products', decision: 'repair', source: 'tirion', processingMs: 30_000, after: { status: 200, body: { sku: 'P42', price: 37.25 }, issues: [] } },
  { name: 'users-nested', service: 'users', decision: 'repair', source: 'deterministic-fallback', processingMs: 30_000, after: { status: 200, body: { id: 'U19', name: 'Sam' }, issues: [] } },
  { name: 'orders-healthy', service: 'orders', decision: 'healthy', processingMs: 10_000 },
  { name: 'payments-unavailable', service: 'payments', decision: 'review', processingMs: 10_000 },
  { name: 'orders-ambiguous', service: 'orders', decision: 'review', processingMs: 10_000 }
];

for (const [label, mutator] of [
  ['missing after object', r => { delete r[0].after; }],
  ['null after object', r => { r[0].after = null; }],
  ['missing HTTP status', r => { delete r[0].after.status; }],
  ['missing issues array', r => { delete r[0].after.issues; }],
  ['non-empty issues array', r => { r[0].after.issues = ['Missing total']; }],
  ['missing required response body', r => { delete r[0].after.body; }],
  ['missing scenario field in response body', r => { delete r[0].after.body.total; }]
]) {
  test(`verification rejects repair with ${label}`, async () => {
    const results = validBaseResults();
    mutator(results);
    const dir = await buildValidContinuousDir({ results });
    try {
      const res = await validateEvidencePath(dir, { expectedCommit: FROZEN_COMMIT });
      assert.equal(res.valid, false);
      assert.ok(res.failedCheckIds.includes('cycle_count_reconciliation'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test('verification accepts valid repairs alongside healthy and review decisions without after', async () => {
  const dir = await buildValidContinuousDir({ results: validBaseResults() });
  try {
    const res = await validateEvidencePath(dir, { expectedCommit: FROZEN_COMMIT });
    assert.equal(res.valid, true, JSON.stringify(res.checks.filter(c => !c.passed), null, 2));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --- Commit provenance regression tests (Checkpoint 4) ---
for (const [label, override] of [
  ['missing start commit', { startCommit: undefined }],
  ['missing end commit', { endCommit: undefined }],
  ['missing runtime commit', { runtimeCommit: undefined }],
  ['missing validation commit', { validationCommit: undefined }],
  ['different valid-looking commit identifiers', { endCommit: 'b'.repeat(40) }],
  ['invalid SHA length', { runtimeCommit: 'e21f9a5' }],
  ['incorrect expected commit', {}]
]) {
  test(`commit provenance rejects ${label}`, async () => {
    const dir = await buildValidContinuousDir(override);
    try {
      const expected = label === 'incorrect expected commit' ? 'c'.repeat(40) : FROZEN_COMMIT;
      const res = await validateEvidencePath(dir, { expectedCommit: expected });
      assert.equal(res.valid, false);
      assert.ok(res.failedCheckIds.includes('frozen_execution_commit'), `expected frozen_execution_commit failure for ${label}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test('frozen runner schema compatibility with model restart log passes 14/14 checks', async () => {
  const dir = await buildValidContinuousDir({
    restarts: [
      { at: '2026-12-21T08:10:00Z', event: 'model_server_restart', restartCount: 1, previousPid: '2200', memAvailableKb: 1850000 }
    ]
  });
  try {
    const res = await validateEvidencePath(dir, { expectedCommit: FROZEN_COMMIT });
    assert.equal(res.valid, true, JSON.stringify(res.checks.filter(c => !c.passed), null, 2));
    assert.equal(res.passedCount, 14);
    assert.equal(res.summary.modelServerRestarts, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
