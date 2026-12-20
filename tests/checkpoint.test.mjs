import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inspectOrder } from '../src/contract.mjs';
import { runWorkflow, report } from '../src/workflow.mjs';
import { baselineRepair } from '../src/repair.mjs';

test('contract rejects renamed, mistyped, missing and incorrect responses', () => {
  const valid = { id: '123', totalAmount: 249.5, currency: 'INR' };
  assert.deepEqual(inspectOrder(200, valid), []);
  for (const body of [{ ...valid, totalAmount: '249.5' }, { id: '123', total_amount: 249.5, currency: 'INR' },
    { ...valid, totalAmount: 0 }, { ...valid, currency: undefined }, null])
    assert.ok(inspectOrder(200, body).length > 0);
  assert.ok(inspectOrder(404, valid).length > 0);
});

test('resume in a new process completes once and preserves evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nightwatch-test-'));
  try {
    const partial = await runWorkflow({ root, id: 'resume', stopAfter: 'investigated' });
    assert.equal(partial.phase, 'investigated');
    assert.ok(partial.evidence.issues.length);
    const child = spawnSync(process.execPath, ['--input-type=module', '-e',
      "import {runWorkflow} from './src/workflow.mjs'; await runWorkflow({root:process.argv[1],id:'resume'});", root],
      { cwd: process.cwd(), encoding: 'utf8', timeout: 60000 });
    assert.equal(child.status, 0, child.stderr);
    await runWorkflow({ root, id: 'resume' });
    const result = await report({ root, id: 'resume' });
    assert.equal(result.phase, 'complete');
    assert.deepEqual(result.verification.issues, []);
    assert.equal(result.events.filter(e => e.event === 'investigated').length, 1);
    assert.equal(result.events.filter(e => e.event === 'repair_attempted').length, 1);
    assert.equal(result.events.filter(e => e.event === 'verified').length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('baseline refuses unknown source and is idempotent after repair', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nightwatch-test-'));
  const file = join(root, 'orders.mjs');
  try {
    await writeFile(file, 'unexpected');
    await assert.rejects(baselineRepair(file), /Unexpected source/);
    assert.equal(await readFile(file, 'utf8'), 'unexpected');
    await writeFile(file, "return { total_amount: '249.50' };");
    await baselineRepair(file);
    const fixed = await readFile(file, 'utf8');
    await baselineRepair(file);
    assert.equal(await readFile(file, 'utf8'), fixed);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects invalid IDs and changing repair mode', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nightwatch-test-'));
  try {
    await assert.rejects(runWorkflow({ root, id: '../escape' }), /Invalid run ID/);
    await runWorkflow({ root, id: 'mode', stopAfter: 'investigated' });
    await assert.rejects(runWorkflow({ root, id: 'mode', repair: 'tirion' }), /Cannot change repair mode/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('verification detects changes after the repair checkpoint', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nightwatch-test-'));
  try {
    await runWorkflow({ root, id: 'tamper', stopAfter: 'repaired' });
    await writeFile(join(root, 'tamper', 'orders.mjs'), 'export function getOrder() { return null; }');
    await assert.rejects(runWorkflow({ root, id: 'tamper' }), /Verification failed/);
    const result = await report({ root, id: 'tamper' });
    assert.equal(result.phase, 'repaired');
    assert.ok(result.events.some(e => e.event === 'failure'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a killed worker resumes from its durable investigation checkpoint', async () => {
  const { spawn } = await import('node:child_process');
  const root = await mkdtemp(join(tmpdir(), 'nightwatch-kill-'));
  const worker = spawn(process.execPath, ['--input-type=module', '-e',
    "import {runWorkflow} from './src/workflow.mjs'; await runWorkflow({root:process.argv[1],id:'killed',onCheckpoint:async phase=>{if(phase==='investigated'){process.send('ready'); await new Promise(()=>setInterval(()=>{},1000));}}});", root],
    { cwd: process.cwd(), stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Checkpoint timeout')), 30000);
      worker.once('message', message => { clearTimeout(timer); message === 'ready' ? resolve() : reject(new Error('Unexpected message')); });
      worker.once('exit', code => { clearTimeout(timer); reject(new Error('Worker exited early: ' + code)); });
      worker.once('error', error => { clearTimeout(timer); reject(error); });
    });
    const exited = new Promise(resolve => worker.once('exit', resolve));
    worker.kill('SIGKILL');
    await exited;
    const result = await runWorkflow({ root, id: 'killed' });
    assert.equal(result.phase, 'complete');
    const evidence = await report({ root, id: 'killed' });
    assert.equal(evidence.events.filter(e => e.event === 'investigated').length, 1);
    assert.deepEqual(evidence.verification.issues, []);
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
});
