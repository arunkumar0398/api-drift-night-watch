import { applyAdapterPlan } from './contract-adapter.mjs';

/**
 * Robust deep cloning utility to prevent mutating the original review item.
 * Supports basic nested objects, arrays, and primitive values.
 */
function deepClone(val) {
  if (val === null || typeof val !== 'object') {
    return val;
  }
  if (Array.isArray(val)) {
    return val.map(item => deepClone(item));
  }
  const cloned = {};
  for (const key of Object.keys(val)) {
    cloned[key] = deepClone(val[key]);
  }
  return cloned;
}

/**
 * Deep equality checker for validation.
 */
function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!keysB.includes(key)) return false;
    if (!deepEqual(a[key], b[key])) return false;
  }
  return true;
}

/**
 * Resolves a pending human-review item based on the reviewer's decision.
 *
 * @param {Object} item - The pending review item.
 * @param {Object} decision - The explicit decision from the reviewer (approve/reject).
 * @param {Object} [options] - Additional optional schema or policy contexts.
 * @returns {Object} Auditable resolution result.
 */
export function resolveReview(item, decision, options = {}) {
  // 1. Accept and validate inputs
  if (!item || typeof item !== 'object') {
    throw new Error('Review item is required and must be an object');
  }
  if (!decision || typeof decision !== 'object') {
    throw new Error('Reviewer decision is required and must be an object');
  }

  // 2. Prevent resolution of previously resolved items (Requirement 7)
  if (item.decision !== 'review' || item.resolved === true) {
    throw new Error('Cannot resolve item: item has already been resolved or is not pending review');
  }

  const rawAction = decision.action || decision.type;
  if (typeof rawAction !== 'string') {
    throw new Error('Decision action/type is required and must be a string');
  }

  const action = rawAction.toLowerCase();
  if (action !== 'approve' && action !== 'approval' && action !== 'reject' && action !== 'rejection') {
    throw new Error(`Unsupported decision action: "${rawAction}". Must be approval or rejection.`);
  }

  if (decision.schema !== undefined || decision.policy !== undefined) {
    throw new Error('Reviewer-supplied schema or policy overrides are not allowed');
  }

  // 3. Resolve extra context/metadata strictly from trusted application options
  const schema = options?.schema;
  const policy = options?.policy;
  const resolvedBy = decision.resolvedBy || options?.resolvedBy || 'human-reviewer';
  const resolvedAt = new Date().toISOString();

  // Ensure 'before' structure exists
  if (!item.before || typeof item.before !== 'object') {
    throw new Error('Review item must contain a valid "before" state object');
  }

  // Create deep clone of the "before" object to ensure zero mutation of original item (Requirement 8)
  const clonedBefore = deepClone(item.before);

  // --- REJECTION PATH ---
  if (action === 'reject' || action === 'rejection') {
    const reason = decision.reason;
    // Rejection requires a meaningful non-empty reason (Requirement 6)
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new Error('Rejection requires a meaningful non-empty reason');
    }

    return {
      name: item.name,
      service: item.service,
      decision: 'rejected',
      before: clonedBefore,
      reason: reason.trim(),
      resolvedAt,
      resolvedBy,
      resolved: true
    };
  }

  // --- APPROVAL PATH ---
  if (action === 'approve' || action === 'approval') {
    // Prevent schema repair for unavailable upstream services, e.g., HTTP 503 (Requirement 9)
    const status = item.before.status;
    if (status === 503 || (status >= 500 && status < 600)) {
      throw new Error(`Cannot approve schema repair for unavailable upstream HTTP service (HTTP ${status})`);
    }

    if (!schema || typeof schema !== 'object') {
      throw new Error('Schema is required for approval to validate mappings');
    }

    if (!policy || typeof policy !== 'object') {
      throw new Error('Policy is required for approval');
    }

    const mapping = decision.mapping;
    // Reject malformed or ambiguous mappings (Requirement 5)
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
      throw new Error('Approval requires a valid mapping object from observed response fields to required contract fields');
    }

    const mappingEntries = Object.entries(mapping);
    if (mappingEntries.length === 0) {
      throw new Error('Approval mapping cannot be empty');
    }

    const body = item.before.body || {};
    const schemaProps = schema.properties || {};
    const requiredFields = schema.required || [];

    const rename = {};
    const number = [];
    const destinationFields = new Set();
    const deleteDestinations = [];

    // Prepare a clone of before specifically for testing the adapter plan.
    // We will delete existing destination fields from the adapter's input body
    // to resolve the ambiguity and satisfy applyAdapterPlan's checks.
    const beforeForAdapter = deepClone(item.before);
    let targetObj = beforeForAdapter.body;
    if (targetObj && policy.envelopes && policy.envelopes.length === 1) {
      const env = policy.envelopes[0];
      if (targetObj[env] && typeof targetObj[env] === 'object') {
        targetObj = targetObj[env];
      }
    }

    for (const [sourceField, destField] of mappingEntries) {
      // Reject malformed mappings (Requirement 5)
      if (typeof sourceField !== 'string' || sourceField.trim() === '' ||
          typeof destField !== 'string' || destField.trim() === '') {
        throw new Error('Mapping keys and values must be non-empty strings');
      }

      // Reject unknown source fields (Requirement 4)
      if (!Object.hasOwn(body, sourceField)) {
        throw new Error(`Unknown source field in mapping: "${sourceField}"`);
      }

      // Reject invalid destinations: not in schema properties (Requirement 4)
      if (!Object.hasOwn(schemaProps, destField)) {
        throw new Error(`Invalid destination field in mapping: "${destField}" (not found in schema properties)`);
      }

      // Requirement 3: Approval mapping must go to a required contract field.
      if (!requiredFields.includes(destField)) {
        throw new Error(`Destination field "${destField}" is not a required contract field`);
      }

      // Reject ambiguous mappings: multiple source fields mapping to same destination (Requirement 5)
      if (destinationFields.has(destField)) {
        throw new Error(`Ambiguous mapping: multiple source fields map to the same destination field "${destField}"`);
      }
      destinationFields.add(destField);

      if (sourceField !== destField) {
        rename[sourceField] = destField;
        if (targetObj && Object.hasOwn(targetObj, destField)) {
          delete targetObj[destField];
          deleteDestinations.push(destField);
        }
      }

      // Check for necessary numeric conversions (Requirement 10, project's architecture)
      const propType = schemaProps[destField]?.type;
      if ((propType === 'number' || propType === 'integer') && typeof body[sourceField] === 'string') {
        number.push(destField);
      }
    }

    // Build the adapter plan (Requirement 10)
    const plan = {
      ...(policy.envelopes && policy.envelopes.length === 1 ? { unwrap: policy.envelopes[0] } : {}),
      rename,
      ...(number.length > 0 ? { number } : {}),
      ...(policy.defaults ? { defaults: Object.keys(policy.defaults) } : {})
    };

    // Apply and verify the generated plan (Requirement 3 & 10)
    let after;
    try {
      after = applyAdapterPlan(beforeForAdapter, schema, policy, plan);
    } catch (err) {
      throw new Error(`Mapping validation failed against contract: ${err.message}`);
    }

    return {
      name: item.name,
      service: item.service,
      decision: 'approved',
      before: clonedBefore,
      plan,
      after,
      resolvedAt,
      resolvedBy,
      mapping: deepClone(mapping),
      resolved: true,
      conflictResolution: {
        deleteDestinations
      }
    };
  }
}

