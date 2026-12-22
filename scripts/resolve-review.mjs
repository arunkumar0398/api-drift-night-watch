import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReview, replayResolution } from '../src/review-resolver.mjs';
import { cases } from '../src/shift-scenarios.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SHIFT_PATH = join(__dirname, '../evidence/continuous/continuous-20261221-133210/shift-result.json');
const DEFAULT_OUT_DIR = join(__dirname, '../resolutions');
const CANONICAL_ID_RE = /^review-([1-9]\d*)$/;

function parseArgs(args) {
  const options = {};
  const positionals = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        options[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        if (i + 1 < args.length && !args[i + 1].startsWith('--')) {
          options[key] = args[i + 1];
          i++;
        } else {
          options[key] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, options };
}

function deriveShiftScope(shiftData, shiftPath) {
  const rawId = typeof shiftData?.id === 'string' ? shiftData.id.trim() : '';
  if (/^[a-zA-Z0-9_-]{1,80}$/.test(rawId)) {
    return rawId;
  }
  return `shift-${createHash('sha256').update(resolve(shiftPath)).digest('hex').slice(0, 12)}`;
}

export function parseCanonicalReviewId(id, maxCount) {
  if (typeof id !== 'string') {
    throw new Error('Stable identifier is required (e.g. review-1)');
  }
  const match = id.match(CANONICAL_ID_RE);
  if (!match) {
    throw new Error(`Invalid stable identifier format "${id}". Must be canonical review-<positive integer> without leading zeros (e.g., review-1)`);
  }
  const num = Number(match[1]);
  if (!Number.isSafeInteger(num) || num < 1) {
    throw new Error(`Invalid stable identifier number "${id}". Must be a safe positive integer.`);
  }
  if (num > maxCount) {
    throw new Error(`No review item found with stable identifier "${id}" (valid range: review-1..review-${maxCount})`);
  }
  return { id: `review-${num}`, index: num - 1 };
}

async function exists(path) {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

async function writeExclusiveJson(filePath, data) {
  try {
    await writeFile(filePath, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      throw new Error(`A resolution file already exists at "${filePath}". Accidental overwrite and duplicate resolution are prevented.`);
    }
    throw err;
  }
}

async function main() {
  const { positionals, options } = parseArgs(process.argv.slice(2));
  const command = positionals[0];

  if (!command || command === 'help') {
    console.log(`API Drift Night Watch - Human Review Resolver CLI

Usage:
  node scripts/resolve-review.mjs list [--shift=<path>] [--out-dir=<path>]
  node scripts/resolve-review.mjs approve <identifier> --mapping='<json>' [--resolvedBy=<name>] [--shift=<path>] [--out-dir=<path>]
  node scripts/resolve-review.mjs reject <identifier> --reason='<text>' [--resolvedBy=<name>] [--shift=<path>] [--out-dir=<path>]
  node scripts/resolve-review.mjs replay <identifier> [--shift=<path>] [--out-dir=<path>]
`);
    return;
  }

  const shiftPath = options.shift || DEFAULT_SHIFT_PATH;
  const outDir = options['out-dir'] ? resolve(options['out-dir']) : DEFAULT_OUT_DIR;

  let shiftData;
  try {
    const content = await readFile(shiftPath, 'utf8');
    shiftData = JSON.parse(content);
  } catch (err) {
    console.error(`Error: Failed to load recorded shift from "${shiftPath}": ${err.message}`);
    process.exit(1);
  }

  const shiftScope = deriveShiftScope(shiftData, shiftPath);
  const resolutionsDir = join(outDir, shiftScope);
  const results = Array.isArray(shiftData.results) ? shiftData.results : [];
  const reviewItems = results.filter(item => item.decision === 'review');

  if (command === 'list') {
    console.log(`Shift: ${shiftScope}`);
    console.log(`Found ${reviewItems.length} review items in shift:`);
    console.log('--------------------------------------------------------------------------------');
    console.log(`${'Identifier'.padEnd(15)} | ${'Scenario Name'.padEnd(25)} | ${'Service'.padEnd(12)} | Resolution Status`);
    console.log('--------------------------------------------------------------------------------');
    for (let i = 0; i < reviewItems.length; i++) {
      const item = reviewItems[i];
      const identifier = `review-${i + 1}`;
      const resolutionPath = join(resolutionsDir, `${identifier}.json`);
      let status = 'Pending';
      if (await exists(resolutionPath)) {
        try {
          const content = await readFile(resolutionPath, 'utf8');
          const res = JSON.parse(content);
          status = res.decision === 'approved' ? 'Approved' : 'Rejected';
        } catch {
          status = 'Malformed Resolution';
        }
      }
      console.log(`${identifier.padEnd(15)} | ${item.name.padEnd(25)} | ${item.service.padEnd(12)} | ${status}`);
    }
    return;
  }

  let parsedId;
  try {
    parsedId = parseCanonicalReviewId(positionals[1], reviewItems.length);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  const { id, index } = parsedId;
  const item = reviewItems[index];
  const matchedCase = cases.find(c => c.name === item.name);
  if (!matchedCase) {
    console.error(`Error: No trusted case definition found for scenario "${item.name}"`);
    process.exit(1);
  }

  const resolutionPath = join(resolutionsDir, `${id}.json`);
  const trustedContext = { schema: matchedCase.schema, policy: matchedCase.policy };

  if (command === 'approve') {
    const mappingStr = options.mapping;
    if (!mappingStr) {
      console.error('Error: --mapping option is required for approval');
      process.exit(1);
    }

    let mapping;
    try {
      mapping = JSON.parse(mappingStr);
    } catch (err) {
      console.error(`Error: --mapping must be a valid JSON string: ${err.message}`);
      process.exit(1);
    }

    const pendingItem = {
      name: item.name,
      service: item.service,
      decision: 'review',
      before: item.before
    };

    let resolution;
    try {
      resolution = {
        ...resolveReview(
          pendingItem,
          { action: 'approve', mapping, resolvedBy: options.resolvedBy },
          trustedContext
        ),
        shiftId: shiftScope,
        reviewId: id
      };
    } catch (err) {
      console.error(`Error: Resolution failed: ${err.message}`);
      process.exit(1);
    }

    await mkdir(resolutionsDir, { recursive: true });
    try {
      await writeExclusiveJson(resolutionPath, resolution);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
    console.log(`Successfully approved review item "${id}" (${item.name}) for shift "${shiftScope}". Saved to "${resolutionPath}"`);
    return;
  }

  if (command === 'reject') {
    const reason = options.reason;
    if (!reason || typeof reason !== 'string' || reason.trim() === '') {
      console.error('Error: --reason option is required for rejection and must be a meaningful non-empty string');
      process.exit(1);
    }

    const pendingItem = {
      name: item.name,
      service: item.service,
      decision: 'review',
      before: item.before
    };

    let resolution;
    try {
      resolution = {
        ...resolveReview(
          pendingItem,
          { action: 'reject', reason, resolvedBy: options.resolvedBy },
          trustedContext
        ),
        shiftId: shiftScope,
        reviewId: id
      };
    } catch (err) {
      console.error(`Error: Rejection failed: ${err.message}`);
      process.exit(1);
    }

    await mkdir(resolutionsDir, { recursive: true });
    try {
      await writeExclusiveJson(resolutionPath, resolution);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
    console.log(`Successfully rejected review item "${id}" (${item.name}) for shift "${shiftScope}". Saved to "${resolutionPath}"`);
    return;
  }

  if (command === 'replay') {
    if (!(await exists(resolutionPath))) {
      console.error(`Error: No resolution file found for "${id}" at "${resolutionPath}"`);
      process.exit(1);
    }

    let resolution;
    try {
      const content = await readFile(resolutionPath, 'utf8');
      resolution = JSON.parse(content);
    } catch (err) {
      console.error(`Error: Failed to read resolution file: ${err.message}`);
      process.exit(1);
    }

    if (typeof resolution.shiftId !== 'string' || resolution.shiftId.trim() === '') {
      console.error('Error: Resolution record is missing required shiftId');
      process.exit(1);
    }
    if (resolution.shiftId !== shiftScope) {
      console.error(`Error: Shift mismatch — resolution belongs to "${resolution.shiftId}", not "${shiftScope}"`);
      process.exit(1);
    }
    if (typeof resolution.reviewId !== 'string' || resolution.reviewId.trim() === '') {
      console.error('Error: Resolution record is missing required reviewId');
      process.exit(1);
    }
    let parsedResId;
    try {
      parsedResId = parseCanonicalReviewId(resolution.reviewId, reviewItems.length);
    } catch (err) {
      console.error(`Error: Invalid reviewId in resolution record: ${err.message}`);
      process.exit(1);
    }
    if (parsedResId.id !== id) {
      console.error(`Error: Review identifier mismatch — resolution belongs to "${resolution.reviewId}", not "${id}"`);
      process.exit(1);
    }
    if (resolution.name !== item.name || resolution.service !== item.service) {
      console.error(`Error: Scenario identity mismatch — resolution is for "${resolution.name}" (${resolution.service}), not "${item.name}" (${item.service})`);
      process.exit(1);
    }

    try {
      const replayedResponse = replayResolution(item.before, resolution, trustedContext);
      console.log(`Replay successful for "${id}" (${item.name}) in shift "${shiftScope}".`);
      console.log('Reproduced verified response body:', JSON.stringify(replayedResponse.body, null, 2));
    } catch (err) {
      console.error(`Error: Replay validation failed: ${err.message}`);
      process.exit(1);
    }
    return;
  }

  console.error(`Error: Unknown command "${command}"`);
  process.exit(1);
}

main().catch(err => {
  console.error('Unhandled critical error:', err);
  process.exit(1);
});
