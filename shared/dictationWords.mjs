// The dictation vocabulary: the saved words with their "heard as" forms, how they are applied to a transcript, and the
// hints a speech engine takes. Pure, so the window, main and a phone use the same rules.

export const MAX_ENTRIES = 500;
export const MAX_WORD = 80;
export const MAX_HEARD = 10;
/** How many words go to an engine as hints, and how long they may be joined (Apple suggests at most 100). */
export const MAX_HINTS = 100;
export const MAX_HINT_CHARS = 800;

/** Scripts written without spaces: their words are matched anywhere. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const WORD = '(?![\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}])[\\p{L}\\p{N}\\p{M}_$]';
/** Full-width and typographic punctuation: none of it is part of an address. */
const PUNCT = '\\u2018-\\u201F\\u2026\\u3000-\\u303F\\uFF00-\\uFF65';
/** An address's host: ASCII, so that Chinese words right after it are not taken for it; else a host in another script. */
const HOST = `(?:[\\w.:@%\\[\\]-]+|[^\\s/?#${PUNCT}]+)`;
const TAIL = `(?:[/?#][^\\s${PUNCT}]*)?`;
/**
 * Code fences and spans, markdown links, addresses, mail addresses, bare domains and file names, and paths: left as they
 * were said.
 */
const KEPT = new RegExp(
  `(${[
    '```[\\s\\S]*?(?:```|$)',
    '`[^`\\n]*`',
    '\\[[^\\]\\n]*\\]\\([^)\\n]*\\)',
    `(?:[a-z][a-z0-9+.-]*:\\/\\/|www\\.)${HOST}${TAIL}`,
    '[\\w.+-]+@[\\w-]+\\.[\\w.-]*\\w',
    `(?<![\\w.-])(?:[\\w-]+\\.)+[a-z]{2,}(?![\\w-])${TAIL}`,
    '(?<![\\w.~@+-])(?:[\\w.~@+-]*[\\/\\\\])+[\\w.~@+-]*(?<=[\\w\\/])',
  ].join('|')})`,
  'iu',
);

const clean = (word) => (typeof word === 'string' ? word.replace(/\s+/g, ' ').trim().slice(0, MAX_WORD) : '');
const fold = (word) => word.toLowerCase();
const same = (a, b) => fold(a.term) === fold(b.term) && (a.folder ?? '') === (b.folder ?? '');

/** One entry as it may be saved, or null when it has no word. */
export function cleanEntry(raw) {
  const term = clean(raw?.term);
  if (!term) return null;
  const heard = [];
  for (const h of Array.isArray(raw.heard) ? raw.heard : []) {
    const word = clean(h);
    if (word && !heard.some((x) => fold(x) === fold(word)) && heard.length < MAX_HEARD) heard.push(word);
  }
  return { term, heard, ...(typeof raw.folder === 'string' && raw.folder ? { folder: raw.folder } : {}) };
}

/** The saved list with anything unusable left out. */
export function cleanEntries(raw) {
  return (Array.isArray(raw) ? raw : []).map(cleanEntry).filter(Boolean).slice(0, MAX_ENTRIES);
}

/** "heard, heard" as a list; commas of Chinese and Japanese separate too. */
export const splitHeard = (text) => String(text).split(/[,\uFF0C\u3001]/);

/** A paste of lines, each "Word" or "Word = heard as, heard as". */
export function parseLines(text, folder) {
  return String(text)
    .split('\n')
    .map((line) => {
      const at = line.indexOf('=');
      return cleanEntry({ term: at < 0 ? line : line.slice(0, at), heard: at < 0 ? [] : splitHeard(line.slice(at + 1)), folder });
    })
    .filter(Boolean);
}

/** `added` put into `list`: a word already there for the same scope gains the new forms; past the limit the rest is left out. */
export function addEntries(list, added) {
  const next = cleanEntries(list);
  let left = 0;
  for (const entry of added) {
    const at = next.findIndex((e) => same(e, entry));
    if (at >= 0) next[at] = cleanEntry({ ...entry, heard: [...next[at].heard, ...entry.heard] });
    else if (next.length < MAX_ENTRIES) next.push(entry);
    else left++;
  }
  return { list: next, left };
}

/** The entries that hold in `folder` (a project's), the project's own first. */
export function entriesFor(list, folder) {
  const all = cleanEntries(list);
  return [...all.filter((e) => e.folder && e.folder === folder), ...all.filter((e) => !e.folder)];
}

const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');

function pattern(word) {
  const start = UNSPACED.test(word[0]) ? '' : `(?<!${WORD})`;
  const end = UNSPACED.test(word.at(-1)) ? '' : `(?!${WORD})`;
  return `${start}${escape(word)}${end}`;
}

/** `text` with each word and "heard as" form written as its entry spells it: the longest first, in one pass. */
export function applyVocabulary(text, list, folder) {
  const written = new Map();
  for (const entry of entriesFor(list, folder))
    for (const form of [entry.term, ...entry.heard]) if (!written.has(fold(form))) written.set(fold(form), entry.term);
  if (!written.size) return text;
  const forms = [...written.keys()].sort((a, b) => b.length - a.length);
  const find = new RegExp(forms.map(pattern).join('|'), 'giu');
  return (
    String(text)
      .split(KEPT)
      // a kept piece that is itself a saved form ("node.js", "CI/CD") is that word
      .map((part, i) =>
        i % 2 ? (written.get(fold(part)) ?? part) : part.replace(find, (hit) => written.get(fold(hit.replace(/\s+/g, ' '))) ?? hit),
      )
      .join('')
  );
}

/** `list` with the entry at `at` as edited, in its place; a second one of that word in its scope joins it. */
export function replaceEntry(list, at, entry) {
  const next = cleanEntries(list);
  const twin = next.findIndex((e, i) => i !== at && same(e, entry));
  next[at] = twin < 0 ? entry : cleanEntry({ ...entry, heard: [...next[twin].heard, ...entry.heard] });
  return twin < 0 ? next : next.filter((_, i) => i !== twin);
}

/** The words an engine is told to expect. */
export function hintsFor(list, folder) {
  return cleanHints(entriesFor(list, folder).map((e) => e.term));
}

/** Hints as they may be sent on: words only, once each, within both limits. */
export function cleanHints(raw) {
  const out = [];
  let chars = 0;
  for (const word of new Set((Array.isArray(raw) ? raw : []).map(clean))) {
    if (!word) continue;
    chars += word.length + 2;
    if (out.length >= MAX_HINTS || chars > MAX_HINT_CHARS) break;
    out.push(word);
  }
  return out;
}
