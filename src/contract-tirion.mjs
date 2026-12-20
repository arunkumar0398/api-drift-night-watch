import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyAdapterPlan } from './contract-adapter.mjs';

export async function proposeAdapterPlan(response, schema, policy, executable = process.env.TIRION_BIN || 'tirion') {
  const prompt = 'Propose a minimal JSON transformation plan for the response. Return JSON only. ' +
    'Allowed keys are unwrap (envelope name), rename (source to destination map), number (field names), ' +
    'and defaults (field names). Omit unused keys. Use only operations permitted by the policy. ' +
    'Preserve all other fields. Schema: ' + JSON.stringify(schema) + ' Policy: ' + JSON.stringify(policy) +
    ' Observed response: ' + JSON.stringify(response);
  const output = await new Promise((resolve, reject) => {
    const child = spawn(executable, ['--prompt', prompt, '--prompt-permission-mode', 'fail-on-ask',
      '--instructions-file', fileURLToPath(new URL('./adapter-tirion-instructions.txt', import.meta.url)),
      '--deny-tool', '*', '--no-subagents', '--max-model-requests', '1'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', c => { stdout = (stdout + c).slice(-16000); });
    child.stderr.resume();
    const timer = setTimeout(() => child.kill('SIGKILL'), 600000);
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('close', code => { clearTimeout(timer); code === 0 ? resolve(stdout) : reject(new Error('Tirion failed')); });
  });
  const plan = JSON.parse(output.trim());
  applyAdapterPlan(response, schema, policy, plan);
  return plan;
}
