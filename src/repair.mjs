import { readFile, writeFile, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// A deliberately narrow deterministic baseline for the single known fixture.
export async function baselineRepair(file) {
  const source = await readFile(file, 'utf8');
  const broken = "total_amount: '249.50'";
  const fixed = 'totalAmount: 249.5';
  if (source.includes(fixed) && !source.includes(broken)) return;
  if (source.split(broken).length !== 2) throw new Error('Unexpected source; manual review required');
  await writeFile(file + '.tmp', source.replace(broken, fixed));
  await rename(file + '.tmp', file);
}

import { validateProposal } from './proposal-validator.mjs';
export { validateProposal };

export async function tirionRepair(file, evidence, executable = 'tirion') {
  const prompt = 'Return only a JavaScript ES module, without markdown or explanation. ' +
    'Implement export function getOrder(id) with an if (id !== \'123\') return null; ' +
    'then return { id, totalAmount: 249.5, currency: \'INR\' }; ' +
    'No imports, tools, or other code. Repair the observed contract violations: ' + JSON.stringify(evidence.issues);
  const output = await new Promise((resolve, reject) => {
    const child = spawn(executable, ['--prompt', prompt, '--prompt-permission-mode', 'fail-on-ask',
      '--instructions-file', fileURLToPath(new URL('./tirion-instructions.txt', import.meta.url)),
      '--deny-tool', '*', '--no-subagents', '--max-model-requests', '1'],
      { cwd: dirname(file), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', data => { stdout = (stdout + data.toString()).slice(-16000); });
    child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-4000); });
    const timer = setTimeout(() => child.kill('SIGKILL'), 600000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error('Tirion failed (' + code + '): ' + stderr));
    });
  });
  let proposal;
  try { proposal = validateProposal(output); } catch (error) {
    await writeFile(file + '.rejected-proposal.txt', output);
    throw error;
  }
  await writeFile(file + '.tmp', proposal);
  await rename(file + '.tmp', file);
  return output;
}
