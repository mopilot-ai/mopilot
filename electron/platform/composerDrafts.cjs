// Window-owned composer drafts without audio (typed text, attachments, goal mode), kept across a reload or restart in their own file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { writePrivate, readStoreFile } = require('./fsutil.cjs');

const VERSION = 1;
/** Nothing worth keeping: sending clears the composer, and a restart must not bring the sent message back. */
const empty = (d) => !String(d.text ?? '').trim() && !d.attachments.length && !d.goal;

/**
 * Apart from audio-drafts.json on purpose: an older build reads that file and never clears a text draft there, so a
 * sent message would come back on every restart. This file is one an older build ignores.
 * @param {() => string} root the userData folder
 */
function createComposerDrafts(root) {
  const file = path.join(root(), 'composer-drafts.json');
  const { data, error: readError } = readStoreFile(file, 'composer drafts');
  const error =
    readError ?? (data?.version != null && data.version !== VERSION ? new Error('Composer drafts need a newer version of MoPilot') : null);
  /** @type {Record<string, { draft: any, session: string | null, sender: number | string | null }>} */
  let records = data?.version === VERSION && data.records && typeof data.records === 'object' ? data.records : {};
  /** This app run: a record from another run belongs to whichever window asks first. */
  const session = crypto.randomUUID();
  const closed = new Set();
  // every caller refuses first when the file is a newer build's
  const save = (next) => {
    fs.mkdirSync(root(), { recursive: true, mode: 0o700 });
    // a draft is a convenience copy: an atomic write without fsync keeps typing off the disk's flush on main
    writePrivate(file, JSON.stringify({ version: VERSION, records: next }), fs);
    records = next;
  };
  return {
    /** The drafts this window takes: its own (a reload), the last run's, and those of windows closed since. */
    drafts(sender = 0) {
      if (error) throw error;
      const mine = Object.entries(records).filter(
        ([, r]) => r.session !== session || r.sender === sender || (r.sender != null && closed.has(r.sender)),
      );
      if (!mine.length) return {};
      const next = { ...records };
      for (const [key, r] of mine) next[key] = { ...r, session, sender };
      if (mine.some(([, r]) => r.session !== session || r.sender !== sender)) save(next);
      return Object.fromEntries(mine.map(([key, r]) => [key, r.draft]));
    },
    /** The window's draft for `key`; the last window to type in a chat is the one whose draft is kept. */
    set(key, draft, sender = 0) {
      if (error) throw error;
      if (typeof key !== 'string' || !key || !draft || !Array.isArray(draft.attachments)) throw new Error('Invalid composer draft');
      if (empty(draft)) {
        if (key in records) save(Object.fromEntries(Object.entries(records).filter(([k]) => k !== key)));
        return;
      }
      save({ ...records, [key]: { draft: structuredClone(draft), session, sender } });
    },
    /** The window is gone: its drafts go to the next window that asks. */
    close(sender) {
      closed.add(sender);
    },
    /** The chat was deleted: its draft goes with it. */
    delete(key) {
      if (error) throw error;
      if (key in records) save(Object.fromEntries(Object.entries(records).filter(([k]) => k !== key)));
    },
  };
}

module.exports = { createComposerDrafts };
