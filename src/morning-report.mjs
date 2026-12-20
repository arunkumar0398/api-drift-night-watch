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
