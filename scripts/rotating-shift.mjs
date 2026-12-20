import { runRotatingShift } from '../src/rotating-shift.mjs';
import { applyAdapterPlan } from '../src/contract-adapter.mjs';
const live = process.argv.includes('--live');
const plans = {
  'orders-renamed': { rename: { amount: 'total' } },
  'products-numeric': { number: ['price'] },
  'users-nested': { unwrap: 'data' }
};
const names = ['orders-renamed', 'products-numeric', 'users-nested'];
let index = 0;
const propose = live ? undefined : async (response, schema, policy) => {
  const plan = plans[names[index++]];
  applyAdapterPlan(response, schema, policy, plan);
  return plan;
};
const state = await runRotatingShift({ root: 'runs/rotating', id: process.env.SHIFT_ID || 'pilot',
  live, durationMs: process.env.SHIFT_DURATION_MS ? Number(process.env.SHIFT_DURATION_MS) : null,
  cycles: Number(process.env.SHIFT_CYCLES || 6), intervalMs: Number(process.env.SHIFT_INTERVAL_MS || 1000),
  ...(propose ? { propose } : {}) });
console.log(JSON.stringify(state, null, 2));
