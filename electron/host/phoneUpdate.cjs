// What a paired phone is offered of updating a machine's Host (#6151, flag `host.phoneUpdate`): how the update stands, as the machine's row has it, and the press, which this Mac carries out exactly as the row's Update.
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { isEnabled } = require('../platform/flags.cjs');
const { relayUpdateOn } = require('./releaseSource.cjs');

/** How long a phone's press waits for a refusal: an upload goes on after it, and the machine's row says how it ends. */
const ANSWER_MS = 5000;

/** @param {{ on?: () => boolean, relayOn?: () => boolean }} [o] `on`: the flag; `relayOn`: whether a machine with no ssh is updated from this Mac */
function createPhoneUpdate({ on = () => isEnabled('host.phoneUpdate'), relayOn = () => relayUpdateOn() } = {}) {
  return {
    /**
     * The row's update as a phone is told it, null when there is nothing to offer or show.
     * @param {{ id: string, status?: string, hostStale?: boolean, hostDiffers?: boolean, hostNewer?: boolean, update?: string, updatePercent?: number, updateError?: string, updateCommand?: string, pairedBy?: string }} row
     * @returns {{ state: 'available' | 'running' | 'waiting' | 'failed', percent?: number, error?: string } | null}
     */
    offer(row) {
      // a Mac this one only controls (paired by code) updates its own Host
      if (!on() || row.pairedBy === 'code') return null;
      if (row.update === 'running') return { state: 'running', ...(Number.isInteger(row.updatePercent) && { percent: row.updatePercent }) };
      if (row.update === 'waiting') return { state: 'waiting' };
      // the real cause, with the line to run on the machine when that is what it takes
      const error = row.update === 'failed' ? [row.updateError, row.updateCommand].filter(Boolean).join('\n').slice(0, 600) : '';
      if (row.update === 'failed') return { state: 'failed', ...(error && { error }) };
      // only a machine that is behind: not one that differs without an order, is newer, is away, or has no way from this Mac
      if (!row.hostStale || row.hostDiffers || row.hostNewer || row.status === 'offline') return null;
      if (row.id.startsWith('relay:') && !relayOn()) return null;
      return { state: 'available' };
    },
    /**
     * Runs the row's Update for a phone: a refusal reaches it, a long upload answers `started` and goes on.
     * @param {() => Promise<unknown>} run
     */
    async carryOut(run) {
      if (!on()) return run();
      const done = Promise.resolve(run());
      /** @type {any} */
      let timer;
      const waited = new Promise((resolve) => (timer = clock.setTimeout(() => resolve({ state: 'started' }), ANSWER_MS)));
      done.catch((error) => noteIgnored('update a machine’s Host for a phone', error));
      return Promise.race([done, waited]).finally(() => clock.clearTimeout(timer));
    },
  };
}

module.exports = { createPhoneUpdate, ANSWER_MS };
