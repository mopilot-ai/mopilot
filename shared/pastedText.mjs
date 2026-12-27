// When pasted text becomes a file chip instead of composer text, and what that chip is called.

/** A paste of this many UTF-8 bytes or more is attached as a file. */
export const PASTE_FILE_BYTES = 32 * 1024;
/** A paste over this size is refused as an attachment (the clipboard is untouched). */
export const PASTE_MAX_BYTES = 8 * 1024 * 1024;

/** A plain paste (Command-Shift-V) over this many bytes is refused: the box takes text of this size at once, not much more. */
export const PLAIN_PASTE_MAX_BYTES = 1024 * 1024;
/** From this many lines on, a paste goes in as the blocks the editor makes, in one edit. */
export const MANY_LINES = 24;

const NAME = /^pasted-text(?:-(\d+))?\.txt$/;

/** UTF-8 length of a string. @param {string} text */
export function utf8Bytes(text) {
  return new TextEncoder().encode(text).length;
}

/** @param {string} text @returns {'inline' | 'attach' | 'too-big'} */
export function pasteDisposition(text) {
  // a code unit is at most 3 bytes: a short string cannot reach the threshold, so skip the encode
  if (text.length * 3 < PASTE_FILE_BYTES) return 'inline';
  const bytes = utf8Bytes(text);
  if (bytes < PASTE_FILE_BYTES) return 'inline';
  return bytes > PASTE_MAX_BYTES ? 'too-big' : 'attach';
}

/** Whether a plain paste is too long to put in the box as text. @param {string} text */
export function plainPasteTooLong(text) {
  return text.length * 3 > PLAIN_PASTE_MAX_BYTES && utf8Bytes(text) > PLAIN_PASTE_MAX_BYTES;
}

/** Whether the text has enough lines to go in as blocks. @param {string} text */
export function hasManyLines(text) {
  let lines = 1;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) if (++lines >= MANY_LINES) return true;
  return false;
}

/**
 * What a refused plain paste says: how to get the text in some other way, only a way that can work. `attach`: the chat takes a file.
 * @param {string} text @param {boolean} attach @param {string} key the paste key for the person's platform
 */
export function tooLongToPasteMessage(text, attach, key) {
  if (!attach) return 'Too long to paste as text.';
  return pasteDisposition(text) === 'too-big'
    ? 'Too long to paste as text. Save it as a file and attach that.'
    : `Too long to paste as text. Press ${key} to attach it.`;
}

/** The first free name among the chips already there: pasted-text.txt, pasted-text-2.txt, ... @param {string[]} taken */
export function pastedTextName(taken) {
  const used = new Set(taken);
  if (!used.has('pasted-text.txt')) return 'pasted-text.txt';
  let n = 2;
  while (used.has(`pasted-text-${n}.txt`)) n++;
  return `pasted-text-${n}.txt`;
}

/** @param {number} bytes */
function size(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The chip's words for a pasted-text attachment, or null for any other attachment; `missing`: its file is no longer there.
 * @param {{ kind: string; name: string; bytes?: number }} a @param {boolean} [missing]
 */
export function pastedTextLabel(a, missing = false) {
  const m = a.kind === 'file' ? NAME.exec(a.name) : null;
  if (!m) return null;
  const base = m[1] ? `Pasted text ${m[1]}` : 'Pasted text';
  if (missing) return `${base} · file missing`;
  return typeof a.bytes === 'number' ? `${base} · ${size(a.bytes)}` : base;
}
