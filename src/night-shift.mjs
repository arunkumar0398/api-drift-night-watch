import { mkdir, readFile, writeFile, rename, appendFile, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { runWorkflow } from './workflow.mjs';

const SIX_HOURS = 6 * 60 * 60 * 1000;
const validId = /^[a-zA-Z0-9_-]{1,40}$/;

// Elapsed time is accumulated only while this process is running.
export async function runShift({
  root = 'runs', id = 'night-shift', live = false, durationMs = SIX_HOURS,
  intervalMs = 15 * 60 * 1000, signal, workflow = runWorkflow,
  now = () => performance.now(), sleep = (ms, abortSignal) => delay(ms, undefined, { signal: abortSignal })
} = {}) {
  if (!validId.test(id)) throw new Error('Invalid shift ID');
  if (!Number.isFinite(durationMs) || durationMs <= 0 || !Number.isFinite(intervalMs) || intervalMs <= 0)
    throw new Error('Duration and interval must be positive');
  const dir = join(root, 'shifts', id);
  await mkdir(dir, { recursive: true });
  const lock = join(dir, 'writer.lock');
  await mkdir(lock); // A stale lock requires operator inspection before removal.
  const statePath = join(dir, 'state.json');
  const logPath = join(dir, 'events.jsonl');
  const log = (event, extra = {}) => appendFile(logPath, JSON.stringify({ at: new Date().toISOString(), event, ...extra }) + '\n');
  let state, last;
  const save = async () => {
    await writeFile(statePath + '.tmp', JSON.stringify(state, null, 2) + '\n');
    await rename(statePath + '.tmp', statePath);
  };
  const account = () => {
    const current = now();
    state.activeMs += Math.max(0, current - last);
    last = current;
  };
  try {
    try { state = JSON.parse(await readFile(statePath, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      state = { id, live, durationMs, intervalMs, activeMs: 0, completed: 0, pending: null, status: 'running' };
    }
    if (state.live !== live || state.durationMs !== durationMs || state.intervalMs !== intervalMs)
      throw new Error('Cannot change shift settings on resume');
    if (state.status === 'complete') return state;
    last = now();
    state.status = 'running';
    await log('session_started', { live });
    await save();
    while (!signal?.aborted && state.activeMs < durationMs) {
      if (!state.pending) {
        state.pending = id + '-' + (state.completed + 1);
        await save();
      }
      const result = await workflow({ root, id: state.pending,
        investigator: live ? 'local' : 'scripted', repair: live ? 'tirion' : 'baseline' });
      if (result.phase !== 'complete' || result.verification?.issues?.length !== 0)
        throw new Error('Shift cycle did not pass verification');
      await log('cycle_completed', { runId: state.pending, hash: result.verification.hash });
      state.completed++;
      state.pending = null;
      account();
      await save();
      const until = Math.min(intervalMs, Math.max(0, durationMs - state.activeMs));
      let remaining = until;
      while (remaining > 0 && !signal?.aborted) {
        const start = now();
        try { await sleep(Math.min(30000, remaining), signal); }
        catch (error) { if (!signal?.aborted) throw error; }
        remaining -= Math.max(0, now() - start);
        account();
        await save();
      }
    }
    account();
    state.status = signal?.aborted ? 'paused' : 'complete';
    state.sixHourLiveCandidate = live && durationMs >= SIX_HOURS && state.activeMs >= SIX_HOURS && state.completed > 0;
    await save();
    await log('session_ended', { status: state.status, activeMs: Math.round(state.activeMs), completed: state.completed });
    return state;
  } catch (error) {
    if (state && last !== undefined) {
      account();
      state.status = 'failed';
      await save();
      await log('session_failed', { message: error.message });
    }
    throw error;
  } finally { await rmdir(lock); }
}
