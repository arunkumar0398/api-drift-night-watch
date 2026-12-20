import { mkdir, readFile, writeFile, rename, appendFile, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { investigate } from './investigate.mjs';
import { probe } from './probe.mjs';
import { verify } from './verify.mjs';
import { baselineRepair, tirionRepair } from './repair.mjs';

const fixture = fileURLToPath(new URL('../fixtures/orders-broken.mjs', import.meta.url));
const validId = /^[a-zA-Z0-9_-]{1,64}$/;
async function readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }
async function save(path, data) {
  await writeFile(path + '.tmp', JSON.stringify(data, null, 2) + '\n');
  await rename(path + '.tmp', path);
}

export async function runWorkflow({ root = resolve('runs'), id = 'order-001', stopAfter, onCheckpoint, repair = 'baseline', investigator = 'scripted' } = {}) {
  if (!validId.test(id)) throw new Error('Invalid run ID');
  if (!['scripted', 'local'].includes(investigator)) throw new Error('Invalid investigator mode');
  if (!['baseline', 'tirion'].includes(repair)) throw new Error('Invalid repair mode');
  const dir = join(root, id);
  await mkdir(dir, { recursive: true });
  const statePath = join(dir, 'state.json');
  const file = join(dir, 'orders.mjs');
  const log = async (event, data = {}) => appendFile(join(dir, 'events.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), event, id, ...data }) + '\n');
  let state;
  try { state = await readJson(statePath); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await copyFile(fixture, file);
    state = { id, repair, investigator, phase: 'new' };
    await save(statePath, state);
    await log('created', { repair, provider: 'omega-' + investigator });
  }
  if ((state.investigator || 'scripted') !== investigator) throw new Error('Cannot change investigator mode during a run');
  if (state.repair !== repair) throw new Error('Cannot change repair mode during a run');
  const checkpoint = async phase => {
    state.phase = phase;
    await save(statePath, state);
    await log('checkpoint', { phase });
    if (onCheckpoint) await onCheckpoint(phase);
    return stopAfter === phase;
  };
  try {
    if (state.phase === 'new') {
      state.evidence = await investigate(file, { provider: investigator });
      await log('investigated', { issues: state.evidence.issues });
      if (await checkpoint('investigated')) return state;
    }
    if (state.phase === 'investigated') {
      if (state.evidence.issues.length) {
        if (repair === 'tirion') {
          const output = await tirionRepair(file, state.evidence, process.env.TIRION_BIN || 'tirion');
          await writeFile(join(dir, 'tirion-output.txt'), output);
        }
        else await baselineRepair(file);
        await log('repair_attempted', { repair });
      }
      if (await checkpoint('repaired')) return state;
    }
    if (state.phase === 'repaired') {
      state.verification = await verify(file, { provider: investigator });
      await log('verified', { agent: 'omega-verifier', issues: state.verification.issues });
      if (state.verification.issues.length) {
        await save(statePath, state);
        throw new Error('Verification failed; repair requires review');
      }
      if (await checkpoint('verified')) return state;
    }
    if (state.phase === 'verified') {
      const current = await probe(file);
      if (current.hash !== state.verification.hash || current.issues.length)
        throw new Error('Source changed after verification');
      await checkpoint('complete');
    }
    if (state.phase !== 'complete') throw new Error('Unrecognized checkpoint');
    const finalProbe = await probe(file);
    if (finalProbe.hash !== state.verification.hash || finalProbe.issues.length)
      throw new Error('Completed source changed after verification');
    return state;
  } catch (error) {
    await log('failure', { message: error.message });
    throw error;
  }
}

export async function report({ root = resolve('runs'), id = 'order-001' } = {}) {
  if (!validId.test(id)) throw new Error('Invalid run ID');
  const dir = join(root, id);
  const state = await readJson(join(dir, 'state.json'));
  const events = (await readFile(join(dir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  return { ...state, events, qualification: 'Local checkpoint only; no six-hour run or SonarQube result' };
}
