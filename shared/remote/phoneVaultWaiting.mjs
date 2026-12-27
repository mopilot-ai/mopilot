// The messages a phone keeps in its vault until the other end takes them: those for the computers it is paired with, and those for the machines it reaches itself.
import { copy } from './phoneVaultRow.mjs';

/** @typedef {{ user: string, items: unknown[] }} Waiting the messages, with the account they belong to */
/** @typedef {'outbox' | 'hostOutbox'} Kind */

/** Forgets what waits for one computer or machine. @param {any} state @param {Kind} kind @param {string} id */
export function dropWaiting(state, kind, id) {
  if (state[kind]) state[kind].items = state[kind].items.filter((/** @type {any} */ item) => item?.pairId !== id);
}

/**
 * The vault's calls for them; each reads null when there are none.
 * @param {<T>(read: (state: any) => T) => Promise<T>} view
 * @param {(change: (state: any) => void) => Promise<unknown>} mutate
 */
export function waitingMessages(view, mutate) {
  const get = (/** @type {Kind} */ kind) => () => view((s) => s[kind] ?? null);
  const set = (/** @type {Kind} */ kind) => (/** @type {Waiting | null} */ waiting) =>
    mutate((s) => {
      s[kind] = waiting ? copy(waiting) : null;
    });
  return { getOutbox: get('outbox'), setOutbox: set('outbox'), getHostOutbox: get('hostOutbox'), setHostOutbox: set('hostOutbox') };
}
