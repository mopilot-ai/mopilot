// Finds and removes invisible characters that can smuggle instructions into a prompt (tags, zero-width, bidi, stray selectors, controls).

/** @typedef {'tag' | 'zero-width' | 'direction' | 'variation-selector' | 'control' | 'other'} HiddenKind */

// The only tag sequences emoji fonts draw: the England, Scotland and Wales flags. Any other tag run spells hidden text.
const FLAG_NAMES = new Set(['gbeng', 'gbsct', 'gbwls']);
const FLAG_SCAN = /\u{1F3F4}([\u{E0061}-\u{E007A}]+)\u{E007F}/gu;

const CONTROL = /^[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]$/u;
const TAG = /^[\u{E0000}-\u{E007F}]$/u;
const OVERRIDE = /^[\u202A-\u202E\u2066-\u2069]$/u;
const MARK = /^[\u061C\u200E\u200F]$/u;
const ZERO_WIDTH = /^[\u00AD\u034F\u180E\u200B\u2060-\u2064\uFEFF]$/u;
const OTHER =
  /^[\u115F\u1160\u17B4\u17B5\u2065\u206A-\u206F\u3164\uFFA0\uFFF9-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0080}-\u{E0FFF}]$/u;
const SELECTOR = /^[\u180B-\u180D\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]$/u;
const ZWJ = '\u200D';
const ZWNJ = '\u200C';
const EMOJI_SIDE = /^[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F]$/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
// Scripts whose words need joiners: Arabic-script ZWNJ, Indic conjuncts and their kin.
const JOINING =
  /^[\p{sc=Arabic}\p{sc=Syriac}\p{sc=Nko}\p{sc=Devanagari}\p{sc=Bengali}\p{sc=Gurmukhi}\p{sc=Gujarati}\p{sc=Oriya}\p{sc=Tamil}\p{sc=Telugu}\p{sc=Kannada}\p{sc=Malayalam}\p{sc=Sinhala}\p{sc=Myanmar}\p{sc=Khmer}\p{sc=Tibetan}\p{sc=Mongolian}]$/u;
const RTL = /[\p{sc=Hebrew}\p{sc=Arabic}\p{sc=Syriac}\p{sc=Thaana}\p{sc=Nko}\p{sc=Adlam}]/u;

/** @param {string} c */
const isInvisible = (c) =>
  CONTROL.test(c) ||
  TAG.test(c) ||
  OVERRIDE.test(c) ||
  MARK.test(c) ||
  ZERO_WIDTH.test(c) ||
  OTHER.test(c) ||
  SELECTOR.test(c) ||
  c === ZWJ ||
  c === ZWNJ ||
  isSurrogate(c);
/** A lone surrogate (a well-formed pair is one code point here). @param {string} c */
const isSurrogate = (c) => /^[\uD800-\uDFFF]$/.test(c);
/** @param {string | undefined} c */
const visible = (c) => c !== undefined && !isInvisible(c) && !/\s/u.test(c);

/** Whether a joiner sits between two characters it really joins. @param {string | undefined} prev @param {string} c @param {string | undefined} next */
function joins(prev, c, next) {
  if (prev === undefined) return false;
  if (c === ZWJ && EMOJI_SIDE.test(prev) && next !== undefined && PICTOGRAPH.test(next)) return true;
  return JOINING.test(prev) && next !== undefined && visible(next);
}

/** Whether a selector picks a form its base character really has, so one per letter cannot carry a byte each. @param {string | undefined} prev @param {string} sel */
function selects(prev, sel) {
  if (!visible(prev)) return false;
  const base = /** @type {string} */ (prev);
  if (sel === '\uFE0E' || sel === '\uFE0F') return /^\p{Emoji}$/u.test(base);
  if (sel.codePointAt(0) >= 0xe0100) return /^\p{Ideographic}$/u.test(base);
  if (sel < '\uFE00') return /^\p{sc=Mongolian}$/u.test(base);
  // CJK compatibility forms register only the first three selectors
  return sel <= '\uFE02' && /^\p{Ideographic}$/u.test(base);
}

/** @param {string} c @param {string | undefined} prev the character just before, when it was kept @param {string | undefined} next @param {boolean} rtl @param {boolean} afterRemoved @returns {HiddenKind | null} */
function hiddenKind(c, prev, next, rtl, afterRemoved) {
  // a mark belongs to the visible character before it; after a removed or other invisible one it is part of a run
  if (MARK.test(c)) return rtl && !afterRemoved && !(prev !== undefined && isInvisible(prev) && !SELECTOR.test(prev)) ? null : 'direction';
  if (c === ZWJ || c === ZWNJ) return joins(prev, c, next) ? null : 'zero-width';
  if (SELECTOR.test(c)) return selects(prev, c) ? null : 'variation-selector';
  if (CONTROL.test(c)) return 'control';
  if (TAG.test(c)) return 'tag';
  if (OVERRIDE.test(c)) return 'direction';
  if (ZERO_WIDTH.test(c)) return 'zero-width';
  // callers pass only invisible characters, and every other class was handled above
  return 'other';
}

