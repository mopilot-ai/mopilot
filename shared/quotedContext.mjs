// What a sent message quotes, as a phone shows it above your words: lines of a file, selected text, a comment on a reply or on a diff. Each is cut to what it takes to know it again, the same for a saved message and for one whose turn still runs.
import { quoteLines } from './fileQuotes.mjs';
import { prefixUnits } from './textPrefix.mjs';

const TEXT_MAX = 280;
const NOTE_MAX = 1000;
const MOST = 12;

const cut = (/** @type {string} */ text, /** @type {number} */ max) => (text.length > max ? `${prefixUnits(text, max).trimEnd()}…` : text);
/** The file's own name: a phone's line has no room for its folders. */
const nameOf = (/** @type {string} */ path) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** One quoted part with only the fields that say something; null when none does. */
function partOf(/** @type {any} */ raw) {
  /** @type {import('./quotedContext.d.mts').QuotedPart} */
  const part = {};
  for (const [key, max] of /** @type {['file' | 'lines' | 'text' | 'note', number][]} */ ([
    ['file', TEXT_MAX],
    ['lines', TEXT_MAX],
    ['text', TEXT_MAX],
    ['note', NOTE_MAX],
  ])) {
    const value = raw?.[key];
    if (typeof value === 'string' && value.trim()) part[key] = cut(value, max);
  }
  return part.file || part.text || part.note ? part : null;
}

/** Parts as they came over the wire: what cannot be read is left out, and the same part twice is one. @param {unknown} value */
export function quotedParts(value) {
  const parts = (Array.isArray(value) ? value : []).slice(0, MOST).flatMap((raw) => partOf(raw) ?? []);
  return [...new Map(parts.map((part) => [JSON.stringify(part), part])).values()];
}

/** The parts of a message read by parseUserText (userText.mjs). @param {import('./userText.d.mts').ParsedUserText} parsed */
export const quotedIn = ({ annotations, selections, quotes = [] }) =>
  quotedParts([
    ...quotes.map((q) => ({ file: nameOf(q.path), lines: quoteLines(q), text: q.text })),
    ...selections.map((text) => ({ text })),
    ...annotations.map(({ text, annotation, file }) => ({
      ...(file && { file: nameOf(file.path), lines: file.lines }),
      text,
      note: annotation,
    })),
  ]);
