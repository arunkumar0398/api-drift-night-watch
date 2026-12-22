import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export const MIN_CONTINUOUS_MS = 21_600_000;
export const DEFAULT_MAX_GAP_MS = 900_000; // 15 minutes
export const DEFAULT_TIME_TOLERANCE_MS = 5_000; // rounding / event-flush slack
export const MIN_ACTIVITY_CYCLES = 2;

const SHA40_RE = /^[a-f0-9]{40}$/;

const SECRET_PATTERNS = [
  { name: 'github-classic-token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { name: 'github-fine-grained-token', re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { name: 'openai-style-key', re: /\bsk-[A-Za-z0-9_-]{24,}\b/ },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'private-key-header', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: 'sonar-token-assignment', re: /\bSONAR_TOKEN\s*[:=]\s*["']?[A-Za-z0-9_.-]{16,}/ },
  { name: 'bearer-token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}\b/ },
  { name: 'generic-secret-assignment', re: /\b(?:API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET_KEY|PASSWORD)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{16,}/i }
];

const CORE_MANIFEST_FILES = ['runtime.json', 'start-end.jsonl', 'events.jsonl', 'validation.json'];
const HANDOFF_EVENT_NAMES = new Set(['session_resumed', 'handoff', 'checkpoint_handoff', 'segment_started', 'worker_restarted']);

// Exact contract schemas from frozen src/shift-scenarios.mjs (e21f9a5852952557143a0569b92637567776eb1c)
const KNOWN_SCENARIO_SCHEMAS = {
  'orders-renamed': { status: 200, fields: { id: 'string', total: 'number' } },
  'products-numeric': { status: 200, fields: { sku: 'string', price: 'number' } },
  'users-nested': { status: 200, fields: { id: 'string', name: 'string' } }
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function validateRepairVerification(r) {
  if (!isPlainObject(r.after)) return 'missing_or_null_after';
  const expected = KNOWN_SCENARIO_SCHEMAS[r.name];
  const expectedStatus = expected?.status ?? 200;
  if (typeof r.after.status !== 'number' || r.after.status !== expectedStatus) return 'invalid_after_status';
  if (!Array.isArray(r.after.issues)) return 'missing_issues_array';
  if (r.after.issues.length > 0) return 'non_empty_issues';
  if (!isPlainObject(r.after.body)) return 'missing_after_body';
  if (expected) {
    for (const [key, type] of Object.entries(expected.fields)) {
      if (!Object.hasOwn(r.after.body, key)) return `missing_body_field:${key}`;
      const val = r.after.body[key];
      if (type === 'number' && (typeof val !== 'number' || !Number.isFinite(val))) return `invalid_body_type:${key}`;
      if (type === 'string' && typeof val !== 'string') return `invalid_body_type:${key}`;
    }
  }
  return null;
}

function parseIso(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function parseJsonl(text) {
  const entries = [];
  const invalidLines = [];
  const rawLines = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    rawLines.push(line);
    try {
      entries.push(JSON.parse(line));
    } catch {
      invalidLines.push(i + 1);
    }
  }
  return { entries, invalidLines, rawLines };
}

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function scanTextForSecrets(text, fileLabel) {
  const findings = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of SECRET_PATTERNS) {
      if (rule.re.test(line)) {
        findings.push({ file: fileLabel, line: i + 1, rule: rule.name });
      }
    }
  }
  return findings;
}

function makeCheck(id, label, passed, detail, category = 'internal_quality', severity = 'error') {
  return { id, label, passed: Boolean(passed), category, severity, detail };
}

function isMonotonic(timestamps) {
  for (let i = 1; i < timestamps.length; i++) {
    if (timestamps[i] < timestamps[i - 1]) {
      return { ok: false, index: i, prev: timestamps[i - 1], curr: timestamps[i] };
    }
  }
  return { ok: true };
}

function countExactDuplicates(lines) {
  const seen = new Set();
  let dupes = 0;
  for (const line of lines) {
    if (seen.has(line)) dupes++;
    seen.add(line);
  }
  return dupes;
}

/**
 * Validate a parsed continuous-run evidence bundle (in-memory, pure function).
 * Always derives counts from raw event logs and state results rather than blindly trusting summaries.
 */
