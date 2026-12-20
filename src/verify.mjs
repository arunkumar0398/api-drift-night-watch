import { runAgent, tool } from '@future-agi/omega-sdk';
import { chatCompletionsModel } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { probe } from './probe.mjs';

// A separate Omega agent requests the independent HTTP contract check.
export async function verify(file, { provider = 'scripted' } = {}) {
  let evidence;
  const check = tool({
    name: 'verify_order_api',
    description: 'Run the independent HTTP contract verifier.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => { evidence = await probe(file); return evidence; }
  });
  let model;
  if (provider === 'scripted') {
    model = scriptedModel({ id: 'offline-verifier', turns: [
      { content: '', toolCalls: [{ id: 'verify-1', name: 'verify_order_api', arguments: {} }] },
      'Verification recorded.'
    ] });
  } else if (provider === 'local') {
    const url = new URL(process.env.OMEGA_MODEL_BASE_URL || 'http://127.0.0.1:8081/v1');
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error('Local checkpoint requires a loopback model endpoint');
    model = chatCompletionsModel({
      id: 'local-verifier', model: process.env.OMEGA_MODEL || 'local-qwen',
      baseUrl: url.href.replace(/\/$/, ''), retry: false
    });
  } else throw new Error('Unknown verifier provider');
  await runAgent({
    name: 'Order API verifier',
    instructions: 'Call verify_order_api once and report its result.',
    model: model.id, tools: [check]
  }, 'Verify the repaired order API.', { providers: [model], maxTurns: 4 });
  if (!evidence) throw new Error('Omega did not execute the verification probe');
  return evidence;
}
