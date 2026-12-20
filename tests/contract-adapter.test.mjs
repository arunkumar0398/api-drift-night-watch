import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAdapterPlan, validateBody } from '../src/contract-adapter.mjs';
const schema = { type: 'object', required: ['id', 'totalAmount', 'currency'], properties: {
  id: { type: 'string' }, totalAmount: { type: 'number' }, currency: { type: 'string' }
} };
const policy = { status: 200, aliases: { totalAmount: ['total_amount'] }, envelopes: ['data'] };
const plan = { unwrap: 'data', rename: { total_amount: 'totalAmount' }, number: ['totalAmount'] };
test('one plan preserves unseen values and unrelated fields', () => {
  for (const [id, amount, currency] of [['A92', '18.25', 'USD'], ['Z11', '0.75', 'EUR']]) {
    const input = { status: 200, body: { data: { id, total_amount: amount, currency, note: 'keep' } } };
    const result = applyAdapterPlan(input, schema, policy, plan);
    assert.deepEqual(result.body, { id, totalAmount: Number(amount), currency, note: 'keep' });
    assert.deepEqual(validateBody(result.body, schema), []);
    assert.equal(input.body.data.total_amount, amount);
  }
});
test('rejects ambiguous, unsafe and incomplete plans', () => {
  const input = { status: 200, body: { id: 'A', total_amount: '12', totalAmount: 8, currency: 'USD' } };
  assert.throws(() => applyAdapterPlan(input, schema, policy, { rename: { total_amount: 'totalAmount' } }), /ambiguous/);
  assert.throws(() => applyAdapterPlan(input, schema, policy, { defaults: ['currency'] }), /Unapproved/);
  assert.throws(() => applyAdapterPlan({ ...input, status: 503 }, schema, policy, {}), /status/);
  assert.throws(() => applyAdapterPlan(input, schema, policy, { unwrap: 'other' }), /envelope/);
  assert.throws(() => applyAdapterPlan({ status: 200, body: { id: 'A', totalAmount: '1oops', currency: 'USD' } },
    schema, policy, { number: ['totalAmount'] }), /Unsafe/);
});
