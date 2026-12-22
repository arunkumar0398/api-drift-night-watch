import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveReview, replayResolution } from '../src/review-resolver.mjs';
import { cases } from '../src/shift-scenarios.mjs';

const execFileAsync = promisify(execFile);

const mockSchema = {
  type: 'object',
  required: ['id', 'total'],
  properties: {
    id: { type: 'string' },
    total: { type: 'number' },
    optionalField: { type: 'string' }
  }
};

const mockPolicy = {
  status: 200,
  aliases: {
    total: ['amount']
  }
};

const trustedOpts = { schema: mockSchema, policy: mockPolicy };

const makePendingItem = () => ({
  name: 'orders-ambiguous',
  service: 'orders',
  decision: 'review',
  before: {
    status: 200,
    body: { id: 'O83', total: 7, amount: 8, extra: 'info' },
    issues: []
  }
});

const makeUnavailableItem = () => ({
  name: 'payments-unavailable',
  service: 'payments',
  decision: 'review',
  before: {
    status: 503,
    body: { error: 'Unavailable' },
    issues: ['Unexpected HTTP status 503', 'Missing id', 'Missing amount']
  }
});

const unavailableOpts = {
  schema: {
    type: 'object',
    required: ['id', 'amount'],
    properties: {
      id: { type: 'string' },
      amount: { type: 'number' }
    }
  },
  policy: { status: 200 }
};

test('Requirement 1 & 2: Accept a pending API contract review item and an explicit reviewer decision (approval & rejection)', () => {
  const item = makePendingItem();
  const approvedResult = resolveReview(item, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts);
  assert.equal(approvedResult.decision, 'approved');
  assert.equal(approvedResult.name, 'orders-ambiguous');
  assert.equal(approvedResult.service, 'orders');

  const rejectedResult = resolveReview(item, { action: 'reject', reason: 'Confirmed incorrect data format' });
  assert.equal(rejectedResult.decision, 'rejected');
  assert.equal(rejectedResult.reason, 'Confirmed incorrect data format');
});

test('Requirement 3: Approval requires a valid mapping from an observed response field to a required contract field', () => {
  const item = makePendingItem();
  const result = resolveReview(item, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts);
  assert.equal(result.decision, 'approved');
  assert.deepEqual(result.after.body, { id: 'O83', total: 8, extra: 'info' });
});

test('Requirement 4: Reject unknown source fields and invalid destinations', () => {
  const item = makePendingItem();
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { non_existent_source: 'total' } }, trustedOpts), /Unknown source field in mapping/);
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { amount: 'non_existent_destination' } }, trustedOpts), /Invalid destination field in mapping/);
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { extra: 'optionalField' } }, trustedOpts), /is not a required contract field/);
});

test('Requirement 5: Reject malformed or ambiguous mappings', () => {
  const item = makePendingItem();
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: 'amount:total' }, trustedOpts), /Approval requires a valid mapping object/);
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: {} }, trustedOpts), /Approval mapping cannot be empty/);
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { amount: '' } }, trustedOpts), /Mapping keys and values must be non-empty strings/);
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { '': 'total' } }, trustedOpts), /Mapping keys and values must be non-empty strings/);
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { amount: 'total', total: 'total' } }, trustedOpts), /Ambiguous mapping: multiple source fields map to the same destination field/);
});

test('Requirement 6: Rejection requires a meaningful non-empty reason', () => {
  const item = makePendingItem();
  assert.throws(() => resolveReview(item, { action: 'reject' }), /Rejection requires a meaningful non-empty reason/);
  assert.throws(() => resolveReview(item, { action: 'reject', reason: '' }), /Rejection requires a meaningful non-empty reason/);
  assert.throws(() => resolveReview(item, { action: 'reject', reason: '   \n  ' }), /Rejection requires a meaningful non-empty reason/);
});

test('Requirement 7: Prevent resolution of previously resolved items', () => {
  const item = makePendingItem();
  item.decision = 'approved';
  assert.throws(() => resolveReview(item, { action: 'reject', reason: 'Should fail' }), /already been resolved/);

  item.decision = 'rejected';
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts), /already been resolved/);

  const item2 = makePendingItem();
  item2.resolved = true;
  assert.throws(() => resolveReview(item2, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts), /already been resolved/);
});

test('Requirement 8: Do not mutate the original review item', () => {
  const item = makePendingItem();
  const result = resolveReview(item, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts);
  assert.notEqual(result.before, item.before);
  assert.notEqual(result.before.body, item.before.body);
  assert.equal(item.decision, 'review');
  assert.equal(item.before.body.amount, 8);
  assert.deepEqual(item.before.body, { id: 'O83', total: 7, amount: 8, extra: 'info' });
});

