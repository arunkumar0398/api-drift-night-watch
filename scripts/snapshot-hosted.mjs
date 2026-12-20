import { mkdir, readdir, copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
const id = process.argv[2];
if (!/^hosted-[0-9]+$/.test(id || '')) throw new Error('Invalid hosted shift ID');
const dir = join('runs', 'shifts', id);
const state = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
const out = 'hosted-checkpoint';
async function copy(relative, files) {
  await mkdir(join(out, relative), { recursive: true });
  for (const file of files) await copyFile(join('runs', relative, file), join(out, relative, file));
}
await copy(join('shifts', id), ['state.json', 'events.jsonl']);
for (const entry of await readdir('runs', { withFileTypes: true })) {
  if (entry.isDirectory() && new RegExp('^' + id + '-[0-9]+$').test(entry.name)) {
    await copy(entry.name, ['state.json', 'events.jsonl', 'orders.mjs']);
  }
}
console.log(JSON.stringify({ status: state.status, activeMs: state.activeMs, completed: state.completed, pending: state.pending }));