/**
 * Replays an approved resolution against the original response body.
 *
 * @param {Object} response - The original unmodified response object.
 * @param {Object} resolution - The approved resolution result.
 * @param {Object} options - Trusted schema and policy context from the calling application.
 * @returns {Object} Reproduces the same verified response.
 */
export function replayResolution(response, resolution, options = {}) {
  // 1. Accept and validate inputs
  if (!response || typeof response !== 'object') {
    throw new Error('Original response is required and must be an object');
  }
  if (!resolution || typeof resolution !== 'object') {
    throw new Error('Resolution is required and must be an object');
  }

  // 2. Refuse unavailable upstream service repairs, including HTTP 503
  const status = response.status;
  if (status === 503 || (status >= 500 && status < 600)) {
    throw new Error(`Cannot replay resolution for unavailable upstream HTTP service (HTTP ${status})`);
  }

  // 3. Reject inconsistent, altered, unresolved, rejected, or malformed records during approval replay
  if (resolution.decision !== 'approved') {
    throw new Error('Only approved resolutions can be replayed');
  }
  if (resolution.resolved !== true) {
    throw new Error('Resolution record must be resolved');
  }
  if (!resolution.before || typeof resolution.before !== 'object') {
    throw new Error('Resolution record is missing before state');
  }
  if (!resolution.mapping || typeof resolution.mapping !== 'object') {
    throw new Error('Resolution record is missing mapping');
  }
  if (!resolution.plan || typeof resolution.plan !== 'object') {
    throw new Error('Resolution record is missing plan');
  }
  if (!resolution.after || typeof resolution.after !== 'object') {
    throw new Error('Resolution record is missing after state');
  }
  if (!resolution.conflictResolution || typeof resolution.conflictResolution !== 'object') {
    throw new Error('Resolution record is missing conflictResolution');
  }

  // 4. Require trusted schema and policy context from the calling application
  if (!options || typeof options !== 'object') {
    throw new Error('Options containing trusted schema and policy are required');
  }
  const { schema, policy } = options;
  if (!schema || typeof schema !== 'object') {
    throw new Error('Trusted schema context from the calling application is required');
  }
  if (!policy || typeof policy !== 'object') {
    throw new Error('Trusted policy context from the calling application is required');
  }

  // 5. For historical replay, require the original response status and body to match the approved record
  if (response.status !== resolution.before.status || !deepEqual(response.body, resolution.before.body)) {
    throw new Error('Original response does not match the approved record before state');
  }

  // 6. Run original contract adapter and reviewer-authorized conflict resolution validations
  const mapping = resolution.mapping;
  const mappingEntries = Object.entries(mapping);
  if (mappingEntries.length === 0) {
    throw new Error('Mapping cannot be empty');
  }

  // Preserve input immutability
  const clonedResponse = deepClone(response);

  // Unwrap envelope to locate the target body object
  let targetObj = clonedResponse.body;
  if (targetObj && policy.envelopes && policy.envelopes.length === 1) {
    const env = policy.envelopes[0];
    if (targetObj[env] && typeof targetObj[env] === 'object') {
      targetObj = targetObj[env];
    }
  }

  const schemaProps = schema.properties || {};
  const requiredFields = schema.required || [];
  const destinationFields = new Set();

  for (const [sourceField, destField] of mappingEntries) {
    if (typeof sourceField !== 'string' || sourceField.trim() === '' ||
        typeof destField !== 'string' || destField.trim() === '') {
      throw new Error('Mapping keys and values must be non-empty strings');
    }

    if (!targetObj || !Object.hasOwn(targetObj, sourceField)) {
      throw new Error(`Unknown source field in mapping: "${sourceField}"`);
    }

    if (!Object.hasOwn(schemaProps, destField)) {
      throw new Error(`Invalid destination field in mapping: "${destField}" (not found in schema properties)`);
    }

    if (!requiredFields.includes(destField)) {
      throw new Error(`Destination field "${destField}" is not a required contract field`);
    }

    if (destinationFields.has(destField)) {
      throw new Error(`Ambiguous mapping: multiple source fields map to the same destination field "${destField}"`);
    }
    destinationFields.add(destField);
  }

  const deleteDestinations = resolution.conflictResolution?.deleteDestinations || [];
  if (!Array.isArray(deleteDestinations)) {
    throw new Error('conflictResolution.deleteDestinations must be an array');
  }

  // Ensure no arbitrary deletions are permitted; only actual mapping destinations (where from !== to)
  const validDestinations = new Set(
    mappingEntries
      .filter(([from, to]) => from !== to)
      .map(([from, to]) => to)
  );

  for (const dest of deleteDestinations) {
    if (!validDestinations.has(dest)) {
      throw new Error(`Invalid conflict resolution: field "${dest}" is not an active mapping destination`);
    }
  }

  // Apply deletions to resolve ambiguity
  if (targetObj) {
    for (const dest of deleteDestinations) {
      if (Object.hasOwn(targetObj, dest)) {
        delete targetObj[dest];
      }
    }
  }

  // Replay the plan using the existing contract adapter, preserving safeguards
  let after;
  try {
    after = applyAdapterPlan(clonedResponse, schema, policy, resolution.plan);
  } catch (err) {
    throw new Error(`Mapping validation failed against contract during replay: ${err.message}`);
  }

  // 7. Validate that the approved mapping, execution plan, conflict-resolution instructions, original response, and recorded result all agree
  // Let's call resolveReview on a temporary pending item to verify consistency!
  const mockItem = {
    name: resolution.name,
    service: resolution.service,
    decision: 'review',
    before: response
  };
  const mockDecision = {
    action: 'approve',
    mapping: resolution.mapping
  };

  const expectedResolution = resolveReview(mockItem, mockDecision, { schema, policy });

  if (!deepEqual(resolution.plan, expectedResolution.plan)) {
    throw new Error('Inconsistent resolution record: execution plan does not match trusted plan');
  }
  if (!deepEqual(resolution.after, expectedResolution.after)) {
    throw new Error('Inconsistent resolution record: recorded result after state does not match trusted after state');
  }
  if (!deepEqual(resolution.conflictResolution, expectedResolution.conflictResolution)) {
    throw new Error('Inconsistent resolution record: conflict-resolution instructions do not match trusted conflict-resolution');
  }
  if (!deepEqual(resolution.mapping, expectedResolution.mapping)) {
    throw new Error('Inconsistent resolution record: approved mapping does not match trusted mapping');
  }

  return after;
}
