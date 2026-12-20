import assert from 'node:assert/strict';
import { applyAdapterPlan, validateBody } from '../src/contract-adapter.mjs';
import { proposeAdapterPlan } from '../src/contract-tirion.mjs';
const schema = { type: 'object', required: ['id', 'totalAmount', 'currency'], properties: {
  id: { type: 'string' }, totalAmount: { type: 'number' }, currency: { type: 'string' }
} };
const policy = { status: 200, aliases: { totalAmount: ['total_amount'] }, envelopes: ['data'] };
const example = { status: 200, body: { data: { id: 'A92', total_amount: '18.25', currency: 'USD', note: 'keep' } } };
const plan = process.argv.includes('--live') ? await proposeAdapterPlan(example, schema, policy) :
  { unwrap: 'data', rename: { total_amount: 'totalAmount' }, number: ['totalAmount'] };
const checks = [];
for (const [id, amount, currency] of [['A92', '18.25', 'USD'], ['Z11', '0.75', 'EUR'], ['K88', '902.50', 'INR']]) {
  const input = { status: 200, body: { data: { id, total_amount: amount, currency, note: 'keep' } } };
  const output = applyAdapterPlan(input, schema, policy, plan);
  assert.deepEqual(validateBody(output.body, schema), []);
  assert.deepEqual(output.body, { id, totalAmount: Number(amount), currency, note: 'keep' });
  checks.push({ input, output });
}
console.log(JSON.stringify({ mode: process.argv.includes('--live') ? 'tirion-live' : 'scripted-plan', schema, policy, plan, checks }, null, 2));
