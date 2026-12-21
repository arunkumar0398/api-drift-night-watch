import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyAdapterPlan } from './contract-adapter.mjs';

// Enumerate permitted operations from the policy. Selection is checked against the schema.
export function planChoices(response, schema, policy) {
  const choices = [{}];
  for (const envelope of policy.envelopes || []) {
    if (response.body && Object.hasOwn(response.body, envelope)) choices.push({ unwrap: envelope });
  }
  const source = choices[1]?.unwrap ? response.body[choices[1].unwrap] : response.body;
  if (!source || typeof source !== 'object') return choices;
  for (const [target, aliases] of Object.entries(policy.aliases || {}))
    for (const alias of aliases) if (Object.hasOwn(source, alias))
      choices.push({ rename: { [alias]: target } });
  for (const [key, rule] of Object.entries(schema.properties))
    if (['number', 'integer'].includes(rule.type) && typeof source[key] === 'string')
      choices.push({ number: [key] });
  return choices;
}

export async function selectShiftPlan(response, schema, policy) {
  const choices = planChoices(response, schema, policy).filter(plan => {
    try { applyAdapterPlan(response, schema, policy, plan); return true; }
    catch { return false; }
  });
  if (!choices.length) throw new Error('No valid policy choices');
  const prompt = 'Perform a classification task. Do not inspect files or execute tools. ' +
    'Choose the plan index that makes the response satisfy the schema. ' +
    'Output a JSON object containing only the integer property choice. ' +
    'For example, choosing index zero means {"choice":0}. ' +
    'Response: ' + JSON.stringify({ status: response.status, body: response.body }) +
    ' Schema: ' + JSON.stringify(schema) + ' Indexed plans: ' +
    JSON.stringify(choices.map((plan, choice) => ({ choice, plan })));
  let feedback = '';
  const timeoutMs = Number(process.env.TIRION_TIMEOUT_MS || 600000);
  const retryDelayMs = Number(process.env.TIRION_RETRY_DELAY_MS || 0);
  for (let attempt = 0; attempt < 2; attempt++) {
    let output = '';
    try {
      output = await new Promise((resolve, reject) => {
      const child = spawn(process.env.TIRION_BIN || 'tirion', ['--prompt', prompt + feedback,
        '--prompt-permission-mode', 'fail-on-ask', '--instructions-file',
        fileURLToPath(new URL('./adapter-tirion-instructions.txt', import.meta.url)),
        '--deny-tool', '*', '--no-subagents', '--max-model-requests', '1'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-16000); });
      let stderr = '';
      child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        code === 0 ? resolve(stdout) : reject(new Error('Tirion failed (' + (signal || code) + '): ' + stderr));
      });
      });
      const selection = JSON.parse(output.trim());
      if (!Number.isInteger(selection.choice) || !choices[selection.choice]) throw new Error('Invalid selection');
      const plan = choices[selection.choice];
      applyAdapterPlan(response, schema, policy, plan);
      return { plan, source: 'tirion' };
    } catch (error) {
      console.error('Rejected selection:', output.slice(0, 500), error.message.slice(0, 2200));
      feedback = ' Previous selection failed. Return only a valid JSON choice.';
      if (attempt === 0 && retryDelayMs > 0) await new Promise(r => setTimeout(r, retryDelayMs));
    }
  }
  // A single policy-approved plan can be applied without model selection.
  // Record this fallback so the report distinguishes it from Tirion decisions.
  const valid = choices.filter(plan => {
    try { applyAdapterPlan(response, schema, policy, plan); return true; }
    catch { return false; }
  });
  if (valid.length === 1) return { plan: valid[0], source: 'deterministic-fallback' };
  throw new Error('Tirion selection rejected and no unique safe plan exists');
}
