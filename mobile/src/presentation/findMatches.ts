// Where a term occurs in a phone chat's prompts, replies and plans, oldest first, with the words around each occurrence (the Mac's ⌘F searches the same, never tool steps). Held in memory only.
import { foldTerm, foldText, occurrences, shownText } from '../../../src/lib/textFind';
import { heartbeatMessage } from '../../../shared/heartbeatMessage.mjs';
import { authoredCardOf } from '../components/AuthoredCard';
import type { KeyedRow } from './toolRuns';

/** One occurrence: the row it is in, which of that row's occurrences it is, and the line it is read by. */
export type Found = { key: string; ordinal: number; before: string; found: string; after: string };

const YOURS = new Set(['user', 'liveUser']);
const REPLIES = new Set(['assistant', 'preview', 'plan']);
/** Characters kept on either side of an occurrence. */
const BEFORE = 32;
const AFTER = 64;

/** The text a row draws, '' for a row find does not search (a step, a note MoPilot wrote into the chat, a message still waiting to be sent). */
function drawnText(row: KeyedRow): string {
  if (row.optimistic) return '';
  if (YOURS.has(row.role)) return authoredCardOf(row.text) ? '' : row.text;
  if (!REPLIES.has(row.role)) return '';
  return shownText(heartbeatMessage(row.text, false));
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ');

/** Each row's occurrences of the last term asked, by row object: a streamed delta searches only the row it changed. */
const known = new WeakMap<KeyedRow, { needle: string; found: Found[] }>();

function inRow(row: KeyedRow, needle: string): Found[] {
  const last = known.get(row);
  if (last?.needle === needle) return last.found;
  const text = drawnText(row);
  const folded = foldText(text);
  const found = occurrences(folded.text, needle).map((at, ordinal) => {
    const start = folded.at[at];
    const end = folded.at[at + needle.length] ?? text.length;
    return {
      key: row.key,
      ordinal,
      before: oneLine(`${start > BEFORE ? '…' : ''}${text.slice(Math.max(0, start - BEFORE), start)}`),
      found: oneLine(text.slice(start, end)),
      after: oneLine(`${text.slice(end, end + AFTER)}${end + AFTER < text.length ? '…' : ''}`),
    };
  });
  known.set(row, { needle, found });
  return found;
}

export function findMatches(rows: readonly KeyedRow[], term: string): Found[] {
  const needle = foldTerm(term);
  return needle ? rows.flatMap((row) => inRow(row, needle)) : [];
}

/** Where `at` is among the matches; -1 when it is not (any more). */
export const matchIndex = (matches: readonly Found[], at: { key: string; ordinal: number } | null): number =>
  at ? matches.findIndex((m) => m.key === at.key && m.ordinal === at.ordinal) : -1;
