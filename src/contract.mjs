// This verifier is independent of the repair worker.
export function inspectOrder(status, body) {
  const issues = [];
  if (status !== 200) issues.push('Expected HTTP 200');
  if (!body || typeof body !== 'object') return [...issues, 'Expected an object'];
  if (body.id !== '123') issues.push('Expected id 123');
  if (typeof body.totalAmount !== 'number' || !Number.isFinite(body.totalAmount))
    issues.push('Expected finite numeric totalAmount');
  if (body.totalAmount !== 249.5) issues.push('Expected totalAmount 249.5');
  if (body.currency !== 'INR') issues.push('Expected currency INR');
  return issues;
}
