import { mkdir, readFile, writeFile, rename, appendFile, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { cases, processCase } from './shift-scenarios.mjs';
import { observeCase } from './shift-observer.mjs';
import { selectShiftPlan } from './shift-planner.mjs';

export async function runRotatingShift({ root, id, live = false, cycles = 6, intervalMs = 1000, durationMs = null,
  observe = (response, item, role) => observeCase(response, item, role, live),
  propose = live ? selectShiftPlan : undefined } = {}) {
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id || '') || !Number.isSafeInteger(cycles) || cycles < 1 ||
      !Number.isFinite(intervalMs) || intervalMs < 0 ||
      (durationMs !== null && (!Number.isSafeInteger(durationMs) || durationMs < 1)) || !propose) throw new Error('Invalid shift configuration');
  const dir = join(root, id);
  await mkdir(dir, { recursive: true });
  const lock = join(dir, 'writer.lock');
  await mkdir(lock);
  const statePath = join(dir, 'state.json');
  const log = event => appendFile(join(dir, 'events.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');
  let state;
  const save = async () => {
    await writeFile(statePath + '.tmp', JSON.stringify(state, null, 2));
    await rename(statePath + '.tmp', statePath);
  };
  try {
    try { state = JSON.parse(await readFile(statePath, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (state && (state.live !== live || state.target !== cycles || state.intervalMs !== intervalMs || (state.durationMs ?? null) !== durationMs))
      throw new Error('Cannot change shift settings on resume');
    state ||= { id, live, target: cycles, intervalMs, durationMs, status: 'running', results: [], processingMs: 0, waitingMs: 0 };
    if (state.status === 'complete') return state;
    state.status = 'running';
    await save();
    const remaining = () => durationMs === null ? Infinity : Math.max(0, durationMs - state.processingMs - state.waitingMs);
    const hasWork = () => durationMs === null ? state.results.length < cycles : remaining() > 0;
    while (hasWork()) {
      const item = cases[state.results.length % cases.length];
      const start = performance.now();
      const result = await processCase(item, { observe, propose });
      const processingMs = Math.round(performance.now() - start);
      state.results.push(result);
      state.processingMs += processingMs;
      await log({ event: 'cycle_completed', name: item.name, decision: result.decision,
        ...(result.source ? { source: result.source } : {}), processingMs });
      await save();
      if (hasWork() && intervalMs) {
        const waitStart = performance.now();
        await delay(Math.min(intervalMs, remaining()));
        const waitingMs = Math.round(performance.now() - waitStart);
        state.waitingMs += waitingMs;
        await log({ event: 'wait_completed', waitingMs });
        await save();
      }
    }
    state.status = 'complete';
    await save();
    await log({ event: 'shift_completed', processingMs: state.processingMs, waitingMs: state.waitingMs });
    return state;
  } finally { await rmdir(lock); }
}