export function validateContinuousBundle(bundle, options = {}) {
  const minMs = options.minMs ?? MIN_CONTINUOUS_MS;
  const maxGapMs = options.maxGapMs ?? DEFAULT_MAX_GAP_MS;
  const toleranceMs = options.timeToleranceMs ?? DEFAULT_TIME_TOLERANCE_MS;
  const minCycles = options.minCycles ?? MIN_ACTIVITY_CYCLES;
  const expectedCommit = options.expectedCommit ?? null;

  const {
    runtime = null,
    startEndEvents = [],
    startEndInvalidLines = [],
    events = [],
    eventsInvalidLines = [],
    eventsRawLines = [],
    health = [],
    healthInvalidLines = [],
    restarts = [],
    restartsInvalidLines = [],
    state = null,
    validation = null,
    checksums = null,
    presentFiles = [],
    secretFindings = [],
    sourceType = 'continuous-dir'
  } = bundle;

  const checks = [];
  const warnings = [];

  // 1. Single continuous execution (official eligibility)
  const sessions = Array.isArray(bundle.sessions) ? bundle.sessions : null;
  const sessionStartEvents = events.filter(e => e.event === 'session_started');
  const handoffEvents = events.filter(e => HANDOFF_EVENT_NAMES.has(e.event));
  const isSplit = Boolean(
    bundle.isSplit ||
    (sessions && sessions.length > 1) ||
    sessionStartEvents.length > 1 ||
    handoffEvents.length > 0 ||
    (Array.isArray(state?.segments) && state.segments.length > 1)
  );
  checks.push(makeCheck(
    'single_continuous_run',
    'Single continuous execution',
    !isSplit,
    isSplit
      ? `Split, handoff, or multi-session run detected (sessions=${sessions?.length ?? sessionStartEvents.length}, handoffs=${handoffEvents.length}, segments=${state?.segments?.length ?? 0})`
      : 'Single continuous execution without session handoffs',
    'official_eligibility'
  ));

  // 2. Start and end timestamps (official eligibility)
  const startEvent = startEndEvents.find(e => e.event === 'start');
  const endEvent = startEndEvents.find(e => e.event === 'end');
  const startedIso = startEvent?.at ?? runtime?.startedUtc ?? validation?.startedUtc ?? null;
  const endedIso = endEvent?.ended ?? endEvent?.at ?? runtime?.endedUtc ?? validation?.endedUtc ?? null;
  const startMs = parseIso(startedIso);
  const endMs = parseIso(endedIso);
  const hasStartEnd = startMs !== null && endMs !== null && endMs > startMs;
  checks.push(makeCheck(
    'start_end_timestamps',
    'Start and end timestamps',
    hasStartEnd,
    hasStartEnd
      ? `Start ${startedIso} -> End ${endedIso}`
      : `Missing or invalid timestamps (start=${startedIso ?? 'null'}, end=${endedIso ?? 'null'})`,
    'official_eligibility'
  ));

  // 3. Minimum 21,600,000 ms elapsed (official eligibility)
  const wallElapsedMs = hasStartEnd ? endMs - startMs : null;
  const reportedElapsedMs = typeof endEvent?.elapsedMs === 'number'
    ? endEvent.elapsedMs
    : (typeof runtime?.elapsedMs === 'number'
      ? runtime.elapsedMs
      : (typeof validation?.elapsedMs === 'number' ? validation.elapsedMs : null));
  const elapsedOk =
    wallElapsedMs !== null &&
    wallElapsedMs >= minMs &&
    (reportedElapsedMs === null || reportedElapsedMs >= minMs);
  checks.push(makeCheck(
    'minimum_elapsed_ms',
    `Minimum elapsed >= ${minMs.toLocaleString('en-US')} ms`,
    elapsedOk,
    `wallElapsedMs=${wallElapsedMs ?? 'null'}, reportedElapsedMs=${reportedElapsedMs ?? 'null'}, required=${minMs}`,
    'official_eligibility'
  ));

  // 4. Monotonic timestamps & within run window (internal quality)
  const eventTimes = events.map(e => parseIso(e.at)).filter(t => t !== null);
  const eventMono = isMonotonic(eventTimes);
  const healthTimes = health.map(h => parseIso(h.at)).filter(t => t !== null);
  const healthMono = isMonotonic(healthTimes);
  const healthElapsed = health.map(h => h.elapsedMs).filter(v => typeof v === 'number');
  const healthElapsedMono = isMonotonic(healthElapsed);
  const startEndTimes = startEndEvents.map(e => parseIso(e.at)).filter(t => t !== null);
  const startEndMono = isMonotonic(startEndTimes);
  const inWindow = !hasStartEnd || eventTimes.every(t => t >= startMs - toleranceMs && t <= endMs + toleranceMs);
  const nonNegativeDurations =
    (wallElapsedMs === null || wallElapsedMs >= 0) &&
    (reportedElapsedMs === null || reportedElapsedMs >= 0) &&
    ((state?.processingMs ?? 0) >= 0) &&
    ((state?.waitingMs ?? 0) >= 0);
  const monotonicOk = eventMono.ok && healthMono.ok && healthElapsedMono.ok && startEndMono.ok && inWindow && nonNegativeDurations;
  checks.push(makeCheck(
    'monotonic_duration',
    'Monotonic timestamps and durations',
    monotonicOk,
    monotonicOk
      ? 'All event timestamps, health clocks, and durations are monotonic, in-window, and non-negative'
      : `Ordering/bounds issue (events=${eventMono.ok}, healthAt=${healthMono.ok}, healthElapsed=${healthElapsedMono.ok}, startEnd=${startEndMono.ok}, inWindow=${inWindow}, nonNeg=${nonNegativeDurations})`,
    'internal_quality'
  ));

  // 5. Missing, malformed, truncated, or duplicated events (internal quality)
  const startEventsCount = startEndEvents.filter(e => e.event === 'start').length;
  const endEventsCount = startEndEvents.filter(e => e.event === 'end').length;
  const shiftCompletedCount = events.filter(e => e.event === 'shift_completed').length;
  const cycleEvents = events.filter(e => e.event === 'cycle_completed');
  const invalidJsonlDetails = [];
  if (startEndInvalidLines.length) invalidJsonlDetails.push(`start-end.jsonl:${startEndInvalidLines.join(',')}`);
  if (eventsInvalidLines.length) invalidJsonlDetails.push(`events.jsonl:${eventsInvalidLines.join(',')}`);
  if (healthInvalidLines.length) invalidJsonlDetails.push(`health.jsonl:${healthInvalidLines.join(',')}`);
  if (restartsInvalidLines.length) invalidJsonlDetails.push(`model-restarts.jsonl:${restartsInvalidLines.join(',')}`);
  const exactRawDupes = eventsRawLines.length ? countExactDuplicates(eventsRawLines) : 0;
  const duplicateCycleTimestamps = (() => {
    const seen = new Set();
    let dupes = 0;
    for (const ev of cycleEvents) {
      const t = parseIso(ev.at);
      const key = t !== null ? String(t) : `${ev.at}|${ev.name ?? ev.runId ?? ''}`;
      if (seen.has(key)) dupes++;
      seen.add(key);
    }
    return dupes;
  })();
  const eventsOk =
    startEventsCount === 1 &&
    endEventsCount === 1 &&
    shiftCompletedCount === 1 &&
    invalidJsonlDetails.length === 0 &&
    exactRawDupes === 0 &&
    duplicateCycleTimestamps === 0 &&
    state?.status === 'complete' &&
    events.length > 0;
  checks.push(makeCheck(
    'missing_or_duplicated_events',
    'No missing, malformed, or duplicated events',
    eventsOk,
    `start=${startEventsCount}, end=${endEventsCount}, shift_completed=${shiftCompletedCount}, stateStatus=${state?.status ?? 'missing'}, dupCycles=${duplicateCycleTimestamps}, rawDupes=${exactRawDupes}, invalidJsonl=[${invalidJsonlDetails.join('; ')}]`,
    'internal_quality'
  ));

  // 6. Intermediate health coverage & unexplained execution gaps (internal quality)
  const unexplainedGaps = [];
  const restartTimes = restarts.map(r => parseIso(r.at)).filter(t => t !== null);
  const checkGaps = (series, label, waitAllowanceFn = () => 0) => {
    for (let i = 1; i < series.length; i++) {
      const prev = parseIso(series[i - 1].at);
      const curr = parseIso(series[i].at);
      if (prev === null || curr === null) continue;
      const gap = curr - prev;
      if (gap <= maxGapMs) continue;
      const waitAllowance = waitAllowanceFn(series[i - 1], series[i]);
      const coveredByRestart = restartTimes.some(rt => rt >= prev && rt <= curr);
      if (gap - waitAllowance > maxGapMs && !coveredByRestart) {
        unexplainedGaps.push({
          series: label,
          from: series[i - 1].at,
          to: series[i].at,
          gapMs: gap
        });
      }
    }
  };
  checkGaps(events, 'events.jsonl', (_p, c) => (c.event === 'wait_completed' ? (c.waitingMs ?? 0) : 0));
  if (health.length > 1) {
    checkGaps(health, 'health.jsonl');
  }
  const healthCoverageRequired = sourceType === 'continuous-dir' && (wallElapsedMs ?? 0) >= minMs;
  const hasHealthCoverage = !healthCoverageRequired || (
    health.length >= 2 &&
    startMs !== null &&
    endMs !== null &&
    (parseIso(health[0].at) - startMs) <= maxGapMs &&
    (endMs - parseIso(health.at(-1).at)) <= maxGapMs
  );
  checks.push(makeCheck(
    'unexplained_execution_gaps',
    `Continuous health coverage & no gaps > ${maxGapMs.toLocaleString('en-US')} ms`,
    unexplainedGaps.length === 0 && hasHealthCoverage,
    unexplainedGaps.length > 0
      ? `${unexplainedGaps.length} gap(s): ${unexplainedGaps.slice(0, 3).map(g => `${g.series} ${g.gapMs}ms`).join(', ')}`
      : (hasHealthCoverage
        ? `No unexplained gaps detected (healthSamples=${health.length})`
        : `Insufficient health telemetry coverage (healthSamples=${health.length}, required across full run window)`),
    'internal_quality'
  ));

  // 7. Cycle count, activity floor, and verification reconciliation (internal quality)
  const results = Array.isArray(state?.results) ? state.results : [];
  const resultsCount = results.length;
  const cycleEventsCount = cycleEvents.length;
  const repairCount = results.filter(r => r.decision === 'repair').length;
  const healthyCount = results.filter(r => r.decision === 'healthy').length;
  const reviewCount = results.filter(r => r.decision === 'review').length;
  const verificationFailures = [];
  for (const r of results) {
    if (r.decision !== 'repair') continue;
    const err = validateRepairVerification(r);
    if (err) verificationFailures.push(`${r.name ?? 'unknown'}:${err}`);
  }
  const decisionSumMatches = (repairCount + healthyCount + reviewCount) === resultsCount;
  const validationCyclesMatch = validation?.completedCycles === undefined || validation.completedCycles === resultsCount;
  const validationStatusConsistent =
    validation === null ||
    (validation.status === state?.status && (validation.valid === undefined || validation.valid === true || state?.status !== 'complete'));
  const cycleEventsMatch = cycleEventsCount > 0 && cycleEventsCount === resultsCount;
  const meetsActivityFloor = resultsCount >= minCycles;
  const cyclesOk =
    meetsActivityFloor &&
    decisionSumMatches &&
    validationCyclesMatch &&
    validationStatusConsistent &&
    cycleEventsMatch &&
    verificationFailures.length === 0;
  checks.push(makeCheck(
    'cycle_count_reconciliation',
    'Cycle count, activity & verification reconciliation',
    cyclesOk,
    `results=${resultsCount} (min=${minCycles}), cycleEvents=${cycleEventsCount}, validation=${validation?.completedCycles ?? 'n/a'}, statusConsistent=${validationStatusConsistent}, failedVerifications=${verificationFailures.length}${verificationFailures.length ? ' [' + verificationFailures.slice(0, 4).join(', ') + ']' : ''}, decisions(repair=${repairCount}+healthy=${healthyCount}+review=${reviewCount})`,
    'internal_quality'
  ));

  // 8. Tirion selection reconciliation (official eligibility)
  const tirionResults = results.filter(r => r.source === 'tirion').length;
  const tirionEvents = cycleEvents.filter(e => e.source === 'tirion').length;
  const tirionValidation = validation?.tirionSelections;
  const tirionOk =
    tirionResults > 0 &&
    (cycleEventsCount === 0 || tirionEvents === tirionResults) &&
    (tirionValidation === undefined || tirionValidation === tirionResults);
  checks.push(makeCheck(
    'tirion_selection_reconciliation',
    'Tirion selection reconciliation',
    tirionOk,
    `results=${tirionResults}, events=${tirionEvents}, validation=${tirionValidation ?? 'n/a'}`,
    'official_eligibility'
  ));

  // 9. Deterministic fallback reconciliation (internal quality)
  const fallbackResults = results.filter(r => r.source === 'deterministic-fallback').length;
  const fallbackEvents = cycleEvents.filter(e => e.source === 'deterministic-fallback').length;
  const fallbackValidation = validation?.deterministicFallbacks;
  const repairSourceSum = tirionResults + fallbackResults;
  const fallbackOk =
    (cycleEventsCount === 0 || fallbackEvents === fallbackResults) &&
    (fallbackValidation === undefined || fallbackValidation === fallbackResults) &&
    repairSourceSum <= repairCount &&
    (repairCount === 0 || repairSourceSum === repairCount);
  checks.push(makeCheck(
    'fallback_reconciliation',
    'Deterministic fallback reconciliation',
    fallbackOk,
    `results=${fallbackResults}, events=${fallbackEvents}, validation=${fallbackValidation ?? 'n/a'}, tirion+fallback=${repairSourceSum}/${repairCount} repairs`,
    'internal_quality'
  ));

  // 10. Model and worker restart history (internal quality)
  const restartCount = restarts.length;
  const runtimeRestartCount = runtime?.modelServerRestarts;
  const validationRestartCount = validation?.modelServerRestarts;
  const restartsMono = isMonotonic(restartTimes);
  const restartCountMatches =
    (runtimeRestartCount === undefined || runtimeRestartCount === restartCount) &&
    (validationRestartCount === undefined || validationRestartCount === restartCount);
  const restartsOk = restartCountMatches && restartsMono.ok && restartsInvalidLines.length === 0;
  checks.push(makeCheck(
    'restart_history',
    'Model and worker restart history',
    restartsOk,
    `modelRestarts=${restartCount}, runtime=${runtimeRestartCount ?? 'n/a'}, validation=${validationRestartCount ?? 'n/a'}, monotonic=${restartsMono.ok}`,
    'internal_quality'
  ));

  // 11. Processing and waiting totals reconciled against RAW events.jsonl (internal quality)
  const resultProcessingSum = results.reduce((acc, r) => acc + (Number.isFinite(r.processingMs) ? r.processingMs : 0), 0);
  const eventProcessingSum = cycleEvents.reduce((acc, e) => acc + (Number.isFinite(e.processingMs) ? e.processingMs : 0), 0);
  const waitEventsSum = events
    .filter(e => e.event === 'wait_completed')
    .reduce((acc, e) => acc + (Number.isFinite(e.waitingMs) ? e.waitingMs : 0), 0);
  const stateProcessing = typeof state?.processingMs === 'number' ? state.processingMs : null;
  const stateWaiting = typeof state?.waitingMs === 'number' ? state.waitingMs : null;
  const procDiff = stateProcessing !== null ? Math.abs(stateProcessing - resultProcessingSum) : null;
  const eventProcDiff = cycleEvents.length > 0 && stateProcessing !== null ? Math.abs(stateProcessing - eventProcessingSum) : null;
  const waitDiff = stateWaiting !== null ? Math.abs(stateWaiting - waitEventsSum) : null;
  const accountedTotal = (stateProcessing ?? 0) + (stateWaiting ?? 0);
  const totalsOk =
    stateProcessing !== null &&
    stateWaiting !== null &&
    (procDiff === null || procDiff <= toleranceMs) &&
    (eventProcDiff === null || eventProcDiff <= toleranceMs) &&
    (waitDiff === null || waitDiff <= toleranceMs) &&
    accountedTotal >= minMs;
  checks.push(makeCheck(
    'processing_waiting_totals',
    'Processing and waiting time totals',
    totalsOk,
    `processing(state=${stateProcessing ?? 'null'}, sumResults=${resultProcessingSum}, sumEvents=${eventProcessingSum}), waiting(state=${stateWaiting ?? 'null'}, sumWaits=${waitEventsSum}), accounted=${accountedTotal}ms`,
    'internal_quality'
  ));

  // 12. Frozen execution commit SHA provenance (internal quality)
  const commitSources = [
    ['runtime.json', runtime?.commit],
    ['start_event', startEvent?.commit],
    ['end_event', endEvent?.commit],
    ['validation.json', validation?.commit]
  ];
  const requireAllSources = sourceType === 'continuous-dir';
  const missingCommitSources = commitSources
    .filter(([, val]) => typeof val !== 'string' || !val.trim())
    .map(([name]) => name);
  const invalidCommitSources = commitSources
    .filter(([, val]) => typeof val === 'string' && val.trim() && !SHA40_RE.test(val))
    .map(([name, val]) => `${name}=${val}`);
  const presentCommits = commitSources
    .map(([, val]) => val)
    .filter(val => typeof val === 'string' && val.trim());
  const uniqueCommits = [...new Set(presentCommits)];
  const commitsConsistent = uniqueCommits.length === 1;
  const matchesExpected = !expectedCommit || (uniqueCommits.length === 1 && uniqueCommits[0] === expectedCommit);
  const allMandatoryPresent = !requireAllSources || missingCommitSources.length === 0;
  const commitOk =
    allMandatoryPresent &&
    presentCommits.length > 0 &&
    invalidCommitSources.length === 0 &&
    commitsConsistent &&
    matchesExpected;
  checks.push(makeCheck(
    'frozen_execution_commit',
    'Frozen execution commit SHA provenance',
    commitOk,
    commitOk
      ? `All ${requireAllSources ? '4/4 mandatory ' : ''}sources match ${uniqueCommits[0]}`
      : `missing=[${missingCommitSources.join(', ')}], invalid=[${invalidCommitSources.join(', ')}], unique=[${uniqueCommits.join(', ')}]${expectedCommit ? `, expected=${expectedCommit}` : ''}`,
    'internal_quality'
  ));

  // 13. Evidence SHA-256 checksums & manifest completeness (internal quality)
  let checksumsOk = false;
  let checksumDetail = 'SHA256SUMS.txt missing';
  if (checksums) {
    const failed = checksums.entries.filter(e => !e.ok);
    const missing = checksums.missingFiles || [];
    const listedFiles = new Set(checksums.entries.map(e => e.file));
    const omittedCore = presentFiles.filter(f => CORE_MANIFEST_FILES.includes(f) && !listedFiles.has(f));
    checksumsOk = checksums.entries.length > 0 && failed.length === 0 && missing.length === 0 && omittedCore.length === 0;
    checksumDetail = checksumsOk
      ? `${checksums.entries.length}/${checksums.entries.length} SHA-256 digests verified (all core files covered)`
      : `verified=${checksums.entries.length - failed.length}/${checksums.entries.length}, failed=[${failed.map(f => f.file).join(', ')}], missing=[${missing.join(', ')}], omittedCore=[${omittedCore.join(', ')}]`;
  }
  checks.push(makeCheck(
    'evidence_checksums',
    'Evidence SHA-256 checksums & manifest coverage',
    checksumsOk,
    checksumDetail,
    'internal_quality'
  ));

  // 14. Credential leakage (official eligibility / security)
  const leaksOk = secretFindings.length === 0;
  checks.push(makeCheck(
    'credential_leakage',
    'No credential leakage detected',
    leaksOk,
    leaksOk
      ? 'Scanned evidence files; zero secret patterns matched'
      : `${secretFindings.length} potential leak(s): ${secretFindings.map(f => `${f.file}:${f.line}(${f.rule})`).join(', ')}`,
    'official_eligibility'
  ));

  if (resultsCount > 0 && tirionResults === repairCount && fallbackResults === 0) {
    warnings.push('Zero deterministic fallbacks recorded across all repair decisions.');
  }

  const passedCount = checks.filter(c => c.passed).length;
  const failedChecks = checks.filter(c => !c.passed);

  return {
    sourceType,
    valid: failedChecks.length === 0,
    status: failedChecks.length === 0 ? 'VALID' : 'INVALID',
    passedCount,
    totalChecks: checks.length,
    thresholds: {
      minElapsedMs: minMs,
      maxGapMs,
      timeToleranceMs: toleranceMs,
      minActivityCycles: minCycles
    },
    summary: {
      runId: runtime?.id ?? validation?.id ?? state?.id ?? null,
      commit: uniqueCommits[0] ?? null,
      startedUtc: startedIso,
      endedUtc: endedIso,
      elapsedMs: wallElapsedMs ?? reportedElapsedMs,
      processingMs: stateProcessing,
      waitingMs: stateWaiting,
      completedCycles: resultsCount,
      repairCount,
      healthyCount,
      reviewCount,
      tirionSelections: tirionResults,
      deterministicFallbacks: fallbackResults,
      modelServerRestarts: restartCount
    },
    checks,
    warnings,
    failedCheckIds: failedChecks.map(c => c.id)
  };
}

