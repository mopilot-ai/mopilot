// The whole lines of a Claude Code transcript from a byte offset, for the read-only view of a native session (#5576, Phase 4, `host.native.read`): only a plain file is read (a link is never followed, a pipe never waited on), at most a bound of bytes per read, a line longer than its cap is skipped unread, and a last line not yet ended (the CLI still writing it) is left for the next read.
const { fs } = require('../../platform/ports/fs.cjs');

/** How much of a transcript one read goes through, and per read of the disk. */
const READ_MAX = 8 * 1024 * 1024;
const CHUNK = 64 * 1024;
/** The longest line that is decoded: a longer one (a huge pasted file, an image) is skipped without being read into memory whole. */
const LINE_MAX = 1024 * 1024;
const NEWLINE = 0x0a;
/** Never follow a link, never wait on a pipe. */
const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

/** @param {string} message @param {string} code */
const failure = (message, code) => Object.assign(new Error(message), { code });

/**
 * The transcript's whole lines from `from` (a line's start), oldest first: `{ at, end, text }`, `text` null for a line over `lineMax` (skipped, never decoded). Ends at the end of the file, or once `maxBytes` were gone through, which the last item says: the part of a skipped line gone through (`cut: true`: the next read goes on from its `end` with `inLine`, still skipping it), else `more: true` with no bytes (`at` = `end`: the next read goes on from there). What is not yet a whole line at the end of the file is not given. Stopping the iteration closes the file.
 * @param {string} file
 * @param {{ from?: number, inLine?: boolean, maxBytes?: number, lineMax?: number, open?: typeof fs.promises.open, signal?: AbortSignal }} [o] `inLine`: `from` is inside a line being skipped (a read before was cut in it), so the rest of that line is skipped too; `signal`: once aborted (the page's time is up), no more of the file is read and the read fails
 * @returns {AsyncGenerator<{ at: number, end: number, text: string | null, cut?: true, more?: true }>}
 */
async function* transcriptLines(
  file,
  { from = 0, inLine = false, maxBytes = READ_MAX, lineMax = LINE_MAX, open = fs.promises.open, signal } = {},
) {
  const fh = await open(file, OPEN_FLAGS);
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw failure('That transcript is not a plain file.', 'ENOTFILE');
    // a place past the end, or not at a line's start, is not one this file gave: it was replaced or cut since
    if (from > st.size) throw failure('That is not a place in this transcript.', 'bad_cursor');
    if (from > 0 && !inLine) {
      const before = Buffer.alloc(1);
      await fh.read(before, 0, 1, from - 1);
      if (before[0] !== NEWLINE) throw failure('That is not a place in this transcript.', 'bad_cursor');
    }
    let offset = from;
    let lineAt = from;
    /** @type {Buffer[]} the bytes of the line being read, kept only while it is within its cap */
    let pending = [];
    let pendingBytes = 0;
    let over = inLine;
    while (offset - from < maxBytes) {
      signal?.throwIfAborted();
      const buffer = Buffer.alloc(Math.min(CHUNK, maxBytes - (offset - from)));
      const { bytesRead } = await fh.read(buffer, 0, buffer.length, offset);
      if (bytesRead === 0) return;
      const piece = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let nl = piece.indexOf(NEWLINE); nl !== -1; nl = piece.indexOf(NEWLINE, start)) {
        const end = offset + nl + 1;
        const tooLong = over || pendingBytes + (nl - start) > lineMax;
        yield { at: lineAt, end, text: tooLong ? null : Buffer.concat([...pending, piece.subarray(start, nl)]).toString('utf8') };
        pending = [];
        pendingBytes = 0;
        over = false;
        lineAt = end;
        start = nl + 1;
      }
      const rest = piece.subarray(start);
      if (!over && pendingBytes + rest.length > lineMax) {
        over = true;
        pending = [];
      } else if (!over) pending.push(Buffer.from(rest));
      pendingBytes += rest.length;
      offset += bytesRead;
    }
    // the budget ended before the end of the file: inside a line too long to keep, what was gone through of it is skipped (so a line longer than a read never holds every later one); else the read says more may follow from the last whole line's end, so a reader needs no second read to know
    yield over ? { at: lineAt, end: offset, text: null, cut: true } : { at: lineAt, end: lineAt, text: null, more: true };
  } finally {
    await fh.close();
  }
}

module.exports = { transcriptLines, READ_MAX, LINE_MAX };
