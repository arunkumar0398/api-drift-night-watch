import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectResponse, proposeMigration, runScenarios } from '../src/scenarios.mjs';

test('detect and repair declared response changes over HTTP', async () => {
  const results = await runScenarios();
  assert.equal(results.length, 6);
  for (const result of results.slice(0, 5)) {
    assert.ok(result.before.issues.length, result.name);
    assert.equal(result.outcome, 'repaired', result.name);
    assert.deepEqual(result.after.issues, [], result.name);
    assert.deepEqual(result.after.body, { id: '123', totalAmount: 249.5, currency: 'INR' });
  }
  assert.equal(results[5].outcome, 'review');
  assert.equal(results[5].before.status, 503);
});

test('reject ambiguous, missing and unsafe values', () => {
  assert.throws(() => proposeMigration(200, { id: '123', totalAmount: 1, total_amount: 2 }), /Ambiguous/);
  assert.throws(() => proposeMigration(200, { id: '123', totalAmount: 'NaN' }), /Cannot safely recover/);
  assert.throws(() => proposeMigration(200, { id: '123' }), /Cannot safely recover/);
  assert.throws(() => proposeMigration(500, { id: '123' }), /Unsupported/);
  assert.ok(inspectResponse(200, []).length);
  assert.ok(inspectResponse(200, { id: '123', totalAmount: Infinity, currency: 'INR' }).length);
});
