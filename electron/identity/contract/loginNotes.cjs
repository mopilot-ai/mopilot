// Who a saved login's name, pause and usage history belong to: the account, not the record or slot that holds it (identity/accountMeta.cjs, identity/usageHistory.cjs keep them; both account pools say when the account behind a login changed).

/**
 * The stores, as far as these two moves use them.
 * @typedef {{ claim: (harness: string, account: string, identity: string) => boolean, move: (harness: string, from: string, to: string) => void }} Notes
 * @typedef {{ forget: (harness: string, account: string) => unknown, move: (harness: string, from: string, to: string) => void }} Readings
 */

/**
 * A login slot was read as holding `identity`'s account: another account than before takes neither the slot's notes nor
 * its usage history. Being signed out or not read is no account, and is not passed here.
 * @param {Notes | null | undefined} meta
 * @param {Readings | null | undefined} history
 * @param {string} harness
 * @param {string} account
 * @param {string} identity
 */
function claimSlot(meta, history, harness, account, identity) {
  if (meta?.claim(harness, account, identity)) history?.forget(harness, account);
}

/**
 * The same account signed in again as a new record: the old record's notes and usage history go to it.
 * @param {Notes | null | undefined} meta
 * @param {Readings | null | undefined} history
 * @param {string} harness
 * @param {string} from
 * @param {string} to
 */
function moveNotes(meta, history, harness, from, to) {
  meta?.move(harness, from, to);
  history?.move(harness, from, to);
}

module.exports = { claimSlot, moveNotes };
