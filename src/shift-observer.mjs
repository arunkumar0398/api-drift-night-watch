import { runAgent, tool } from '@future-agi/omega-sdk';
import { chatCompletionsModel } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { probeCase } from './shift-scenarios.mjs';

export async function observeCase(response, item, role, live) {
  let result;
  const inspect = tool({ name: 'inspect_response', description: 'Probe the API response against its schema.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => { result = await probeCase(response, item); return result; } });
  let model;
  if (live) {
    const url = new URL(process.env.OMEGA_MODEL_BASE_URL || 'http://127.0.0.1:8081/v1');
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error('Loopback model required');
    model = chatCompletionsModel({ id: role, model: 'local-qwen', baseUrl: url.href.replace(/\/$/, ''), retry: false });
  } else {
    model = scriptedModel({ id: role, turns: [
      { content: '', toolCalls: [{ id: role + '-probe', name: 'inspect_response', arguments: {} }] },
      'Probe recorded.'
    ] });
  }
  const maxAttempts = live ? 3 : 1;
  const retryDelayMs = Number(process.env.OMEGA_RETRY_DELAY_MS || 5000);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await runAgent({ name: role, instructions: 'Call inspect_response once and report the result.',
        model: model.id, tools: [inspect] }, 'Check the API contract.', { providers: [model], maxTurns: 4 });
      if (!result) throw new Error('Agent did not probe');
      return result;
    } catch (error) {
      if (attempt + 1 >= maxAttempts) throw error;
      console.error('Observer attempt failed, retrying:', role, attempt + 1, error.message);
      if (retryDelayMs > 0) await new Promise(r => setTimeout(r, retryDelayMs));
    }
  }
}
