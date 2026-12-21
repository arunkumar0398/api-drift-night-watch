import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cases, probeCase } from '../src/shift-scenarios.mjs';
import { planChoices, selectShiftPlan } from '../src/shift-planner.mjs';
import { applyAdapterPlan } from '../src/contract-adapter.mjs';
import { observeCase } from '../src/shift-observer.mjs';

test('policy choices cover renames, numeric conversion and envelopes', () => {
  for (const [index, expected] of [[0, { rename: { amount: 'total' } }],
    [1, { number: ['price'] }], [2, { unwrap: 'data' }]]) {
    const item = cases[index];
    const choices = planChoices(item.response, item.schema, item.policy);
    assert.deepEqual(choices[0], {});
    assert.ok(choices.some(p => JSON.stringify(p) === JSON.stringify(expected)));
    const output = applyAdapterPlan(item.response, item.schema, item.policy, expected);
    assert.equal(output.status, 200);
  }
  assert.deepEqual(planChoices({ body: null }, cases[0].schema, cases[0].policy), [{}]);
});

test('selection validates model output and retries invalid choices', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'planner-test-'));
  const executable = join(dir, 'tirion');
  const previous = process.env.TIRION_BIN;
  try {
    await writeFile(executable, '#!/usr/bin/env node\nconsole.log(\'{"choice":0}\');\n');
    await chmod(executable, 0o755);
    process.env.TIRION_BIN = executable;
    const item = cases[0];
    assert.deepEqual(await selectShiftPlan(item.response, item.schema, item.policy), { plan: { rename: { amount: 'total' } }, source: 'tirion' });
    await writeFile(executable, '#!/usr/bin/env node\nconsole.log(\'{"choice":99}\');\n');
    assert.deepEqual(await selectShiftPlan(item.response, item.schema, item.policy), { plan: { rename: { amount: 'total' } }, source: 'deterministic-fallback' });
  } finally {
    if (previous === undefined) delete process.env.TIRION_BIN;
    else process.env.TIRION_BIN = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test('scripted Omega observer probes and rejects non-loopback models', async () => {
  const item = cases[0];
  const result = await observeCase(item.response, item, 'investigator', false);
  assert.ok(result.issues.length);
  assert.deepEqual(result, await probeCase(item.response, item));
  const previous = process.env.OMEGA_MODEL_BASE_URL;
  try {
    process.env.OMEGA_MODEL_BASE_URL = 'https://example.com/v1';
    await assert.rejects(observeCase(item.response, item, 'investigator', true), /Loopback/);
  } finally {
    if (previous === undefined) delete process.env.OMEGA_MODEL_BASE_URL;
    else process.env.OMEGA_MODEL_BASE_URL = previous;
  }
});

test('a failed Tirion process is retried and recorded as a fallback', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'planner-failure-'));
  const executable = join(dir, 'tirion');
  const previous = process.env.TIRION_BIN;
  try {
    await writeFile(executable, '#!/usr/bin/env node\\nprocess.exit(1);\\n');
    await chmod(executable, 0o755);
    process.env.TIRION_BIN = executable;
    const item = cases[0];
    assert.deepEqual(await selectShiftPlan(item.response, item.schema, item.policy),
      { plan: { rename: { amount: 'total' } }, source: 'deterministic-fallback' });
  } finally {
    if (previous === undefined) delete process.env.TIRION_BIN;
    else process.env.TIRION_BIN = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
