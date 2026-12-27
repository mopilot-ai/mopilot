// Reading the usage out of another app's session files (backfill.cjs): a Claude Code transcript's requests from its lines, and a
// Codex rollout's from the core.
const { fs } = require('../platform/ports/fs.cjs');
const { createHash } = require('node:crypto');
const { openFramer } = require('../platform/coreFraming.cjs');
const { coreCall } = require('../platform/core.cjs');
const { isRequest } = require('./importStore.cjs');

/** @typedef {import('./importStore.cjs').Request} Request */

const ISO_RE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
/** How much of each end of what was read is compared before a transcript is read on. */
const EDGE = 16 * 1024;
const count = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/**
 * One transcript's requests: one per message id (its usage repeats on each of its records, and the last record's is final), at the
 * time of its last record. A record a fork or resume copied from another session (forkedFrom) is that session's, and left out here.
 * @param {AsyncIterable<string> | Iterable<string>} lines @param {Request[]} [before] what the lines before these held
 * @returns {Promise<Request[]>}
 */
async function claudeRequests(lines, before = []) {
  const byId = new Map(before.map((r) => [r[0], r]));
  for await (const raw of lines) {
    // Claude Code writes each record on one compact line: only an assistant's carries usage, so the rest are not parsed
    if (!raw.includes('"type":"assistant"')) continue;
    let d;
    try {
      d = JSON.parse(raw);
    } catch {
      continue;
    }
    const m = d?.type === 'assistant' ? d.message : null;
    if (!m || typeof m.id !== 'string' || !m.usage || typeof d.sessionId !== 'string' || d.forkedFrom) continue;
    if (typeof d.timestamp !== 'string' || !ISO_RE.test(d.timestamp) || m.model === '<synthetic>') continue;
    const u = m.usage;
    const model = typeof m.model === 'string' && m.model ? m.model : null;
    byId.set(m.id, [
      m.id,
      d.sessionId,
      d.timestamp,
      model,
      count(u.input_tokens),
      count(u.output_tokens),
      count(u.cache_read_input_tokens),
      count(u.cache_creation_input_tokens),
    ]);
  }
  return [...byId.values()];
}

/**
 * A Codex rollout's requests, read by the core (core/crates/rollout usage.rs): one per change of the thread's total, keyed as the
 * live tap keys it. A request the core gives in a shape this version cannot store fails the file, so it keeps what it had.
 * @param {string} file @param {typeof coreCall} [call] @returns {Promise<Request[]>}
 */
async function codexRequests(file, call = coreCall) {
  const list = await call('rollout.usage', undefined, file);
  if (!Array.isArray(list) || !list.every(isRequest)) throw new Error("The core's rollout usage is not a list of requests");
  return list;
}

/**
 * A file's lines, read as a stream so a large transcript is never held whole, framed by the core (platform/coreFraming.cjs). A last
 * line with no newline yet is one Claude Code is still writing, and is read at the next import.
 * @param {string} file @param {number} [maxUnits] the longest line it reads (the framer's own limit unless given)
 * @param {object} [o]
 * @param {number} [o.start] the byte to read from, where a line begins
 * @param {{ end: number }} [o.mark] told where the last whole line read ends
 * @param {() => void} [o.check] throws to stop the read; asked before each chunk
 * @returns {AsyncIterable<string>}
 */
async function* fileLines(file, maxUnits = undefined, { start = 0, mark, check } = {}) {
  const framer = openFramer(maxUnits);
  let at = start;
  if (mark) mark.end = start;
  try {
    for await (const chunk of fs.createReadStream(file, { start })) {
      check?.();
      const buffer = /** @type {Buffer} */ (chunk);
      const newline = buffer.lastIndexOf(10);
      if (mark && newline >= 0) mark.end = at + newline + 1;
      at += buffer.length;
      const framed = framer.push(buffer);
      for (const line of framed.lines) yield line.toString('utf8');
      // past a line longer than the framer takes it reads nothing more: the transcript is not read whole, so it is not taken as read
      if (framed.tooLong) throw Object.assign(new Error('A transcript line is too long to read'), { code: 'ETOOLONG' });
    }
  } finally {
    framer.close();
  }
}

/** A hash of the first and the last bytes before `end`: the same when what was read up to there is still there. @param {string} file @param {number} end */
async function edgesOf(file, end) {
  const length = Math.min(EDGE, end);
  const hash = createHash('sha1');
  const handle = await fs.promises.open(file, 'r');
  try {
    for (const position of [0, end - length]) {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, position);
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
  return hash.digest('base64');
}

module.exports = { claudeRequests, codexRequests, fileLines, edgesOf };
