import { runScenarios } from '../src/scenarios.mjs';
const results = await runScenarios();
console.log(JSON.stringify({ mode: 'deterministic migrations', results }, null, 2));
if (results.some(r => r.outcome === 'failed')) process.exitCode = 1;
