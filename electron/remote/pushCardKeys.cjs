// The keys of this Mac's sealed card pushes (Lock Screen triage, behind phone.lockScreenTriage): a random key per paired phone, kept sealed on disk, handed to the phone over the sealed channel as a `push.cardKey` event and used only once the phone answers `push.cardKey.ack`, so a phone that cannot open it (an older app) keeps the pushes it had. A key is rotated after a week; the old one seals until the phone has acked the new one.
'use strict';
const { randomBytes } = require('node:crypto');
const { noteIgnored } = require('../ignored.cjs');
const { readSealedJson, writeSealedJson } = require('./sealedJson.cjs');
const { PUSH_CARD_KEY_EVENT, CARD_KEY_ROTATE_MS } = require('../../shared/remote/pushSettings.mjs');

/** An un-acked key is sent again when the phone next talks to the Mac, at most this often per pair. */
const RESEND_MS = 5 * 60_000;

/** @typedef {{ kid: string, key: string, at: number }} CardKey */
/** @typedef {{ use: CardKey | null, next: CardKey | null }} Slot */

const isKey = (/** @type {any} */ k) => /^[0-9a-f]{16}$/.test(k?.kid ?? '') && /^[0-9a-f]{64}$/.test(k?.key ?? '') && Number.isFinite(k.at);

class PushCardKeys {
  /**
   * @param {object} o
   * @param {string} o.file where the keys are kept (sealed like the other Mobile Remote files)
   * @param {import('./sealedJson.cjs').SafeStorage | null} o.safe
   * @param {import('./sealedJson.cjs').FsPromises} o.fs
   * @param {{ send(pairId: string, msg: object): Promise<void>, onMessage(fn: (pairId: string) => void): () => void }} o.channel
   * @param {{ list(): { pairId: string }[], onChange(fn: (list: { pairId: string }[]) => void): () => void }} o.devices
   * @param {() => boolean} o.enabled the flag; while off nothing is read, made or sent
   * @param {() => number} [o.now]
   * @param {(n: number) => Uint8Array} [o.random]
   */
  constructor(o) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.random = o.random ?? randomBytes;
    /** @type {Map<string, Slot>} */
    this.slots = new Map();
    /** @type {Map<string, number>} when each pair's pending key was last sent */
    this.sent = new Map();
    /** @type {Promise<void> | null} */
    this.ready = null;
    /** @type {Promise<unknown>} changes one after another, so the file ends as the last one left it */
    this.queue = Promise.resolve();
    const offDevices = o.devices.onChange(() => void this.refresh());
    const offMessages = o.channel.onMessage((pairId) => void this.refresh(pairId));
    this.off = () => {
      offDevices();
      offMessages();
    };
  }

  #load() {
    this.ready ??= readSealedJson({
      file: this.o.file,
      safe: this.o.safe,
      fs: this.o.fs,
    }).then(
      (read) => {
        for (const [pairId, slot] of Object.entries(read.found ? (read.value?.pairs ?? {}) : {})) {
          const s = /** @type {any} */ (slot);
          this.slots.set(pairId, {
            use: isKey(s?.use) ? s.use : null,
            next: isKey(s?.next) ? s.next : null,
          });
        }
      },
      (error) => {
        // an unreadable file is not replaced: the next call reads it again
        this.ready = null;
        throw error;
      },
    );
    return this.ready;
  }

  #serial(/** @type {() => Promise<void>} */ work) {
    const run = this.queue.then(() => this.#load()).then(work);
    this.queue = run.catch((error) => noteIgnored('keep the card push keys', error));
    return this.queue;
  }

  #save() {
    return writeSealedJson({
      file: this.o.file,
      safe: this.o.safe,
      fs: this.o.fs,
      value: { v: 1, pairs: Object.fromEntries(this.slots) },
    });
  }

  /**
   * Makes the keys that are due and hands over the ones not yet acked. `heard` names a phone that just spoke: its pending
   * key goes again if it has been a while. Resolves when done; never rejects.
   * @param {string} [heard]
   */
  refresh(heard) {
    if (!this.o.enabled()) return Promise.resolve();
    return this.#serial(async () => {
      const pairs = this.o.devices.list().map((d) => d.pairId);
      let changed = false;
      for (const id of [...this.slots.keys()])
        if (!pairs.includes(id)) {
          this.slots.delete(id);
          this.sent.delete(id);
          changed = true;
        }
      /** @type {[string, CardKey][]} */
      const send = [];
      for (const pairId of pairs) {
        const slot = this.slots.get(pairId) ?? { use: null, next: null };
        const due = !slot.next && (!slot.use || this.now() - slot.use.at >= CARD_KEY_ROTATE_MS);
        if (due) {
          slot.next = {
            kid: hex(this.random(8)),
            key: hex(this.random(32)),
            at: this.now(),
          };
          this.slots.set(pairId, slot);
          this.sent.delete(pairId);
          changed = true;
        }
        const last = this.sent.get(pairId);
        if (slot.next && (last === undefined || (pairId === heard && this.now() - last >= RESEND_MS))) send.push([pairId, slot.next]);
      }
      // a key is on disk before the phone has it, so a restart cannot lose one the phone will seal-check against
      if (changed) await this.#save();
      for (const [pairId, k] of send) this.#send(pairId, k);
    });
  }

  #send(/** @type {string} */ pairId, /** @type {CardKey} */ k) {
    this.sent.set(pairId, this.now());
    const msg = {
      id: `n_${this.now()}_cardkey`,
      t: this.now(),
      kind: 'event',
      ev: PUSH_CARD_KEY_EVENT,
      patch: { kid: k.kid, key: k.key },
    };
    this.o.channel.send(pairId, msg).catch((error) => {
      this.sent.delete(pairId);
      noteIgnored('send the card push key', error);
    });
  }

  /** The phone stored this key: it seals from now on. An ack of any other key changes nothing. @param {string} pairId @param {string} kid */
  ack(pairId, kid) {
    return this.#serial(async () => {
      const slot = this.slots.get(pairId);
      if (slot?.next?.kid !== kid) return;
      slot.use = slot.next;
      slot.next = null;
      this.sent.delete(pairId);
      await this.#save();
    });
  }

  /**
   * The key that seals a card push to this phone now, or null while the phone has acked none (or the file is not read yet):
   * that push goes as it did before. Also starts whatever is due, for the next one.
   * @param {string} pairId @returns {Uint8Array | null}
   */
  keyFor(pairId) {
    if (!this.o.enabled()) return null;
    void this.refresh();
    const key = this.slots.get(pairId)?.use?.key;
    return key ? Uint8Array.from(Buffer.from(key, 'hex')) : null;
  }

  stop() {
    this.off();
  }
}

const hex = (/** @type {Uint8Array} */ b) => Buffer.from(b).toString('hex');

module.exports = { PushCardKeys, RESEND_MS };
