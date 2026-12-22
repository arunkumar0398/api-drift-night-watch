import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseSha256ManifestLine } from '../src/evidence-validator.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CONT_DIR = path.join(ROOT, 'evidence/continuous/continuous-20261221-133210');
const RUNS_DIR = path.join(ROOT, 'runs/continuous-20261221-133210');
const VALID_HEX = 'a'.repeat(64);

test('parseSha256ManifestLine parses valid standard entries and filenames with spaces', () => {
  assert.deepEqual(
    parseSha256ManifestLine(`${VALID_HEX}  runtime.json`),
    { ok: true, expected: VALID_HEX, file: 'runtime.json' }
  );
  assert.deepEqual(
    parseSha256ManifestLine(`${VALID_HEX} my report file.md`),
    { ok: true, expected: VALID_HEX, file: 'my report file.md' }
  );
  assert.deepEqual(
    parseSha256ManifestLine(`${VALID_HEX}\tevents.jsonl`),
    { ok: true, expected: VALID_HEX, file: 'events.jsonl' }
  );
});

test('parseSha256ManifestLine ignores blank lines and rejects malformed entries', () => {
  assert.equal(parseSha256ManifestLine(''), null);
  assert.equal(parseSha256ManifestLine('   \t  '), null);

  // Missing filename
  assert.equal(parseSha256ManifestLine(VALID_HEX).ok, false);
  assert.equal(parseSha256ManifestLine(`${VALID_HEX}   `).ok, false);

  // Invalid digest characters (uppercase / non-hex)
  assert.equal(parseSha256ManifestLine(`${'A'.repeat(64)}  file.txt`).ok, false);
  assert.equal(parseSha256ManifestLine(`${'g'.repeat(64)}  file.txt`).ok, false);

  // Incorrect digest length
  assert.equal(parseSha256ManifestLine(`${'a'.repeat(63)}  file.txt`).ok, false);
  assert.equal(parseSha256ManifestLine(`${'a'.repeat(65)}  file.txt`).ok, false);

  // Missing separator
  assert.equal(parseSha256ManifestLine(`${VALID_HEX}file.txt`).ok, false);
});

test('existing qualification SHA256SUMS.txt parses cleanly with parseSha256ManifestLine', () => {
  const lines = fs.readFileSync(path.join(CONT_DIR, 'SHA256SUMS.txt'), 'utf8').split('\n');
  const parsed = lines.map(parseSha256ManifestLine).filter(Boolean);
  assert.equal(parsed.length, 7);
  assert.equal(parsed.every((p) => p.ok === true), true);
});

test('runs/continuous-20261221-133210 mirrors canonical public evidence byte-for-byte', () => {
  const files = ['start-end.jsonl', 'events.jsonl', 'health.jsonl', 'morning-report.md', 'validation.json'];
  for (const name of files) {
    const canon = fs.readFileSync(path.join(CONT_DIR, name));
    const copy = fs.readFileSync(path.join(RUNS_DIR, name));
    assert.equal(Buffer.compare(canon, copy), 0, `runs/${name} diverged from canonical evidence`);
  }
  const manifest = fs.readFileSync(path.join(RUNS_DIR, 'SHA256SUMS.txt'), 'utf8').split('\n').map(parseSha256ManifestLine).filter(Boolean);
  assert.equal(manifest.length, 5);
  assert.equal(manifest.every((p) => p.ok === true), true);
});
