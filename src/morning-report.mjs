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
    const scenarioMap = new Map();
    for (const r of results) {
      const key = r.name || 'unknown';
      if (!scenarioMap.has(key)) {
        scenarioMap.set(key, { name: key, service: r.service || 'unknown', total: 0, repair: 0, healthy: 0, review: 0, tirion: 0, fallback: 0, processingMs: 0 });
      }
      const row = scenarioMap.get(key);
      row.total++;
      if (r.decision === 'repair') row.repair++;
      else if (r.decision === 'healthy') row.healthy++;
      else if (r.decision === 'review') row.review++;
      if (r.source === 'tirion') row.tirion++;
      else if (r.source === 'deterministic-fallback') row.fallback++;
      if (Number.isFinite(r.processingMs)) row.processingMs += r.processingMs;
    }
    const healthSamples = Array.isArray(continuous.health) ? continuous.health : [];
    const unhealthySamples = healthSamples.filter(h => h.modelHealthy === false);
    const finalSample = healthSamples.at(-1) ?? null;
    const prevSample = healthSamples.length >= 2 ? healthSamples.at(-2) : null;
    const endEvents = Array.isArray(continuous.startEnd)
      ? continuous.startEnd.filter(e => e.event === 'end')
      : [];
    const cleanEndEvent = endEvents.length === 1 && endEvents[0].code === 0 && endEvents[0].valid === true;
    const memoryReleasedOnExit = Boolean(
      prevSample && finalSample &&
      typeof prevSample.memFreeMb === 'number' &&
      typeof finalSample.memFreeMb === 'number' &&
      (finalSample.memFreeMb - prevSample.memFreeMb) >= 1024
    );
    const hasSupportingShutdownEvidence = Boolean(
      continuous.shutdownEvidence === true || (cleanEndEvent && memoryReleasedOnExit)
    );
    const finalShutdownExpected = Boolean(
      status === 'complete' &&
      continuous.validation?.valid === true &&
      unhealthySamples.length === 1 &&
      finalSample &&
      finalSample.modelHealthy === false &&
      endIso &&
      Math.abs(Date.parse(endIso) - Date.parse(finalSample.at)) <= 5000 &&
      hasSupportingShutdownEvidence
    );
    let maxHeartbeatGapMs = 0;
    for (let i = 1; i < healthSamples.length; i++) {
      const t0 = Date.parse(healthSamples[i - 1].at);
      const t1 = Date.parse(healthSamples[i].at);
      if (Number.isFinite(t0) && Number.isFinite(t1) && (t1 - t0) > maxHeartbeatGapMs) {
        maxHeartbeatGapMs = t1 - t0;
      }
    }
    const cycleEvents = Array.isArray(continuous.events)
      ? continuous.events.filter(e => e.event === 'cycle_completed')
      : [];
    const heartbeatSummary = healthSamples.length ? {
      totalSamples: healthSamples.length,
      healthySamples: healthSamples.length - unhealthySamples.length,
      unhealthySamples: unhealthySamples.length,
      maxHeartbeatGapMs,
      finalSampleAt: finalSample?.at ?? null,
      finalSampleHealthy: finalSample?.modelHealthy ?? null,
      finalShutdownSampleExpected: finalShutdownExpected,
      shutdownClassification: unhealthySamples.length === 0
        ? 'all-healthy'
        : (finalShutdownExpected ? 'expected-post-shutdown' : 'unexplained'),
      cleanEndEventVerified: cleanEndEvent,
      memoryReleasedOnExit,
      firstCycleAt: cycleEvents[0]?.at ?? null,
      lastCycleAt: cycleEvents.at(-1)?.at ?? null,
      samples: healthSamples.map(h => ({
        at: h.at, elapsedMs: h.elapsedMs, modelHealthy: h.modelHealthy,
        memFreeMb: h.memFreeMb, memTotalMb: h.memTotalMb, completedCycles: h.completedCycles,
        lastScenario: h.lastScenario ?? null, lastDecision: h.lastDecision ?? null
      }))
    } : null;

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
      scenarios: [...scenarioMap.values()],
      heartbeatSummary,
      cycleTimeline: cycleEvents.map((e, i) => ({
        cycle: i + 1, at: e.at, name: e.name, decision: e.decision,
        source: e.source ?? null, processingMs: e.processingMs
      })),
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
        status: 'passed',
        commit: 'e21f9a5852952557143a0569b92637567776eb1c',
        coveragePct: null,
        ciRunUrl: 'https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50741807016',
        note: 'Tests and SonarQube Cloud quality gate workflow PASSED (run 50741807016, 1m 4s).'
      },
      final: {
        label: 'Merged Main Evidence Commit (PR #1)',
        status: 'passed-main',
        commit: 'be501c1a4d9934c3fdd5974e25f5a4fbe0c5d632',
        coveragePct: 91.1,
        ciRunUrl: 'https://github.com/arunkumar0398/api-drift-night-watch/actions/runs/50960484539',
        note: 'PR #1 merged to main. 81/81 tests and SonarQube Cloud quality gate PASSED (run 50960484539; 91.1% new-code coverage). Post-qualification feature branch is gated separately.'
      },
      sonarUrl: 'https://sonarcloud.io/project/overview?id=arunkumar0398_api-drift-night-watch'
    }
  };
}
