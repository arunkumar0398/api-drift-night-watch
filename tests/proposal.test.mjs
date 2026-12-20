import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProposal } from '../src/repair.mjs';

const valid = "export function getOrder(id) { if (id !== '123') { return null; } return { id, totalAmount: 249.5, currency: 'INR' }; }";
test('accepts a restricted Tirion proposal, including fenced code', () => {
  assert.equal(validateProposal(valid), valid + '\n');
  assert.equal(validateProposal('\x60\x60\x60js\n' + valid + '\n\x60\x60\x60'), valid + '\n');
});
test('rejects executable additions and incorrect values', () => {
  for (const candidate of [valid + "\nconsole.log('unexpected')", valid.replace('249.5', '0'),
    "import fs from 'node:fs';\n" + valid, valid.replace('return null;', 'throw new Error();')])
    assert.throws(() => validateProposal(candidate), /rejected/);
});
