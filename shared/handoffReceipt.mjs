// What a switch's handoff carried, as the switch divider says it (design §05): the receipt main stores with the segment, checked
// where it is read (a Host's journal, a stored chat), and the few short lines a person reads from it. Pure.
import { idRange } from './handoffFit.mjs';

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const MODES = new Set(['auto', 'summary', 'workspace', 'delta']);

/** A receipt as read from a store or a journal: its numbers checked, anything else dropped; null when it is none. */
export function cleanReceipt(raw) {
  if (!raw || typeof raw !== 'object' || !MODES.has(raw.mode)) return null;
  const images = raw.images && typeof raw.images === 'object' ? { sent: count(raw.images.sent), total: count(raw.images.total) } : null;
  return {
    mode: raw.mode,
    turns: count(raw.turns),
    first: Math.max(1, count(raw.first)),
    full: count(raw.full),
    shortened: count(raw.shortened),
    omitted: count(raw.omitted),
    clipped: raw.clipped === true,
    window: count(raw.window),
    tokens: count(raw.tokens),
    readBack: raw.readBack === 'tool' || raw.readBack === 'file' ? raw.readBack : null,
    ...(images?.total ? { images } : {}),
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The receipt's lines: what was `sent` and what was `left` out (null: nothing worth saying), and how the new agent can `read`
 * the rest back (null when there is nothing to read).
 * @returns {{ sent: string, left: string | null, read: string | null }}
 */
export function receiptLines(r) {
  const pictures = r.images?.sent ? [`${plural(r.images.sent, 'earlier picture')} sent again`] : [];
  if (r.mode === 'summary') return { sent: "Sent: the first agent's summary", left: 'the conversation itself', read: null };
  if (r.mode === 'workspace') return { sent: 'Sent: the folder and its git changes', left: 'the conversation', read: null };
  const cut = r.shortened + r.omitted > 0 || r.clipped;
  const sent = r.turns - r.omitted;
  const detail = [r.shortened ? `${r.shortened} shortened` : '', r.clipped ? 'the newest cut short' : '', ...pictures].filter(Boolean);
  const head = cut
    ? `Sent: ${plural(sent, 'turn')}`
    : r.turns
      ? r.turns === 1
        ? 'Sent: 1 turn'
        : `Sent: all ${plural(r.turns, 'turn')}`
      : 'Sent: the folder and its git changes';
  const left = [
    r.turns ? 'tool results' : '',
    r.omitted ? plural(r.omitted, 'older turn') + ` (${idRange(r.first, r.first + r.omitted - 1)})` : '',
    r.images && r.images.total > r.images.sent ? plural(r.images.total - r.images.sent, 'picture') : '',
  ].filter(Boolean);
  return {
    sent: detail.length ? `${head} (${detail.join(', ')})` : head,
    left: left.length ? left.join(', ') : null,
    read:
      cut && r.readBack
        ? r.readBack === 'tool'
          ? 'It can read the rest with a MoPilot tool.'
          : 'It can read the rest from a file.'
        : null,
  };
}
