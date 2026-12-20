import { runWorkflow, report } from './workflow.mjs';
const [command = 'run', id = 'order-001', option] = process.argv.slice(2);
try {
  if (command === 'run') console.log(JSON.stringify(await runWorkflow({ id, stopAfter: option, repair: process.env.REPAIR_MODE || 'baseline', investigator: process.env.INVESTIGATOR_MODE || 'scripted' }), null, 2));
  else if (command === 'report') console.log(JSON.stringify(await report({ id }), null, 2));
  else throw new Error('Usage: node src/cli.mjs run|report [id] [stopAfterPhase]');
} catch (error) { console.error(error.message); process.exitCode = 1; }