test('Requirement 9: Do not attempt schema repair for unavailable upstream HTTP services such as HTTP 503', () => {
  const item = makeUnavailableItem();
  const rejectionResult = resolveReview(item, { action: 'reject', reason: 'Service is down' });
  assert.equal(rejectionResult.decision, 'rejected');
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { error: 'amount' } }, unavailableOpts), /unavailable upstream HTTP service/);
});

test('Requirement 10: Produce an auditable resolution result', () => {
  const item = makePendingItem();
  const result = resolveReview(item, { action: 'approve', mapping: { amount: 'total' }, resolvedBy: 'test-reviewer' }, trustedOpts);
  assert.equal(result.name, 'orders-ambiguous');
  assert.equal(result.service, 'orders');
  assert.equal(result.decision, 'approved');
  assert.deepEqual(result.mapping, { amount: 'total' });
  assert.equal(result.resolved, true);
  assert.equal(result.resolvedBy, 'test-reviewer');
  assert.ok(!Number.isNaN(Date.parse(result.resolvedAt)));
  assert.deepEqual(result.plan.rename, { amount: 'total' });
  assert.equal(result.after.status, 200);
  assert.deepEqual(result.after.body, { id: 'O83', total: 8, extra: 'info' });
});

test('Regression: Replay mechanism for approved resolutions in orders-ambiguous', () => {
  const item = makePendingItem();
  const originalResponse = { status: 200, body: { id: 'O83', total: 7, amount: 8, extra: 'info' } };
  const resolution = resolveReview(item, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts);

  assert.deepEqual(resolution.conflictResolution.deleteDestinations, ['total']);
  const reloadedResolution = JSON.parse(JSON.stringify(resolution));
  const replayedResponse = replayResolution(originalResponse, reloadedResolution, trustedOpts);
  assert.deepEqual(replayedResponse, resolution.after);

  const incompleteResolution = { ...reloadedResolution, conflictResolution: { deleteDestinations: [] } };
  assert.throws(() => replayResolution(originalResponse, incompleteResolution, trustedOpts), /Unapproved or ambiguous rename/);
});

test('Regression: Replay and resolve validations on payments-unavailable scenario', () => {
  const item = makeUnavailableItem();
  assert.throws(() => resolveReview(item, { action: 'approve', mapping: { error: 'amount' } }, unavailableOpts), /unavailable upstream HTTP service/);
  const fakeResolution = { decision: 'approved', mapping: { error: 'amount' }, plan: { rename: { error: 'amount' } }, conflictResolution: { deleteDestinations: [] } };
  assert.throws(() => replayResolution(item.before, fakeResolution, unavailableOpts), /unavailable upstream HTTP service/);
});

test('Regression: Input validation and security restrictions in replayResolution', () => {
  const item = makePendingItem();
  const resolution = resolveReview(item, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts);

  assert.throws(() => replayResolution(item.before, resolution, {}), /Trusted schema context/);
  assert.throws(() => replayResolution(item.before, resolution, { schema: mockSchema }), /Trusted policy context/);

  const originalResponse = { status: 200, body: { id: 'O83', total: 7, amount: 8, extra: 'info' } };
  const responseClone = structuredClone(originalResponse);
  replayResolution(originalResponse, resolution, trustedOpts);
  assert.deepEqual(originalResponse, responseClone);

  assert.throws(() => replayResolution(originalResponse, { ...resolution, mapping: { amount: 'non_existent_field' } }, trustedOpts), /Invalid destination field in mapping/);
  assert.throws(() => replayResolution(originalResponse, { ...resolution, conflictResolution: { deleteDestinations: ['id'] } }, trustedOpts), /not an active mapping destination/);
});

test('Hardening Defect 4: Strictly reject item-supplied schema/policy without trusted options', () => {
  const itemWithUntrustedContext = {
    ...makePendingItem(),
    schema: mockSchema,
    policy: mockPolicy
  };
  const decision = { action: 'approve', mapping: { amount: 'total' } };

  // Must NOT fall back to item.schema or item.policy
  assert.throws(() => resolveReview(itemWithUntrustedContext, decision, {}), /Schema is required for approval/);
  assert.throws(() => resolveReview(itemWithUntrustedContext, decision, { schema: mockSchema }), /Policy is required for approval/);

  // Must reject reviewer-supplied overrides in decision
  assert.throws(() => resolveReview(itemWithUntrustedContext, { ...decision, schema: mockSchema }, trustedOpts), /Reviewer-supplied schema or policy overrides are not allowed/);
  assert.throws(() => resolveReview(itemWithUntrustedContext, { ...decision, policy: mockPolicy }, trustedOpts), /Reviewer-supplied schema or policy overrides are not allowed/);
});

