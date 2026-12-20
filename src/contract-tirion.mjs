import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyAdapterPlan } from './contract-adapter.mjs';

export async function proposeAdapterPlan(response, schema, policy, executable = process.env.TIRION_BIN || 'tirion') {
  const prompt = 'Return a JSON transformation plan for the actual observed response. ' +
    'Use optional keys unwrap (string), rename (object mapping source keys to destination keys), ' +
    'number (array of field names to convert), defaults (array of missing fields with approved defaults). ' +
    'Omit every operation that is unnecessary. Use actual field names from the input. ' +
    'After unwrapping and renaming, convert numeric fields that contain strings. ' +
    'Preserve unrelated fields. Schema: ' + JSON.stringify(schema) + ' Policy: ' + JSON.stringify(policy) +
    ' Observed response: ' + JSON.stringify(response);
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
