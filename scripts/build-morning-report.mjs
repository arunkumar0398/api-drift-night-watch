import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildDashboardReport } from '../src/morning-report.mjs';
import { validateEvidencePath } from '../src/evidence-validator.mjs';

const args = process.argv.slice(2);
const continuousIdx = args.indexOf('--continuous');
const defaultContinuous = resolve('evidence/continuous/continuous-20261221-133210');
const continuousDir = continuousIdx >= 0
  ? args[continuousIdx + 1]
  : (existsSync(defaultContinuous) ? defaultContinuous : null);

const readJson = async path => {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
};

const readJsonl = async path => {
  if (!existsSync(path)) return [];
  const text = await readFile(path, 'utf8');
  return text.split('\n').filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
};

const ev = name => resolve('evidence', name);

let continuous = null;
const validationResults = [];

if (continuousDir && existsSync(continuousDir)) {
  const runtime = await readJson(join(continuousDir, 'runtime.json'));
  const state = (await readJson(join(continuousDir, 'shift-result.json'))) || (await readJson(join(continuousDir, 'state.json')));
  const validation = await readJson(join(continuousDir, 'validation.json'));
  const restarts = await readJsonl(join(continuousDir, 'model-restarts.jsonl'));
  const health = await readJsonl(join(continuousDir, 'health.jsonl'));
  const startEnd = await readJsonl(join(continuousDir, 'start-end.jsonl'));
  const events = await readJsonl(join(continuousDir, 'events.jsonl'));
  continuous = { runtime, state, validation, restarts, health, startEnd, events };
  const valRes = await validateEvidencePath(continuousDir, { expectedCommit: runtime?.commit ?? undefined });
  validationResults.push({ label: 'evidence/continuous/' + (runtime?.id ?? 'qualification'), ...valRes });
} else {
  const partial = await readJson(ev('continuous-dec21-partial.json'));
  if (partial) continuous = { partial };
}

for (const file of [
  'continuous-dec21-partial.json',
  'rotating-six-hour-summary.json',
  'six-hour-live-shift.json'
]) {
  const full = ev(file);
  if (!existsSync(full)) continue;
  const valRes = await validateEvidencePath(full);
  validationResults.push({ label: 'evidence/' + file, ...valRes });
}

const report = buildDashboardReport({
  continuous,
  pilot: await readJson(ev('rotating-model-selection.json')),
  rotatingSummary: await readJson(ev('rotating-six-hour-summary.json')),
  legacyShift: await readJson(ev('six-hour-live-shift.json')),
  scenarios: await readJson(ev('live-scenarios.json')),
  recovery: await readJson(ev('live-worker-recovery.json')),
  validationResults
});

const template = await readFile(resolve('dashboard/template.html'), 'utf8');
const json = JSON.stringify(report).replace(/</g, '\\u003c');
await mkdir(resolve('dashboard'), { recursive: true });
await writeFile(resolve('dashboard/index.html'), template.replace('/* REPORT_DATA */', json));
console.log('Enhanced morning report generated in dashboard/index.html');
