import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const id = process.argv[2];
if (!/^hosted-[0-9]+$/.test(id || '')) throw new Error('Invalid hosted shift ID');
const base = join('runs', 'shifts', id);
const state = JSON.parse(await readFile(join(base, 'state.json'), 'utf8'));
const parse = s => s.trim().split('\n').filter(Boolean).map(JSON.parse);
const events = parse(await readFile(join(base, 'events.jsonl'), 'utf8'));
if (!state.live || state.status !== 'complete' || state.activeMs < 21600000 || !state.sixHourLiveCandidate) throw new Error('Six-hour live shift incomplete');
const cycles = events.filter(e => e.event === 'cycle_completed');
if (cycles.length !== state.completed || !cycles.length) throw new Error('Cycle count mismatch');
const records = [];
for (const cycle of cycles) {
  if (!new RegExp('^' + id + '-[0-9]+$').test(cycle.runId)) throw new Error('Invalid cycle ID');
  const root = join('runs', cycle.runId);
  const run = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'));
  const log = parse(await readFile(join(root, 'events.jsonl'), 'utf8'));
  if (run.phase !== 'complete' || run.investigator !== 'local' || run.repair !== 'tirion' ||
      run.verification?.issues?.length !== 0 || run.verification.hash !== cycle.hash ||
      !log.some(e => e.event === 'verified' && e.agent === 'omega-verifier') ||
      !log.some(e => e.event === 'repair_attempted' && e.repair === 'tirion') ||
      !log.some(e => e.event === 'created' && e.provider === 'omega-local')) throw new Error('Invalid live cycle ' + cycle.runId);
  records.push({ ...cycle, events: log.map(({ at, event, phase, agent, repair, provider, issues }) => ({ at, event, phase, agent, repair, provider, issues })) });
}
await mkdir('hosted-evidence', { recursive: true });
await writeFile('hosted-evidence/shift.json', JSON.stringify({ state, events, cycles: records }, null, 2) + '\n');
console.log(JSON.stringify({ status: state.status, activeMs: state.activeMs, completed: state.completed, sessions: events.filter(e => e.event === 'session_started').length }));
