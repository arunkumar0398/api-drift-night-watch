#!/usr/bin/env node
import { validateEvidencePath, MIN_CONTINUOUS_MS, DEFAULT_MAX_GAP_MS } from '../src/evidence-validator.mjs';

function parseArgs(argv) {
  const args = { target: null, expectedCommit: null, minMs: MIN_CONTINUOUS_MS, maxGapMs: DEFAULT_MAX_GAP_MS, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--expected-commit') args.expectedCommit = argv[++i];
    else if (a === '--min-ms') args.minMs = Number(argv[++i]);
    else if (a === '--max-gap-ms') args.maxGapMs = Number(argv[++i]);
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node scripts/validate-evidence.mjs <evidence-dir-or-json> [--expected-commit SHA] [--min-ms N] [--max-gap-ms N] [--json]');
      process.exit(0);
    } else if (!args.target) {
      args.target = a;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.target) {
  console.error('Error: provide a path to a continuous evidence directory or JSON file.');
  process.exit(2);
}

const result = await validateEvidencePath(args.target, {
  expectedCommit: args.expectedCommit,
  minMs: args.minMs,
  maxGapMs: args.maxGapMs
});

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Evidence Validation: ${result.status} (${result.passedCount}/${result.totalChecks} checks passed)`);
  console.log(`Target: ${args.target} [${result.sourceType}]`);
  if (result.summary.runId) console.log(`Run ID: ${result.summary.runId}`);
  if (result.summary.commit) console.log(`Commit: ${result.summary.commit}`);
  console.log('');
  for (const c of result.checks) {
    const mark = c.passed ? 'PASS' : 'FAIL';
    console.log(`  [${mark}] ${c.label}`);
    console.log(`         ${c.detail}`);
  }
  if (result.warnings.length) {
    console.log('\nWarnings:');
    for (const w of result.warnings) console.log(`  - ${w}`);
  }
}

process.exit(result.valid ? 0 : 1);
