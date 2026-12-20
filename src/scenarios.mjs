import { createServer } from 'node:http';

// The declared contract describes the canonical response and approved migrations.
export const contract = {
  status: 200,
  fields: {
    id: { type: 'string' },
    totalAmount: { type: 'number', aliases: ['total_amount'] },
    currency: { type: 'string', default: 'INR' }
  },
  retryableSuccessStatuses: [201]
};

export const scenarios = [
  { name: 'renamed-field', status: 200, body: { id: '123', total_amount: 249.5, currency: 'INR' } },
  { name: 'numeric-string', status: 200, body: { id: '123', totalAmount: '249.50', currency: 'INR' } },
  { name: 'missing-currency', status: 200, body: { id: '123', totalAmount: 249.5 } },
  { name: 'nested-response', status: 200, body: { data: { id: '123', totalAmount: 249.5, currency: 'INR' } } },
  { name: 'changed-status', status: 201, body: { id: '123', totalAmount: 249.5, currency: 'INR' } },
  { name: 'upstream-failure', status: 503, body: { error: 'Unavailable' } }
];

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);

export function inspectResponse(status, body, spec = contract) {
  const issues = [];
  if (status !== spec.status) issues.push('Unexpected HTTP status ' + status);
  if (!object(body)) return [...issues, 'Expected a response object'];
  for (const [key, field] of Object.entries(spec.fields)) {
    if (!(key in body)) issues.push('Missing ' + key);
    else if (typeof body[key] !== field.type || (field.type === 'number' && !Number.isFinite(body[key])))
      issues.push('Invalid type for ' + key);
  }
  return issues;
}

// Only declared migrations are allowed. Unknown failures require human review.
export function proposeMigration(status, body, spec = contract) {
  if (status !== spec.status && !spec.retryableSuccessStatuses.includes(status))
    throw new Error('Unsupported upstream status ' + status);
  if (!object(body)) throw new Error('Expected response object');
  const source = object(body.data) ? body.data : body;
  const result = {};
  for (const [key, field] of Object.entries(spec.fields)) {
    const matches = [key, ...(field.aliases || [])].filter(k => Object.hasOwn(source, k));
    if (matches.length > 1) throw new Error('Ambiguous field ' + key);
    let value = matches.length ? source[matches[0]] : field.default;
    if (field.type === 'number' && typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value))
      value = Number(value);
    if (typeof value !== field.type || (field.type === 'number' && !Number.isFinite(value)))
      throw new Error('Cannot safely recover ' + key);
    result[key] = value;
  }
  return { status: spec.status, body: result };
}

export async function probeResponse(response) {
  const server = createServer((req, res) => {
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(response.body));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port);
    const body = await res.json();
    return { status: res.status, body, issues: inspectResponse(res.status, body) };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

export async function runScenarios() {
  const results = [];
  for (const scenario of scenarios) {
    const before = await probeResponse(scenario);
    try {
      const proposal = proposeMigration(before.status, before.body);
      const after = await probeResponse(proposal);
      results.push({ name: scenario.name, before, after, outcome: after.issues.length ? 'failed' : 'repaired' });
    } catch (error) {
      results.push({ name: scenario.name, before, outcome: 'review', reason: error.message });
    }
  }
  return results;
}
