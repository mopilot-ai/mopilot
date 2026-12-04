// What computer use accepts as text to put on the clipboard or into a field: a string, within a size an app can take.
//
// The limit and its check are ported from Orca's computer-clipboard-paste-validation.ts and clipboard-text.ts
// (github.com/stablyai/orca at 175cc6785d, MIT, copyright (c) 2026 Lovecast Inc.; notice in ./desktopBlockedKeys.NOTICE).

/** The most UTF-8 bytes one paste or clipboard write may carry. */
const MAX_PASTE_BYTES = 16 * 1024 * 1024;

/** Why `text` is refused, or null. A character is 1 to 3 UTF-8 bytes per UTF-16 unit, so most text needs no measuring. */
function pasteTextProblem(text) {
  if (typeof text !== 'string') return 'text must be a string';
  if (text.length > MAX_PASTE_BYTES || (text.length * 3 > MAX_PASTE_BYTES && Buffer.byteLength(text, 'utf8') > MAX_PASTE_BYTES))
    return 'The text is too large to paste safely (over 16 MB). Save it to a file instead.';
  return null;
}

module.exports = { MAX_PASTE_BYTES, pasteTextProblem };
