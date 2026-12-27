// What a text costs a model's context, for every language: one token for a Chinese, Japanese, Korean or emoji character and a third
// of one for any other UTF-16 unit. Counted in thirds of a token ("weight") so that a sum of parts is exact; a cut to a weight never
// splits a surrogate pair. Pure and linear: a text is read once.
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u;
const WIDE_ALL = new RegExp(WIDE.source, 'gu');

/** Thirds of a token: a wide character weighs 3, any other UTF-16 unit 1. */
export function weight(text) {
  let wide = 0;
  let wideUnits = 0;
  for (const m of text.matchAll(WIDE_ALL)) {
    wide++;
    wideUnits += m[0].length;
  }
  return wide * 3 + (text.length - wideUnits);
}

/** About how many tokens `text` is, rounded up once for the whole text. */
export const estimateTokens = (text) => Math.ceil(weight(text) / 3);

/** The length (UTF-16 units) of the longest prefix of `text` that weighs at most `max`, ending between characters. */
export function prefixLengthWithin(text, max) {
  let used = 0;
  let at = 0;
  for (const ch of text) {
    used += WIDE.test(ch) ? 3 : ch.length;
    if (used > max) break;
    at += ch.length;
  }
  return at;
}
