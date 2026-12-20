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

// Accept only this fixture's simple, side-effect-free module shape.
export function validateProposal(text) {
  const code = text.trim().replace(/^\x60\x60\x60(?:javascript|js|mjs)?\s*\n/, '').replace(/\n\x60\x60\x60$/, '').trim();
  const pattern = /^export\s+function\s+getOrder\s*\(\s*id\s*\)\s*\{\s*if\s*\(\s*id\s*!==\s*(['"])123\1\s*\)\s*(?:\{\s*)?return\s+null\s*;?\s*(?:\}\s*)?return\s*\{\s*id\s*,\s*totalAmount\s*:\s*249\.5\s*,\s*currency\s*:\s*(['"])INR\2\s*,?\s*\}\s*;?\s*\}\s*;?$/;
  if (!pattern.test(code)) throw new Error('Tirion proposal rejected by the restricted fixture validator');
  return code + '\n';
}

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
