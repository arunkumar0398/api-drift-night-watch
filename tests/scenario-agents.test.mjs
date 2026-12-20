import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgentScenarios, observeScenario } from '../src/scenario-agents.mjs';

test('Omega agents investigate and verify each approved migration', async () => {
  const results = await runAgentScenarios();
  assert.equal(results.filter(r => r.outcome === 'verified').length, 5);
  assert.equal(results.at(-1).outcome, 'review');
  for (const result of results.slice(0, 5)) {
    assert.ok(result.before.issues.length);
    assert.deepEqual(result.after.issues, []);
  }
});
test('reject unknown agent roles and providers', async () => {
  await assert.rejects(observeScenario({}, 'unknown'), /Unknown role/);
  await assert.rejects(observeScenario({}, 'investigator', 'unknown'), /Unknown provider/);
});