/** The BMP code units that can be part of a hidden character; a surrogate is looked at in full (see `hiddenAt`). */
const CANDIDATE_RANGES = [
  [0x0, 0x8],
  [0xb, 0xc],
  [0xe, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0xd800, 0xdfff],
];
const CANDIDATE = new Uint8Array(0x10000);
for (const [lo, hi] of CANDIDATE_RANGES) CANDIDATE.fill(1, lo, hi + 1);
/** The astral hidden characters, as the one code point that starts them: 1BCA0-3, 1D173-A, E0000-E0FFF. @param {number} cp */
const hiddenAstral = (cp) => (cp >= 0x1bca0 && cp <= 0x1bca3) || (cp >= 0x1d173 && cp <= 0x1d17a) || (cp >= 0xe0000 && cp <= 0xe0fff);

/** The code point that ends the clean text before `end` (a pair's two units when it ends with a low surrogate: a lone one is a hit, never clean). @param {string} text @param {number} end */
function before(text, end) {
  const unit = text.charCodeAt(end - 1);
  return unit >= 0xdc00 && unit <= 0xdfff ? text.slice(end - 2, end) : text[end - 1];
}

/**
 * Remove the characters a person reading the text cannot see. Tabs, line breaks, emoji sequences, the three
 * subdivision flags and the joiners Arabic and Indic words need stay. One linear pass: a table look finds the few
 * characters that could be hidden, only those are examined, and the clean text between them is copied through whole.
 * @param {string} raw
 * @returns {{ text: string; removed: { count: number; kinds: HiddenKind[] } | null }}
 */
export function stripHiddenCharacters(raw) {
  const text = String(raw ?? '');
  /** the ranges (start of the tags, end) of the flags emoji fonts draw, which stay whole */
  /** @type {Array<[number, number]>} */
  const flags = [];
  for (const m of text.matchAll(FLAG_SCAN)) {
    const tags = [...m[1]].map((ch) => String.fromCharCode(/** @type {number} */ (ch.codePointAt(0)) - 0xe0000)).join('');
    if (FLAG_NAMES.has(tags)) flags.push([m.index + 2, m.index + m[0].length]);
  }
  /** @type {boolean | undefined} */
  let rtl;
  /** @type {Set<HiddenKind>} */
  const kinds = new Set();
  let count = 0;
  /** @type {string[]} */
  const parts = [];
  let last = 0;
  /** where the last hit ended: text between it and the next hit is clean */
  let hitEnd = 0;
  /** the character just before, when it was kept: a removed one leaves nothing for the next to join @type {string | undefined} */
  let prev;
  let afterRemoved = false;
  let flag = 0;
  for (let i = 0; i < text.length; i++) {
    // a plain table look per code unit: a regex over a long text with so many ranges costs tens of ns a character
    if (!CANDIDATE[text.charCodeAt(i)]) continue;
    const cp = /** @type {number} */ (text.codePointAt(i));
    // a surrogate pair that is no hidden character is an ordinary one (an emoji): both halves are passed
    if (cp > 0xffff && !hiddenAstral(cp)) {
      i++;
      continue;
    }
    const at = i;
    const c = String.fromCodePoint(cp);
    if (cp > 0xffff) i++;
    while (flag < flags.length && flags[flag][1] <= at) flag++;
    const inFlag = flag < flags.length && at >= flags[flag][0];
    const nextAt = at + c.length;
    if (at > hitEnd) {
      prev = before(text, at);
      afterRemoved = false;
    }
    hitEnd = nextAt;
    if (inFlag) {
      prev = '\u{E007F}';
      afterRemoved = false;
      continue;
    }
    const nextCode = text.codePointAt(nextAt);
    const next = nextCode === undefined ? undefined : String.fromCodePoint(nextCode);
    rtl ??= MARK.test(c) ? RTL.test(text) : undefined;
    const kind = hiddenKind(c, prev, next, rtl ?? false, afterRemoved);
    if (kind === null) {
      prev = c;
      afterRemoved = false;
      continue;
    }
    parts.push(text.slice(last, at));
    last = nextAt;
    prev = undefined;
    afterRemoved = true;
    count++;
    kinds.add(kind);
  }
  if (count === 0) return { text, removed: null };
  parts.push(text.slice(last));
  return { text: parts.join(''), removed: { count, kinds: [...kinds] } };
}

const KIND_WORDS = {
  tag: 'Unicode tags',
  'zero-width': 'zero-width',
  direction: 'text direction',
  'variation-selector': 'selectors',
  control: 'control codes',
  other: 'invisible',
};

/** One short line for the notice after a removal. @param {{ count: number; kinds: HiddenKind[] }} removed */
export function hiddenCharactersNotice(removed) {
  const words = removed.kinds.map((k) => KIND_WORDS[k]).join(', ');
  return `Removed ${removed.count} hidden ${removed.count === 1 ? 'character' : 'characters'} (${words}).`;
}

/** Add two removals so one notice covers several insertions. @param {{ count: number; kinds: HiddenKind[] } | null} a @param {{ count: number; kinds: HiddenKind[] } | null} b */
export function mergeRemovals(a, b) {
  if (!a || !b) return a ?? b;
  return {
    count: a.count + b.count,
    kinds: [...new Set([...a.kinds, ...b.kinds])],
  };
}
