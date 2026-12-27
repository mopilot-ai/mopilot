// A turn's diff on its way back to disk (Undo, Redo). It shows a saved secret as its name and dots: the file gets the value.
'use strict';
const { redactor: appRedactor } = require('../../shared/secretRedact.cjs');

/** Where a file's lines begin in a diff, after the lines that name it. */
const HUNK = '@@ ';
const FILE = 'diff --git ';

/**
 * The patch git applies, and the labels in it that can't become a value again. A label is only words, and an agent can put one of
 * another chat's secret into a file, so a line that is about to be written gets a value only when that very line was shown for a
 * real one, or the secret is this chat's own, whose file its agent has. A line git looks for is in the file already. The lines that
 * name a file were shown as they are, and what stands beside a hunk's numbers is written into none.
 * @param {string} shown
 * @param {boolean} reverse
 * @param {(form: string) => boolean} own whether the chat that asks has a secret of this form
 * @param {ReturnType<typeof import('../../shared/secretRedact.cjs').createRedactor>} [redactor]
 * @returns {{ patch: string, lost: string[] }}
 */
function patchWithValues(shown, reverse, own, redactor = appRedactor) {
  const found = [' ', reverse ? '+' : '-'];
  /** @type {Set<string>} */
  const lost = new Set();
  let inFile = false;
  const lines = shown.split('\n').map((/** @type {string} */ line) => {
    if (line.startsWith(HUNK)) inFile = true;
    else if (line.startsWith(FILE)) inFile = false;
    if (!inFile || line.startsWith(HUNK)) return line;
    const sure = found.includes(line[0]) || redactor.wasShown(line);
    const back = redactor.reveal(line, sure ? () => true : own);
    for (const label of back.lost) lost.add(label);
    return back.text;
  });
  return { patch: lines.join('\n'), lost: [...lost] };
}

module.exports = { patchWithValues };
