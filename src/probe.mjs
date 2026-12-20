import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inspectOrder } from './contract.mjs';

export async function probe(file) {
  const bytes = await readFile(file);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const { getOrder } = await import(pathToFileURL(file).href + '?revision=' + hash);
  const server = createServer((req, res) => {
    const body = req.url === '/api/orders/123' ? getOrder('123') : null;
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? { error: 'Not found' }));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/orders/123');
    const body = await response.json();
    return { status: response.status, body, issues: inspectOrder(response.status, body), hash };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}
