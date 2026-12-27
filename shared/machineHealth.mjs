// When a computer is short of disk or memory, for this Mac and for a machine's Host alike.

/** Below this much free disk, agents begin to fail. */
export const LOW_DISK_BYTES = 5e9;

/** The warnings a reading gives; a reading that says nothing gives none. @param {{ freeDisk?: number | null, memoryCritical?: boolean } | null | undefined} health */
export function lowKinds(health) {
  /** @type {('disk' | 'memory')[]} */
  const kinds = [];
  if (typeof health?.freeDisk === 'number' && health.freeDisk < LOW_DISK_BYTES) kinds.push('disk');
  if (health?.memoryCritical === true) kinds.push('memory');
  return kinds;
}
