import { runAgent, tool } from '@future-agi/omega-sdk';
import { chatCompletionsModel } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { spawn } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { contract, scenarios, probeResponse, proposeMigration } from './scenarios.mjs';

export async function observeScenario(response, role, provider = 'scripted') {
  if (!['investigator', 'verifier'].includes(role)) throw new Error('Unknown role');
  const name = 'probe_response';
  let evidence;
  const inspect = tool({
    name, description: 'Probe the current HTTP response and check its contract.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => { evidence = await probeResponse(response); return evidence; }
  });
  let model;
  if (provider === 'scripted') {
    model = scriptedModel({ id: 'scripted-' + role, turns: [
      { content: '', toolCalls: [{ id: 'probe-' + role, name, arguments: {} }] },
      'Probe recorded.'
    ] });
  } else if (provider === 'local') {
    const url = new URL(process.env.OMEGA_MODEL_BASE_URL || 'http://127.0.0.1:8081/v1');
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error('A loopback model endpoint is required');
    model = chatCompletionsModel({ id: 'local-' + role, model: process.env.OMEGA_MODEL || 'local-qwen',
      baseUrl: url.href.replace(/\/$/, ''), retry: false });
  } else throw new Error('Unknown provider');
  await runAgent({ name: 'Response ' + role, instructions: 'Call probe_response once and report its result.',
    model: model.id, tools: [inspect] }, 'Check this API response.', { providers: [model], maxTurns: 4 });
  if (!evidence) throw new Error('Agent did not probe the response');
  return evidence;
}

export async function proposeWithTirion(before) {
  const expected = proposeMigration(before.status, before.body);
  const basePrompt = 'Return only a JSON object with exactly two keys, status and body. ' +
    'Set status to the contract status, including for approved alternative success statuses. ' +
    'The body must contain only the canonical contract fields. Contract: ' + JSON.stringify(contract) +
    '. Observed response: ' + JSON.stringify({ status: before.status, body: before.body }) +
    '. Unwrap data if present, rename declared aliases, convert numeric strings and apply declared defaults.';
  let feedback = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const output = await new Promise((resolve, reject) => {
      const child = spawn(process.env.TIRION_BIN || 'tirion', ['--prompt', basePrompt + feedback,
        '--prompt-permission-mode', 'fail-on-ask', '--instructions-file',
        fileURLToPath(new URL('./scenario-tirion-instructions.txt', import.meta.url)),
        '--deny-tool', '*', '--no-subagents', '--max-model-requests', '1'],
        { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-16000); });
      child.stderr.resume();
      const timer = setTimeout(() => child.kill('SIGKILL'), 600000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); code === 0 ? resolve(stdout) : reject(new Error('Tirion failed')); });
    });
    let candidate;
    try { candidate = JSON.parse(output.trim().replace(/^\x60\x60\x60(?:json)?\s*/, '').replace(/\s*\x60\x60\x60$/, '')); }
    catch { feedback = ' Previous response was invalid JSON. Return the JSON object only.'; continue; }
    // Transport status is controlled by the declared contract. Accept an unchanged
    // upstream success status only when it has an explicitly approved mapping.
    if (candidate && candidate.status === before.status &&
        contract.retryableSuccessStatuses.includes(before.status)) {
      candidate = { ...candidate, status: contract.status };
    }
    if (isDeepStrictEqual(candidate, expected)) return candidate;
    console.error('Rejected proposal for synthetic response', JSON.stringify(candidate).slice(0, 1000));
    feedback = ' Previous response failed validation. Use the declared canonical fields and preserve the observed values.';
  }
  throw new Error('Tirion proposal differs from approved migration');
}

export async function runAgentScenarios({ provider = 'scripted', repair = (status, body) => proposeMigration(status, body) } = {}) {
  const results = [];
  for (const scenario of scenarios) {
    const before = await observeScenario(scenario, 'investigator', provider);
    let proposal;
    try { proposal = await repair(before.status, before.body, before); }
    catch (error) {
      if (before.status === 503) {
        results.push({ name: scenario.name, outcome: 'review', reason: error.message });
        continue;
      }
      throw error;
    }
    const after = await observeScenario(proposal, 'verifier', provider);
    if (after.issues.length) throw new Error('Verification failed: ' + scenario.name);
    results.push({ name: scenario.name, outcome: 'verified', before, after });
  }
  return results;
}
