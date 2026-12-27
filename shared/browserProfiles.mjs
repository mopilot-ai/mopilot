// The built-in browser's named profiles (Settings → Browser → Profiles): their ids, partitions and names, shared by main and the pane.

import { SHARED_PARTITION } from './browserStorage.mjs';

export const MAX_PROFILES = 10;
export const MAX_NAME = 32;
export const DEFAULT_PROFILE = 'default';
export const DEFAULT_NAME = 'Default';
const PREFIX = 'persist:browser-p-';
const ID = /^[0-9a-f]{8}$/;

export function isProfileId(value) {
  return typeof value === 'string' && ID.test(value);
}

/** The partition of a profile; 'default' is the shared profile every chat used before profiles. */
export function partitionOf(id) {
  if (id === DEFAULT_PROFILE) return SHARED_PARTITION;
  if (!isProfileId(id)) throw new Error('Not a browser profile');
  return `${PREFIX}${id}`;
}

/** Whether a partition names a profile of its own, existing or deleted. */
export function isProfilePartition(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/** 'default', a profile's id, or null (a chat's own storage, or anything else). */
export function profileOf(partition) {
  if (partition === SHARED_PARTITION) return DEFAULT_PROFILE;
  const id = isProfilePartition(partition) ? partition.slice(PREFIX.length) : null;
  return isProfileId(id) ? id : null;
}

/**
 * A name as it is saved, or the reason it can't be: trimmed, without control characters, 1 to 32 code points,
 * not "Default" and not another profile's, whatever the case.
 * @param {unknown} raw
 * @param {{ id: string, name: string }[]} others
 * @returns {{ name: string } | { error: string }}
 */
export function cleanName(raw, others = []) {
  const text = String(raw ?? '')
    .replace(/[\p{Cc}\u2028\u2029]/gu, '')
    .trim();
  const name = [...text].slice(0, MAX_NAME).join('').trim();
  if (!name) return { error: 'Enter a name' };
  const lower = name.toLowerCase();
  if (lower === DEFAULT_NAME.toLowerCase() || others.some((p) => p.name.toLowerCase() === lower))
    return { error: 'A profile with that name already exists' };
  return { name };
}
