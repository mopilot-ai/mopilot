// Usage-data sharing is off unless the user turned it on: an unanswered choice (null) never shares.
/** @param {unknown} value */
export function shareUsageDataEnabled(value) {
  return value === true;
}