test('Hardening: Ensure persisted approval records are strictly consistent on replay', () => {
  const item = makePendingItem();
  const originalResponse = { status: 200, body: { id: 'O83', total: 7, amount: 8, extra: 'info' } };
  const resolution = resolveReview(item, { action: 'approve', mapping: { amount: 'total' } }, trustedOpts);

  assert.throws(() => replayResolution(originalResponse, { ...resolution, resolved: false }, trustedOpts), /must be resolved/);
  assert.throws(() => replayResolution(originalResponse, { ...resolution, plan: { ...resolution.plan, unwrap: 'data' } }, trustedOpts), /Inconsistent resolution record|Mapping validation failed/);
  assert.throws(() => replayResolution(originalResponse, { ...resolution, mapping: { id: 'total' } }, trustedOpts), /Inconsistent resolution record|Mapping validation failed/);
  assert.throws(() => replayResolution(originalResponse, { ...resolution, after: { ...resolution.after, status: 500 } }, trustedOpts), /recorded result after state does not match/);
  assert.throws(() => replayResolution(originalResponse, { ...resolution, conflictResolution: { deleteDestinations: [] } }, trustedOpts), /Inconsistent resolution record|Unapproved or ambiguous rename/);
  assert.throws(() => replayResolution({ status: 200, body: { id: 'O83', total: 7, amount: 999, extra: 'info' } }, resolution, trustedOpts), /does not match the approved record before state/);
});

test('Historical dataset: All 20 review records (10 orders-ambiguous replay, 10 payments-unavailable refused)', async () => {
  const shift = JSON.parse(await readFile('evidence/continuous/continuous-20261221-133210/shift-result.json', 'utf8'));
  const reviews = shift.results.filter(r => r.decision === 'review');
  assert.equal(reviews.length, 20);

  let replayedCount = 0;
  let refusedCount = 0;
  for (const item of reviews) {
    const beforeSnapshot = structuredClone(item.before);
    const matchedCase = cases.find(c => c.name === item.name);
    assert.ok(matchedCase, `Missing trusted case for ${item.name}`);
    const ctx = { schema: matchedCase.schema, policy: matchedCase.policy };

    if (item.name === 'orders-ambiguous') {
      const res = resolveReview(item, { action: 'approve', mapping: { amount: 'total' }, resolvedBy: 'audit' }, ctx);
      const reloaded = JSON.parse(JSON.stringify(res));
      const replayed = replayResolution(item.before, reloaded, ctx);
      assert.deepEqual(replayed, res.after);
      replayedCount++;
    } else if (item.name === 'payments-unavailable') {
      assert.throws(() => resolveReview(item, { action: 'approve', mapping: { error: 'amount' } }, ctx), /unavailable upstream HTTP service/);
      refusedCount++;
    }
    assert.deepEqual(item.before, beforeSnapshot, 'Historical input must remain unchanged');
  }
  assert.equal(replayedCount, 10);
  assert.equal(refusedCount, 10);
});

