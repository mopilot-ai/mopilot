// Going through a Claude Code transcript's records a chunk at a time: a file of hundreds of MB is never held whole, and the thread gives way
// between chunks, so another chat's read does not wait for it.
const fs = require('node:fs');
const { parseJsonRecord } = require('../../shared/jsonRecord.mjs');

/** How much of a transcript one read takes. */
const CHUNK = 4 * 1024 * 1024;
const NEWLINE = 0x0a;

/** @param {Buffer} data @param {number} from @param {number} to @param {(record: any, length: number, from: number) => void} visit */
function visitLine(data, from, to, visit) {
  if (to <= from) return;
  const parsed = parseJsonRecord(data.toString('utf8', from, to));
  if (parsed.ok) visit(parsed.record, to - from, from);
}

/**
 * Visits the records of a buffer's whole lines, one parsed at a time, and returns where the last of them ends: what follows is a line
 * cut off by the buffer's end, or one the CLI is still writing.
 * @param {Buffer} data @param {(record: any, length: number, from: number) => void} visit called with each record, its line's length in bytes and where in `data` it begins
 */
function eachLineOf(data, visit) {
  let from = 0;
  for (let to = data.indexOf(NEWLINE); to >= 0; to = data.indexOf(NEWLINE, from)) {
    visitLine(data, from, to, visit);
    from = to + 1;
  }
  return from;
}

/**
 * Visits every record of `file`, in file order. Not each has a uuid: one that is no message (a queued prompt was taken) may say what
 * becomes of one. A line that does not parse (one still being written) is left out.
 * @param {string} file @param {(record: any, from: number) => void} visit called with each record and where in the file its line begins
 */
async function eachRecord(file, visit) {
  // where in the file the data at hand begins
  let at = 0;
  const placed = (/** @type {any} */ record, /** @type {number} */ _length, /** @type {number} */ from) => visit(record, at + from);
  /** @type {Buffer} the start of a line the chunk before ended inside */
  let carry = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(file, { highWaterMark: CHUNK })) {
    const data = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    const end = eachLineOf(data, placed);
    carry = data.subarray(end);
    at += end;
  }
  visitLine(carry, 0, carry.length, placed);
}

/**
 * Whether `file` holds one of `texts`. Its bytes are searched a chunk at a time and nothing is parsed: a chat of gigabytes is gone through in
 * seconds, and the thread is free between chunks.
 * @param {string} file @param {string[]} texts
 */
async function holdsText(file, texts) {
  const wanted = texts.map((text) => Buffer.from(text));
  const longest = Math.max(...wanted.map((bytes) => bytes.length));
  /** @type {Buffer} the end of what was searched, where one of them may begin */
  let carry = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(file, { highWaterMark: CHUNK })) {
    const data = Buffer.concat([carry, chunk]);
    if (wanted.some((bytes) => data.includes(bytes))) return true;
    carry = data.subarray(Math.max(0, data.length - longest + 1));
  }
  return false;
}

module.exports = { eachRecord, eachLineOf, visitLine, holdsText, NEWLINE, CHUNK };
