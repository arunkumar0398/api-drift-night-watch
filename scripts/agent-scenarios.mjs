import { runAgentScenarios, proposeWithTirion } from '../src/scenario-agents.mjs';
const live = process.argv.includes('--live');
const results = await runAgentScenarios({
  provider: live ? 'local' : 'scripted',
  repair: live ? (_status, _body, before) => proposeWithTirion(before) : undefined
});
console.log(JSON.stringify({ mode: live ? 'live' : 'scripted', results }, null, 2));