/**
 * Validate a standalone historical JSON summary file.
 */
export function validateStandaloneJson(data, filePath, options = {}) {
  const rawText = options.rawText ?? JSON.stringify(data);
  const secretFindings = scanTextForSecrets(rawText, filePath);

  if (Array.isArray(data?.segments)) {
    const totalProc = data.totals?.processingMs ?? 0;
    const totalWait = data.totals?.waitingMs ?? 0;
    return validateContinuousBundle({
      sourceType: 'historical-split-summary',
      isSplit: data.segments.length > 1,
      sessions: data.segments,
      state: {
        id: data.workflow ?? filePath,
        status: data.conclusion === 'success' ? 'complete' : 'incomplete',
        segments: data.segments,
        results: [],
        processingMs: totalProc,
        waitingMs: totalWait
      },
      runtime: { modelServerRestarts: 0 },
      secretFindings
    }, options);
  }

  if (Object.hasOwn(data ?? {}, 'completionVerified')) {
    const obs = data.lastObserved ?? {};
    return validateContinuousBundle({
      sourceType: 'historical-partial-snapshot',
      runtime: {
        id: data.runId,
        commit: data.sourceCommit,
        startedUtc: data.startedAt,
        endedUtc: data.endAt ?? null
      },
      startEndEvents: data.startedAt
        ? [{ at: data.startedAt, event: 'start', commit: data.sourceCommit, id: data.runId }]
        : [],
      state: {
        id: data.runId,
        status: obs.status ?? 'incomplete',
        results: [],
        processingMs: obs.processingMs ?? 0,
        waitingMs: obs.waitingMs ?? 0
      },
      validation: {
        id: data.runId,
        commit: data.sourceCommit,
        status: obs.status ?? 'incomplete',
        valid: false,
        completedCycles: obs.cycles,
        tirionSelections: obs.tirionSelections
      },
      secretFindings
    }, options);
  }

  if (data?.state && Array.isArray(data.events) && Array.isArray(data.cycles)) {
    const sessionStarts = data.events.filter(e => e.event === 'session_started');
    return validateContinuousBundle({
      sourceType: 'historical-six-hour-shift',
      isSplit: sessionStarts.length > 1,
      sessions: sessionStarts,
      runtime: {
        id: data.state.id,
        startedUtc: data.events[0]?.at ?? null,
        endedUtc: data.events.at(-1)?.at ?? null
      },
      events: data.events,
      state: {
        id: data.state.id,
        status: data.state.status,
        results: [],
        processingMs: data.state.activeMs ?? 0,
        waitingMs: 0
      },
      secretFindings
    }, options);
  }

  if (Array.isArray(data?.results) && typeof data?.processingMs === 'number') {
    return validateContinuousBundle({
      sourceType: 'historical-pilot',
      state: data,
      secretFindings
    }, options);
  }

  return validateContinuousBundle({
    sourceType: 'unknown-json',
    state: null,
    secretFindings
  }, options);
}

