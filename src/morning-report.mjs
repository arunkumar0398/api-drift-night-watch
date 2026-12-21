export function buildMorningReport(shift, scenarios, recovery) {
  if (!shift?.state || !Array.isArray(shift.cycles) || !Array.isArray(scenarios?.results) ||
      !Array.isArray(recovery?.control)) throw new Error('Invalid report evidence');
  return {
    shift: { id: shift.state.id, activeMs: shift.state.activeMs, status: shift.state.status,
      cycles: shift.cycles.length, verified: shift.cycles.filter(c => c.events.some(e =>
        e.event === 'verified' && Array.isArray(e.issues) && e.issues.length === 0)).length,
      sessions: shift.events.filter(e => e.event === 'session_started').length,
      start: shift.events[0]?.at, end: shift.events.at(-1)?.at },
    cycles: shift.cycles.map(({ runId, at }) => ({ runId, at })),
    scenarios: scenarios.results,
    recovery: { mode: recovery.mode, control: recovery.control, workflow: recovery.workflow,
      verification: recovery.verification }
  };
}

function summarizeServiceBreakdown(results) {
  if (!Array.isArray(results) || results.length === 0) return [];
  const map = new Map();
  for (const r of results) {
    const svc = r.service || 'unknown';
    if (!map.has(svc)) {
      map.set(svc, { service: svc, total: 0, repair: 0, healthy: 0, review: 0, tirion: 0, fallback: 0, processingMs: 0 });
    }
    const row = map.get(svc);
    row.total++;
    if (r.decision === 'repair') row.repair++;
    else if (r.decision === 'healthy') row.healthy++;
    else if (r.decision === 'review') row.review++;
    if (r.source === 'tirion') row.tirion++;
    else if (r.source === 'deterministic-fallback') row.fallback++;
    if (Number.isFinite(r.processingMs)) row.processingMs += r.processingMs;
  }
  return [...map.values()].sort((a, b) => a.service.localeCompare(b.service));
}

