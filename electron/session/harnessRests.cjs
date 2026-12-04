// How long a login rests after it could not answer, saved per login (shared/fallbackChain.mjs loginKey) so a restart remembers: a usage limit until its reset, other failures 1, 5, 25 and then 60 minutes when they repeat. Every chat reads the same rests.
const { fs } = require('../platform/ports/fs.cjs');
const { clock } = require('../platform/ports/clock.cjs');
const { readStateFile, writeAtomic } = require('../platform/fsutil.cjs');
const { isJsonRecord } = require('../../shared/jsonRecord.mjs');
const { noteIgnored } = require('../ignored.cjs');

const MINUTE = 60_000;
/** Failures in a row rest this long. */
const BACKOFF = Object.freeze([MINUTE, 5 * MINUTE, 25 * MINUTE, 60 * MINUTE]);
/** A used-up quota whose reset nobody named is looked at again after this long. */
const UNKNOWN_RESET = 60 * MINUTE;
/** A login that has gone this long past its last rest without failing starts the ladder over. */
const FORGET_AFTER = 60 * MINUTE;
/** No rest runs longer than this: a harness's reset time, or a clock set back, cannot park a login for good. */
const LONGEST = 7 * 24 * 60 * MINUTE;
/** The saved file's shape; one written in another is read as empty. */
const VERSION = 1;
/** The reasons that say something about the login. A model it no longer has is the chat's choice, not the login's health. */
const RESTING = new Set(['usage-limit', 'overload', 'signed-out', 'will-not-start']);

/** @typedef {{ until: number, reason: string, failures: number }} Rest */

/** @param {unknown} v @returns {v is Rest} */
const isRest = (v) => isJsonRecord(v) && Number.isFinite(v.until) && Number.isFinite(v.failures) && typeof v.reason === 'string';

class HarnessRests {
  /** @param {{ file: string, io?: typeof fs }} o */
  constructor({ file, io = fs }) {
    this.file = file;
    this.io = io;
    /** @type {Map<string, Rest> | null} read at first use */
    this.saved = null;
  }

  /** @returns {Map<string, Rest>} */
  all() {
    if (this.saved) return this.saved;
    /** @type {any} */
    let data = null;
    try {
      data = readStateFile(this.file, 'the resting logins', isJsonRecord);
    } catch (error) {
      // rests are advice: without them a chat tries a login once more
      noteIgnored('read the resting logins', error);
    }
    const rests = data?.version === VERSION && isJsonRecord(data.rests) ? data.rests : {};
    this.saved = new Map(Object.entries(rests).filter(([, v]) => isRest(v)));
    return this.saved;
  }

  /** The login's rest while it lasts. @param {string} login @returns {Rest | null} */
  active(login) {
    const rest = this.all().get(login);
    const now = clock.now();
    if (!rest || rest.until <= now) return null;
    // further off than any rest is made: the clock went back since
    if (rest.until - now > LONGEST) {
      rest.until = now + LONGEST;
      this.save();
    }
    return rest;
  }

  /**
   * The login could not answer for `reason`: it rests, longer each time in a row.
   * @param {string} login
   * @param {string} reason
   * @param {{ resetsAt?: number | null }} [o] when its usage comes back, when known
   * @returns {Rest | null} null for a reason that is not the login's
   */
  record(login, reason, { resetsAt = null } = {}) {
    if (!RESTING.has(reason)) return null;
    const now = clock.now();
    const before = this.all().get(login);
    // a harness reports one failure more than once: while it rests for the same reason it is the same failure
    const same = before && before.until > now && before.reason === reason;
    const failures = same ? before.failures : before && now - before.until < FORGET_AFTER ? before.failures + 1 : 1;
    const known = reason === 'usage-limit' && resetsAt !== null && resetsAt > now ? resetsAt : null;
    const wait = reason === 'usage-limit' ? UNKNOWN_RESET : BACKOFF[Math.min(failures, BACKOFF.length) - 1];
    const until = Math.min(known ?? (same ? before.until : now + wait), now + LONGEST);
    const rest = { until, reason, failures };
    this.all().set(login, rest);
    this.save();
    return rest;
  }

  /** The login answered, or the user asked for it again: its rest and ladder are over. @param {string} login */
  clear(login) {
    if (this.all().delete(login)) this.save();
  }

  save() {
    const now = clock.now();
    const all = this.all();
    for (const [login, rest] of all) if (now - rest.until >= FORGET_AFTER) all.delete(login);
    try {
      writeAtomic(this.file, JSON.stringify({ version: VERSION, rests: Object.fromEntries(all) }), this.io);
    } catch (error) {
      // kept in memory: this run still honours it
      noteIgnored('save the resting logins', error);
    }
  }
}

module.exports = { HarnessRests, BACKOFF, UNKNOWN_RESET, LONGEST };