test('CLI integration: isolated --out-dir, canonical IDs, mandatory replay identity, shift isolation, and concurrent exclusive writes', async () => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'nightwatch-review-cli-'));
  const outDir = join(tempRoot, 'resolutions');
  const fakeCwd = join(tempRoot, 'isolated-cwd');
  const sentinelDir = join(fakeCwd, 'resolutions');
  const sentinelPath = join(sentinelDir, 'keep-me.txt');
  const cliScript = join(process.cwd(), 'scripts', 'resolve-review.mjs');
  const defaultShift = join(process.cwd(), 'evidence', 'continuous', 'continuous-20261221-133210', 'shift-result.json');
  await mkdir(sentinelDir, { recursive: true });
  await writeFile(sentinelPath, 'untouched\n');

  const runCli = (args) => execFileSync('node', [cliScript, `--shift=${defaultShift}`, `--out-dir=${outDir}`, ...args], { encoding: 'utf8', cwd: fakeCwd, stdio: 'pipe' });
  const runCliAsync = (args) => execFileAsync('node', [cliScript, `--shift=${defaultShift}`, `--out-dir=${outDir}`, ...args], { cwd: fakeCwd });

  try {
    // 1. Listing works with isolated --out-dir
    const listOut = runCli(['list']);
    assert.ok(listOut.includes('review-1'));
    assert.ok(listOut.includes('review-20'));
    assert.ok(listOut.includes('Pending'));

    // 2. Non-canonical / invalid IDs rejected
    for (const badId of ['review-01', 'review-0', 'review--1', 'review-abc', 'review-999999999999999999999999', 'review-21']) {
      assert.throws(
        () => runCli(['approve', badId, '--mapping={"amount":"total"}']),
        /Invalid stable identifier|No review item found/
      );
    }

    // 3. Approve review-2 and replay (valid original resolution replay)
    const approveOut = runCli(['approve', 'review-2', '--mapping={"amount":"total"}']);
    assert.ok(approveOut.includes('Successfully approved review item "review-2"'));
    const replayOut = runCli(['replay', 'review-2']);
    assert.ok(replayOut.includes('Replay successful for "review-2"'));

    // 4. Mandatory identity checks on replay (Correction A)
    const resDir = join(outDir, 'continuous-20261221-133210');
    const validPath = join(resDir, 'review-2.json');
    const validObj = JSON.parse(await readFile(validPath, 'utf8'));

    const writeTampered = async (id, obj) => {
      await writeFile(join(resDir, `${id}.json`), JSON.stringify(obj, null, 2) + '\n');
    };

    // 4a. Missing shiftId
    const noShift = { ...validObj };
    delete noShift.shiftId;
    await writeTampered('review-6', noShift);
    assert.throws(() => runCli(['replay', 'review-6']), /missing required shiftId/);

    // 4b. Missing reviewId
    const noRev = { ...validObj };
    delete noRev.reviewId;
    await writeTampered('review-8', noRev);
    assert.throws(() => runCli(['replay', 'review-8']), /missing required reviewId/);

    // 4c. Missing both identifiers
    const noBoth = { ...validObj };
    delete noBoth.shiftId;
    delete noBoth.reviewId;
    await writeTampered('review-10', noBoth);
    assert.throws(() => runCli(['replay', 'review-10']), /missing required shiftId/);

    // 4d. Incorrect shiftId
    await writeTampered('review-12', { ...validObj, shiftId: 'wrong-shift', reviewId: 'review-12' });
    assert.throws(() => runCli(['replay', 'review-12']), /Shift mismatch/);

    // 4e. Incorrect reviewId (copied from review-2 to review-14)
    await writeTampered('review-14', { ...validObj });
    assert.throws(() => runCli(['replay', 'review-14']), /Review identifier mismatch/);

    // 4f. Resolution with matching IDs copied to a different scenario identity
    await writeTampered('review-16', { ...validObj, reviewId: 'review-16', name: 'payments-unavailable', service: 'payments' });
    assert.throws(() => runCli(['replay', 'review-16']), /Scenario identity mismatch/);

    // 4g. Malformed reviewId (leading zero)
    await writeTampered('review-18', { ...validObj, reviewId: 'review-018' });
    assert.throws(() => runCli(['replay', 'review-18']), /Invalid reviewId in resolution record/);

    // 5. Duplicate approval blocked
    assert.throws(
      () => runCli(['approve', 'review-2', '--mapping={"amount":"total"}']),
      /Accidental overwrite and duplicate resolution are prevented/
    );

    // 6. Reject review-1 (payments-unavailable)
    const rejectOut = runCli(['reject', 'review-1', '--reason=Temporarily unavailable']);
    assert.ok(rejectOut.includes('Successfully rejected review item "review-1"'));

    // 7. Simultaneous concurrent approvals on review-4: exactly one succeeds
    const [r1, r2] = await Promise.allSettled([
      runCliAsync(['approve', 'review-4', '--mapping={"amount":"total"}']),
      runCliAsync(['approve', 'review-4', '--mapping={"amount":"total"}'])
    ]);
    const okCount = [r1, r2].filter(r => r.status === 'fulfilled').length;
    assert.equal(okCount, 1, 'Exactly one concurrent approval must succeed');

    // 8. Shift isolation: different shift ID does not collide with continuous-20261221-133210
    const altShiftPath = join(tempRoot, 'alt-shift.json');
    const origShift = JSON.parse(await readFile(defaultShift, 'utf8'));
    await writeFile(altShiftPath, JSON.stringify({ ...origShift, id: 'alt-shift-test' }));
    const altList = execFileSync('node', [cliScript, 'list', `--shift=${altShiftPath}`, `--out-dir=${outDir}`], { encoding: 'utf8', cwd: fakeCwd });
    assert.ok(altList.includes('Shift: alt-shift-test'));
    assert.ok(!altList.includes('Approved'), 'Alt shift must not inherit review-2 approval');

    // 9. Isolated sentinel file in fakeCwd/resolutions remains untouched
    assert.equal(await readFile(sentinelPath, 'utf8'), 'untouched\n');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
