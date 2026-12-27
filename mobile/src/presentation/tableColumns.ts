// How wide each column of a reply's table is: as wide as its words where they fit, narrower (its longest cell on three lines at most) where that keeps the whole table on the screen, else a table that scrolls sideways.

/** A column's narrowest width, and the widest one that a table that scrolls gives it, in points, the space after its words included. */
export const COLUMN_MIN = 88;
export const COLUMN_MAX = 240;
/** The space between a column's words and the next column. */
export const COLUMN_GAP = 16;
/** The most lines a cell takes in a table narrowed to fit, and the room a line leaves unused where words wrap. */
const LINES = 3;
const RAGGED = 1.15;

const FULL = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;
const WIDE = /[A-Z0-9_#%&@+=<>~$€£¥≈]/;
const THIN = /[iIjlt.,:;'"|!()[\]{}/\\\- ]/;
/** About how wide `text` is on one line at `size`: a full-width character is as wide as the size, a Latin one about half of it. An estimate, so it errs wide. */
export function textWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += FULL.test(ch) ? 1 : THIN.test(ch) ? 0.34 : WIDE.test(ch) ? 0.67 : 0.56;
  return em * size;
}

/** The widest piece of `text` that a line cannot break in: a word or a path; full-width text breaks at every character. */
const widestWord = (text: string, size: number): number =>
  text.split(/\s+/).reduce((widest, word) => {
    let run = '';
    let most = widest;
    for (const ch of word) {
      run = FULL.test(ch) ? '' : run + ch;
      most = Math.max(most, textWidth(run, size));
    }
    return most;
  }, 0);

/** The columns' widths for the words of `rows` (a short row has fewer cells) set at `size`, where `room` points are in sight. */
export function columnWidths(rows: readonly (readonly string[])[], room: number, size: number): number[] {
  const columns = rows[0].map((_, c) => {
    const cells = rows.map((row) => row[c] ?? '');
    const line = Math.max(...cells.map((cell) => textWidth(cell, size)));
    const word = Math.max(...cells.map((cell) => widestWord(cell, size)));
    const whole = Math.max(COLUMN_MIN, line + COLUMN_GAP);
    // no narrower than its longest word, unless that is longer than any column goes
    const narrow = Math.max(COLUMN_MIN, Math.min(COLUMN_MAX, Math.max((line / LINES) * RAGGED, word) + COLUMN_GAP));
    return { whole, narrow: Math.min(whole, narrow) };
  });
  const sum = (of: 'whole' | 'narrow') => columns.reduce((total, column) => total + column[of], 0);
  if (sum('whole') <= room) return columns.map((column) => Math.ceil(column.whole));
  const spare = room - sum('narrow');
  if (spare < 0) return columns.map((column) => Math.ceil(Math.max(column.narrow, Math.min(column.whole, COLUMN_MAX))));
  // every column keeps what it needs, and what is left goes to those that wrap, by how much they lack
  const lack = sum('whole') - sum('narrow');
  return columns.map((column) => Math.floor(column.narrow + (spare * (column.whole - column.narrow)) / lack));
}
