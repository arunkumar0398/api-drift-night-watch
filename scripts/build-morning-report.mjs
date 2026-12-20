import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { buildMorningReport } from '../src/morning-report.mjs';
const read = async path => JSON.parse(await readFile(new URL('../evidence/' + path, import.meta.url), 'utf8'));
const report = buildMorningReport(await read('six-hour-live-shift.json'),
  await read('live-scenarios.json'), await read('live-worker-recovery.json'));
const template = await readFile(new URL('../dashboard/template.html', import.meta.url), 'utf8');
const json = JSON.stringify(report).replace(/</g, '\\u003c');
await mkdir(new URL('../dashboard/', import.meta.url), { recursive: true });
await writeFile(new URL('../dashboard/index.html', import.meta.url), template.replace('/* REPORT_DATA */', json));
console.log('Morning report generated in dashboard/index.html');
