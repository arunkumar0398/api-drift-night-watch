import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyAdapterPlan } from './contract-adapter.mjs';

export async function proposeAdapterPlan(response, schema, policy, executable = process.env.TIRION_BIN || 'tirion') {
  const allowed = {
    unwrap: policy.envelopes || [],
    rename: policy.aliases || {},
    number: Object.entries(schema.properties).filter(([, rule]) =>
      ['number', 'integer'].includes(rule.type)).map(([key]) => key),
    defaults: Object.keys(policy.defaults || {})
  };
  const prompt = 'Return a JSON object of transformation instructions. ' +
    'Only use names from Allowed operations. Rename maps an observed alias to its canonical field. ' +
    'Number lists canonical fields containing numeric strings. Defaults is only for missing fields listed in Allowed operations.defaults. ' +
    'Unwrap is only for a present envelope listed in Allowed operations.unwrap. ' +
    'Omit unused operations. Allowed operations: ' + JSON.stringify(allowed) +
    ' Schema: ' + JSON.stringify(schema) + ' Observed response: ' + JSON.stringify(response);
  let feedback = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const output = await new Promise((resolve, reject) => {
      const child = spawn(executable, ['--prompt', prompt + feedback, '--prompt-permission-mode', 'fail-on-ask',
        '--instructions-file', fileURLToPath(new URL('./adapter-tirion-instructions.txt', import.meta.url)),
        '--deny-tool', '*', '--no-subagents', '--max-model-requests', '1'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-16000); });
      child.stderr.resume();
      const timer = setTimeout(() => child.kill('SIGKILL'), 600000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); code === 0 ? resolve(stdout) : reject(new Error('Tirion failed')); });
    });
    try {
      const plan = JSON.parse(output.trim());
      applyAdapterPlan(response, schema, policy, plan);
      return plan;
    } catch (error) {
      console.error('Rejected synthetic plan:', output.slice(0, 1000), error.message);
      feedback = ' Previous plan: ' + output.slice(0, 1000) + ' failed validation: ' + error.message + '. Correct the plan.';
    }
  }
  throw new Error('Tirion plan rejected after retry' + feedback);
}
