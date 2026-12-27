// What the user says about a saved login, kept beside it (not in the harness's own record): a name of their own and whether automatic switching skips it. Pure, so main, the window and a Host read it the same way.
import { identityKey } from './identityKey.mjs';

/** The longest name a login can be given. */
export const MAX_ACCOUNT_NAME = 40;

/** The key of a login's entry: the one the fallback order and the chat records use for it. @param {string} harness @param {string} account */
export const metaKey = (harness, account) => identityKey(harness, account);

/**
 * A name as it is kept: one line, spaces collapsed, cut at MAX_ACCOUNT_NAME; null for nothing.
 * @param {unknown} value
 * @returns {string | null}
 */
export function cleanAccountName(value) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_ACCOUNT_NAME).trim() : '';
  return text || null;
}

/**
 * One entry with a change applied; null once it says nothing (no name, not paused), so such an entry is not kept.
 * @param {{ name?: string, paused?: true } | null | undefined} entry
 * @param {{ name?: unknown, paused?: unknown }} patch `name`: null or empty clears it; `paused`: a boolean
 * @returns {{ name?: string, paused?: true } | null}
 */
export function patchedMeta(entry, patch) {
  const name = 'name' in patch ? cleanAccountName(patch.name) : (entry?.name ?? null);
  const paused = 'paused' in patch ? patch.paused === true : entry?.paused === true;
  return name || paused ? { ...(name ? { name } : {}), ...(paused ? { paused: /** @type {const} */ (true) } : {}) } : null;
}
