import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { applyAdapterPlan, validateBody } from './contract-adapter.mjs';

const schema = properties => ({ type: 'object', properties, required: Object.keys(properties) });
const string = { type: 'string' };
const number = { type: 'number' };
export const cases = [
  { name: 'orders-renamed', service: 'orders', schema: schema({ id: string, total: number }),
    policy: { status: 200, aliases: { total: ['amount'] } }, response: { status: 200, body: { id: 'O81', amount: 15.5 } } },
  { name: 'products-numeric', service: 'products', schema: schema({ sku: string, price: number }),
    policy: { status: 200 }, response: { status: 200, body: { sku: 'P42', price: '37.25' } } },
  { name: 'users-nested', service: 'users', schema: schema({ id: string, name: string }),
    policy: { status: 200, envelopes: ['data'] }, response: { status: 200, body: { data: { id: 'U19', name: 'Sam' } } } },
  { name: 'orders-healthy', service: 'orders', schema: schema({ id: string, total: number }),
    policy: { status: 200 }, response: { status: 200, body: { id: 'O82', total: 9 } } },
  { name: 'payments-unavailable', service: 'payments', schema: schema({ id: string, amount: number }),
    policy: { status: 200 }, response: { status: 503, body: { error: 'Unavailable' } } },
  { name: 'orders-ambiguous', service: 'orders', schema: schema({ id: string, total: number }),
    policy: { status: 200, aliases: { total: ['amount'] } },
    response: { status: 200, body: { id: 'O83', total: 7, amount: 8 } } }
];

export async function probeCase(response, item) {
  const server = createServer((req, res) => {
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(response.body));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port);
    const body = await res.json();
    const issues = validateBody(body, item.schema);
    if (res.status !== item.policy.status) issues.unshift('Unexpected HTTP status ' + res.status);
    return { status: res.status, body, issues };
  } finally { await new Promise(resolve => server.close(resolve)); }
}

export function classify(before, item) {
  if (before.status !== item.policy.status) return 'review';
  const body = before.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'review';
  for (const [key, aliases] of Object.entries(item.policy.aliases || {})) {
    if ([key, ...aliases].filter(k => Object.hasOwn(body, k)).length > 1) return 'review';
  }
  return before.issues.length ? 'repair' : 'healthy';
}

export async function processCase(item, { observe, propose }) {
  const start = performance.now();
  const before = await observe(item.response, item, 'investigator');
  const decision = classify(before, item);
  let plan, after, source;
  if (decision === 'repair') {
    const proposal = await propose(before, item.schema, item.policy);
    plan = proposal.plan ?? proposal;
    source = proposal.source ?? 'scripted';
    const candidate = applyAdapterPlan(before, item.schema, item.policy, plan);
    after = await observe(candidate, item, 'verifier');
    if (after.issues.length) throw new Error('Independent verification failed');
  }
  return { name: item.name, service: item.service, decision, before, ...(plan ? { plan, after, source } : {}),
    processingMs: Math.round(performance.now() - start) };
}
