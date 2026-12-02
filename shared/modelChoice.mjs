// A durable automatic model or effort choice outranks a native receipt; explicit picks and inherited defaults remain distinct.

/** A saved null means Automatic, even after the native session reports the model its last turn used. */
export function chatModelChoice(saved, reported, fallback) {
  return saved?.model === null ? null : (reported ?? saved?.model ?? fallback);
}

/** Resolve Automatic against the current recommendation before falling back to an older native configuration. */
export function effectiveModel(selected, recommended, configured = null) {
  return selected ?? recommended ?? configured ?? null;
}

/** A saved null effort means Automatic, even after the native session reports the effort its last turn ran at. */
export function chatEffortChoice(saved, reported, fallback) {
  return saved?.effort === null ? null : (reported ?? saved?.effort ?? fallback);
}

/** Automatic effort is the effective model's own default, then an older native configuration. */
export function effectiveEffort(selected, modelDefault, configured = null) {
  return selected ?? modelDefault ?? configured ?? null;
}
