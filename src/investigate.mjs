import { runAgent, tool } from '@future-agi/omega-sdk';
import { chatCompletionsModel } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { probe } from './probe.mjs';

// The checkpoint uses Omega's scripted provider for repeatable offline testing.
// A real model provider can be supplied to runAgent in a later checkpoint.
export async function investigate(file, { provider = 'scripted' } = {}) {
  let evidence;
  const inspect = tool({
    name: 'inspect_order_api',
    description: 'Read the order API contract probe result.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => { evidence = await probe(file); return evidence; }
  });
  const offlineModel = () => scriptedModel({ id: 'offline-investigator', turns: [
    { content: '', toolCalls: [{ id: 'probe-1', name: 'inspect_order_api', arguments: {} }] },
    'The contract probe has been recorded.'
  ] });
  let model;
  if (provider === 'scripted') model = offlineModel();
  else if (provider === 'local') {
    const url = new URL(process.env.OMEGA_MODEL_BASE_URL || 'http://127.0.0.1:8081/v1');
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      throw new Error('Local checkpoint requires a loopback model endpoint');
    model = chatCompletionsModel({
      id: 'local-investigator', model: process.env.OMEGA_MODEL || 'local-qwen',
      baseUrl: url.href.replace(/\/$/, ''), retry: false
    });
  } else throw new Error('Unknown investigator provider');
  const result = await runAgent({
    name: 'Order API investigator',
    instructions: 'Call inspect_order_api and report the observed contract violations.',
    model: model.id, tools: [inspect]
  }, 'Investigate the order API.', { providers: [model], maxTurns: 4 });
  if (!evidence) throw new Error('Omega did not execute the probe: ' + JSON.stringify({ content: result.content, toolResults: result.toolResults }).slice(0, 1200));
  return evidence;
}