export function buildDashboardReport({
  continuous = null,
  pilot = null,
  rotatingSummary = null,
  legacyShift = null,
  scenarios = null,
  recovery = null,
  validationResults = [],
  qualityGate = null,
  generatedAt = new Date().toISOString()
} = {}) {
  // Determine primary continuous shift view without inventing missing values.
  let shiftView = null;
  if (continuous?.runtime && continuous?.state) {
    const results = Array.isArray(continuous.state.results) ? continuous.state.results : [];
    const tirion = results.filter(r => r.source === 'tirion').length;
    const fallback = results.filter(r => r.source === 'deterministic-fallback').length;
    const repair = results.filter(r => r.decision === 'repair').length;
    const healthy = results.filter(r => r.decision === 'healthy').length;
    const review = results.filter(r => r.decision === 'review').length;
    const startIso = continuous.runtime.startedUtc ?? null;
    const endIso = continuous.runtime.endedUtc ?? null;
    const elapsedMs = typeof continuous.runtime.elapsedMs === 'number'
      ? continuous.runtime.elapsedMs
      : (startIso && endIso ? Date.parse(endIso) - Date.parse(startIso) : null);
    const status = continuous.validation?.status ?? continuous.state.status ?? 'incomplete';
    shiftView = {
      sourceLabel: 'Continuous qualification run',
      id: continuous.runtime.id ?? continuous.state.id ?? null,
      commit: continuous.runtime.commit ?? null,
      status,
      isContinuousSingleRun: true,
      targetMs: continuous.runtime.durationTargetMs ?? 21_660_000,
      startUtc: startIso,
      endUtc: endIso,
      elapsedMs,
      completedCycles: results.length,
      verifiedRepairs: repair,
      healthyResponses: healthy,
      reviewQueue: review,
      tirionSelections: tirion,
      deterministicFallbacks: fallback,
      processingMs: typeof continuous.state.processingMs === 'number' ? continuous.state.processingMs : null,
      waitingMs: typeof continuous.state.waitingMs === 'number' ? continuous.state.waitingMs : null,
      modelName: continuous.runtime.modelName ?? continuous.runtime.modelFile ?? null,
      modelSha256: continuous.runtime.modelSha256 ?? null,
      restarts: Array.isArray(continuous.restarts) ? continuous.restarts : [],
      services: summarizeServiceBreakdown(results),
      reviewItems: results.filter(r => r.decision === 'review').map(r => ({
        name: r.name,
        service: r.service || 'unknown',
        reason: r.before?.status !== 200 ? `Upstream HTTP ${r.before?.status}` : 'Ambiguous alias or contract policy conflict'
      })),
      results
    };
  } else if (continuous?.partial) {
    const p = continuous.partial;
    const obs = p.lastObserved ?? {};
    shiftView = {
      sourceLabel: 'Partial continuous snapshot (historical)',
      id: p.runId ?? null,
      commit: p.sourceCommit ?? null,
      status: 'incomplete',
      isContinuousSingleRun: true,
      targetMs: p.targetMs ?? 21_660_000,
      startUtc: p.startedAt ?? null,
      endUtc: p.endAt ?? null,
      elapsedMs: null,
      completedCycles: typeof obs.cycles === 'number' ? obs.cycles : null,
      verifiedRepairs: null,
      healthyResponses: null,
      reviewQueue: null,
      tirionSelections: typeof obs.tirionSelections === 'number' ? obs.tirionSelections : null,
      deterministicFallbacks: null,
      processingMs: typeof obs.processingMs === 'number' ? obs.processingMs : null,
      waitingMs: typeof obs.waitingMs === 'number' ? obs.waitingMs : null,
      modelName: p.runtime?.model ?? null,
      modelSha256: p.runtime?.sha256 ?? null,
      note: p.reason ?? 'Snapshot only; end event unavailable.',
      restarts: null,
      services: [],
      reviewItems: [],
      results: []
    };
  }

  // Pilot dataset (rotating-model-selection.json)
  let pilotView = null;
  if (pilot && Array.isArray(pilot.results)) {
    const results = pilot.results;
    pilotView = {
      sourceLabel: 'Rotating live model pilot (6 cycles)',
      id: pilot.id ?? 'hosted-pilot',
      commit: null,
      status: pilot.status ?? 'complete',
      isContinuousSingleRun: false,
      targetMs: null,
      startUtc: null,
      endUtc: null,
      elapsedMs: (pilot.processingMs ?? 0) + (pilot.waitingMs ?? 0),
      completedCycles: results.length,
      verifiedRepairs: results.filter(r => r.decision === 'repair').length,
      healthyResponses: results.filter(r => r.decision === 'healthy').length,
      reviewQueue: results.filter(r => r.decision === 'review').length,
      tirionSelections: results.filter(r => r.source === 'tirion').length,
      deterministicFallbacks: results.filter(r => r.source === 'deterministic-fallback').length,
      processingMs: typeof pilot.processingMs === 'number' ? pilot.processingMs : null,
      waitingMs: typeof pilot.waitingMs === 'number' ? pilot.waitingMs : null,
      modelName: null,
      modelSha256: null,
      note: 'Short 6-cycle live pilot demonstrating all 6 scenarios across orders, products, users, and payments. Does not prove 6 continuous hours.',
      restarts: [],
      services: summarizeServiceBreakdown(results),
      reviewItems: results.filter(r => r.decision === 'review').map(r => ({
        name: r.name,
        service: r.service || 'unknown',
        reason: r.before?.status !== 200 ? `Upstream HTTP ${r.before?.status}` : 'Ambiguous alias (both total and amount present)'
      })),
      results
    };
  }

  // Split 2-segment rotating summary
  let rotatingSplitView = null;
  if (rotatingSummary && Array.isArray(rotatingSummary.segments)) {
    const totals = rotatingSummary.totals ?? {};
    rotatingSplitView = {
      sourceLabel: 'Historical 2-segment rotating workflow (split)',
      id: 'actions-run-50649337917',
      commit: null,
      status: rotatingSummary.conclusion === 'success' ? 'complete' : 'incomplete',
      isContinuousSingleRun: false,
      targetMs: 21_600_000,
      startUtc: null,
      endUtc: null,
      elapsedMs: (totals.processingMs ?? 0) + (totals.waitingMs ?? 0),
      completedCycles: totals.cycles ?? null,
      verifiedRepairs: totals.model !== undefined && totals.fallback !== undefined ? totals.model + totals.fallback : null,
      healthyResponses: null,
      reviewQueue: null,
      tirionSelections: totals.model ?? null,
      deterministicFallbacks: totals.fallback ?? null,
      processingMs: totals.processingMs ?? null,
      waitingMs: totals.waitingMs ?? null,
      modelName: null,
      modelSha256: null,
      note: rotatingSummary.qualification ?? 'Two sequential hosted segments; excluded from single-run continuous qualification.',
      segments: rotatingSummary.segments,
      restarts: null,
      services: [],
      reviewItems: [],
      results: []
    };
  }

  // Legacy 2-session six-hour shift
  let legacyShiftView = null;
  if (legacyShift?.state && Array.isArray(legacyShift.cycles)) {
    const startUtc = legacyShift.events?.[0]?.at ?? null;
    const endUtc = legacyShift.events?.at(-1)?.at ?? null;
    const sessions = legacyShift.events?.filter(e => e.event === 'session_started').length ?? 0;
    legacyShiftView = {
      sourceLabel: `Legacy ${sessions}-session shift (single order fixture)`,
      id: legacyShift.state.id,
      commit: null,
      status: legacyShift.state.status ?? 'complete',
      isContinuousSingleRun: false,
      targetMs: legacyShift.state.durationMs ?? 21_600_000,
      startUtc,
      endUtc,
      elapsedMs: legacyShift.state.activeMs ?? null,
      completedCycles: legacyShift.cycles.length,
      verifiedRepairs: legacyShift.cycles.filter(c => c.events?.some(e => e.event === 'verified' && Array.isArray(e.issues) && e.issues.length === 0)).length,
      healthyResponses: null,
      reviewQueue: null,
      tirionSelections: null,
      deterministicFallbacks: null,
      processingMs: legacyShift.state.activeMs ?? null,
      waitingMs: null,
      modelName: null,
      modelSha256: null,
      note: `Earlier ${sessions}-session workflow with a checkpoint handoff and repeated single order fixture.`,
      cycles: legacyShift.cycles.map(({ runId, at }) => ({ runId, at })),
      restarts: null,
      services: [],
      reviewItems: [],
      results: []
    };
  }

  return {
    generatedAt,
    datasets: {
      continuous: shiftView,
      pilot: pilotView,
      rotatingSplit: rotatingSplitView,
      legacyShift: legacyShiftView
    },
    scenarios: Array.isArray(scenarios?.results) ? scenarios.results : [],
    recovery: recovery && Array.isArray(recovery.control) ? {
      mode: recovery.mode ?? 'unknown',
      control: recovery.control,
      workflow: recovery.workflow ?? [],
      verification: recovery.verification ?? null
    } : null,
    validationResults,
    qualityGate: qualityGate ?? {
      historical: {
        label: 'Historical Analysis',
        status: 'passed-historical',
        commit: '701dd052e668379da47eb0592a18b348a814afd1',
        coveragePct: 83.2,
        ciRunUrl: 'https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50568068374',
        note: 'Superseded historical main-branch CI gate (not current coverage).'
      },
      frozen: {
        label: 'Frozen Qualification Commit',
        status: 'unavailable',
        commit: 'e21f9a5852952557143a0569b92637567776eb1c',
        coveragePct: null,
        ciRunUrl: null,
        note: 'Qualification run continuous-20261221-061938 in progress; SonarQube coverage for this commit is not loaded into this static build.'
      },
      final: {
        label: 'Final Submission Commit',
        status: 'pending',
        commit: null,
        coveragePct: null,
        ciRunUrl: null,
        note: 'Will be created after qualification completes, evidence is validated, and submission-prep is merged to main.'
      },
      sonarUrl: 'https://sonarcloud.io/project/overview?id=arunkumar0398_api-drift-night-watch'
    }
  };
}