async function readTextIfExists(path) {
  if (!existsSync(path)) return null;
  return readFile(path, 'utf8');
}

export async function validateEvidencePath(targetPath, options = {}) {
  const abs = resolve(targetPath);
  const info = await stat(abs);

  if (info.isFile()) {
    const raw = await readFile(abs, 'utf8');
    const data = JSON.parse(raw);
    return validateStandaloneJson(data, targetPath, { ...options, rawText: raw });
  }

  if (!info.isDirectory()) {
    throw new Error(`Unsupported target path: ${targetPath}`);
  }

  const readJson = async name => {
    const text = await readTextIfExists(join(abs, name));
    if (text === null) return null;
    try { return JSON.parse(text); } catch { return null; }
  };

  const readJsonl = async name => {
    const text = await readTextIfExists(join(abs, name));
    if (text === null) return { entries: [], invalidLines: [], rawLines: [] };
    return parseJsonl(text);
  };

  const runtime = await readJson('runtime.json');
  const shiftResult = await readJson('shift-result.json');
  const fallbackState = shiftResult ? null : await readJson('state.json');
  const validation = await readJson('validation.json');
  const startEnd = await readJsonl('start-end.jsonl');
  const events = await readJsonl('events.jsonl');
  const health = await readJsonl('health.jsonl');
  const restarts = await readJsonl('model-restarts.jsonl');

  let checksums = null;
  const sumsText = await readTextIfExists(join(abs, 'SHA256SUMS.txt'));
  if (sumsText !== null) {
    const entries = [];
    const missingFiles = [];
    for (const line of sumsText.split('\n')) {
      const parsed = parseSha256ManifestLine(line);
      if (!parsed) continue;
      if (!parsed.ok) {
        entries.push({ expected: parsed.expected, file: parsed.file, actual: null, ok: false });
        continue;
      }
      const { expected, file } = parsed;
      const filePath = join(abs, file);
      if (!existsSync(filePath)) {
        missingFiles.push(file);
        entries.push({ expected, file, actual: null, ok: false });
        continue;
      }
      const buf = await readFile(filePath);
      const actual = sha256Buffer(buf);
      entries.push({ expected, file, actual, ok: actual === expected });
    }
    checksums = { entries, missingFiles };
  }

  const secretFindings = [];
  const dirEntries = await readdir(abs, { withFileTypes: true });
  const presentFiles = dirEntries.filter(e => e.isFile()).map(e => e.name);
  for (const entry of dirEntries) {
    if (!entry.isFile()) continue;
    const ext = entry.name.split('.').pop()?.toLowerCase() ?? '';
    if (!['json', 'jsonl', 'md', 'txt', 'log', 'mjs', 'js'].includes(ext)) continue;
    const text = await readFile(join(abs, entry.name), 'utf8');
    secretFindings.push(...scanTextForSecrets(text, entry.name));
  }

  return validateContinuousBundle({
    sourceType: 'continuous-dir',
    runtime,
    state: shiftResult ?? fallbackState,
    validation,
    startEndEvents: startEnd.entries,
    startEndInvalidLines: startEnd.invalidLines,
    events: events.entries,
    eventsInvalidLines: events.invalidLines,
    eventsRawLines: events.rawLines,
    health: health.entries,
    healthInvalidLines: health.invalidLines,
    restarts: restarts.entries,
    restartsInvalidLines: restarts.invalidLines,
    checksums,
    presentFiles,
    secretFindings
  }, options);
}

export function parseSha256ManifestLine(line) {
  const trimmed = String(line ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length < 66) return { ok: false, expected: trimmed, file: '(malformed line)' };
  const expected = trimmed.slice(0, 64);
  for (let i = 0; i < 64; i++) {
    const c = expected.charCodeAt(i);
    const isHex = (c >= 48 && c <= 57) || (c >= 97 && c <= 102);
    if (!isHex) return { ok: false, expected: trimmed, file: '(malformed line)' };
  }
  const sep = trimmed[64];
  if (sep !== ' ' && sep !== '\t') return { ok: false, expected: trimmed, file: '(malformed line)' };
  const file = trimmed.slice(65).trimStart();
  if (!file) return { ok: false, expected: trimmed, file: '(malformed line)' };
  return { ok: true, expected, file };
}
