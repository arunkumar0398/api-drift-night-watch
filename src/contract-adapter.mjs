const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (v, k) => Object.hasOwn(v, k);
const safeKey = k => typeof k === 'string' && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(k) &&
  !['constructor', 'prototype', '__proto__'].includes(k);

// Supported JSON Schema subset covers flat object properties and primitive types.
export function validateBody(body, schema) {
  if (!record(body) || schema.type !== 'object' || !record(schema.properties)) return ['Expected object schema and body'];
  const issues = [];
  for (const key of schema.required || []) if (!own(body, key)) issues.push('Missing ' + key);
  for (const [key, rule] of Object.entries(schema.properties)) {
    if (!own(body, key)) continue;
    const value = body[key];
    if (rule.type === 'integer' ? !Number.isSafeInteger(value) :
      rule.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) :
      typeof value !== rule.type || value === null) issues.push('Invalid type for ' + key);
    if (rule.enum && !rule.enum.includes(value)) issues.push('Invalid value for ' + key);
  }
  return issues;
}

// Plans describe bounded data transformations. Values come from the response or declared defaults.
export function applyAdapterPlan(response, schema, policy, plan) {
  if (!record(plan) || Object.keys(plan).some(k => !['unwrap', 'rename', 'number', 'defaults'].includes(k)))
    throw new Error('Invalid plan');
  if (response.status !== (policy.status ?? 200)) throw new Error('Unexpected HTTP status');
  let source = response.body;
  if (plan.unwrap !== undefined) {
    if (!safeKey(plan.unwrap) || !(policy.envelopes || []).includes(plan.unwrap) ||
        !record(source) || !own(source, plan.unwrap) || Object.keys(source).length !== 1)
      throw new Error('Unapproved or ambiguous envelope');
    source = source[plan.unwrap];
  }
  if (!record(source)) throw new Error('Expected object');
  const body = { ...source };
  const rename = plan.rename ?? {};
  const numbers = plan.number ?? [];
  const defaults = plan.defaults ?? [];
  if (!record(rename) || !Array.isArray(numbers) || !Array.isArray(defaults)) throw new Error('Invalid operations');
  for (const [from, to] of Object.entries(rename)) {
    if (!safeKey(from) || !safeKey(to) || !(policy.aliases?.[to] || []).includes(from) ||
        !own(body, from) || own(body, to) || !own(schema.properties, to)) throw new Error('Unapproved or ambiguous rename');
    body[to] = body[from];
    delete body[from];
  }
  for (const key of numbers) {
    if (!safeKey(key) || !['number', 'integer'].includes(schema.properties[key]?.type) ||
        typeof body[key] !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(body[key]))
      throw new Error('Unsafe numeric conversion');
    body[key] = Number(body[key]);
  }
  for (const key of defaults) {
    if (!safeKey(key) || !own(policy.defaults || {}, key) || own(body, key) || !own(schema.properties, key))
      throw new Error('Unapproved default');
    body[key] = policy.defaults[key];
  }
  const issues = validateBody(body, schema);
  if (issues.length) throw new Error(issues.join(', '));
  return { status: response.status, body };
}
