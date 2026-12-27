// How much of a conversation a handoff can hold (design §05): the newest turns in full, older ones as one line each, and the
// oldest only named by id, all inside a budget that is a hard cap. Pure; shared/handoffTurns.mjs writes each turn.
import { renderTurn, turnFacts } from './handoffTurns.mjs';
import { weight, prefixLengthWithin } from './tokenEstimate.mjs';

const CONDENSED_HEADING = 'Earlier turns (condensed):';
/** What joining the parts adds to one more part ("\n\n"), in weight: thirds of a token. */
const PART_GAP = 2;
/** Of a hard budget, the share the turns in full may take: the rest is for the one-liners. */
const FULL_SHARE = 0.75;
/** The fewest tokens the newest turn may be cut to; below that the conversation does not fit. */
export const MIN_TURN_TOKENS = 200;

/** A turn's stable id in a handoff: `t12` is "Turn 12", counted over the whole chat. */
export const turnId = (n) => `t${n}`;

/** Turn numbers `from`..`to` as ids, one range: `t1-t4`, or `t7` alone. */
export const idRange = (from, to) => (from === to ? turnId(from) : `${turnId(from)}-${turnId(to)}`);

/**
 * The conversation within a token budget: newest turns verbatim, older ones as one-liners. Sizes are the text's weight in thirds
 * of a token (shared/tokenEstimate.mjs: a Chinese, Japanese, Korean or emoji character is a token, other text a third of one a
 * unit). Main runs this on its own thread when a message goes out, so a chat's length must not hold it: each turn is rendered at
 * most once each way and weighed once, and verbatim only from the newest back until those turns alone are over the budget.
 * With `hard`, the text never passes the budget: the oldest turns are only named (`receipt.omitted`), and the newest is cut
 * to fit when it alone is too long (`tooLarge`: not even a piece of it fits).
 * @returns {{ text: string, condensed: number, receipt: { full: number, shortened: number, omitted: number, firstOmitted: number, clipped: boolean }, tooLarge?: boolean }}
 */
export function renderConversation(turns, budgetTokens, firstNumber = 1, hard = false) {
  const n = turns.length;
  const limit = budgetTokens * 3;
  const facts = new Array(n);
  const factsOf = (i) => (facts[i] ??= turnFacts(turns[i]));
  return hard ? fitHard(turns, limit, firstNumber, factsOf) : fitSoft(turns, limit, firstNumber, factsOf);
}

function fitSoft(turns, limit, firstNumber, factsOf) {
  const n = turns.length;
  const budgetTokens = limit / 3;
  /** verbatim turns, newest first, and `recentLength[k]` the weight of the newest k of them with the gaps between them */
  const recent = [];
  const recentLength = [0];
  /** one-liners, oldest first, and their length with a gap after each */
  const older = [];
  let olderLength = 0;
  /**
   * Renders up to the newest `keep` turns, and says whether all of them are rendered: once those rendered are over the limit,
   * a keep with more of them cannot fit, and nothing older is rendered for it. The last keep is taken whatever its size.
   */
  const renderRecent = (keep, always) => {
    while (recent.length < keep && (always || recentLength[recent.length] <= limit)) {
      const i = n - 1 - recent.length;
      const text = renderTurn(turns[i], firstNumber + i, true, factsOf(i));
      recentLength.push(recentLength[recent.length] + weight(text) + (recent.length ? PART_GAP : 0));
      recent.push(text);
    }
    return recent.length >= keep;
  };
  // the last keep (one turn) is always taken, so the loop ends with a render
  let rendered = null;
  for (let keep = n; !rendered; keep = Math.max(1, Math.floor(keep * 0.7))) {
    const last = keep <= 1;
    if (!renderRecent(keep, last)) continue;
    const count = n - keep;
    while (older.length < count) {
      const i = older.length;
      const text = renderTurn(turns[i], firstNumber + i, false, factsOf(i));
      olderLength += weight(text) + PART_GAP;
      older.push(text);
    }
    const verbatim = recent.slice(0, keep).reverse();
    // the heading and its gap, the one-liners with theirs, and the empty part with its gap before the verbatim turns
    const length = (count ? weight(CONDENSED_HEADING) + PART_GAP + olderLength + PART_GAP : 0) + recentLength[keep];
    if (last || Math.ceil(length / 3) <= budgetTokens) {
      const parts = [...(count ? [CONDENSED_HEADING, ...older, ''] : []), ...verbatim];
      rendered = {
        text: parts.join('\n\n'),
        condensed: count,
        receipt: { full: keep, shortened: count, omitted: 0, firstOmitted: 0, clipped: false },
      };
    }
  }
  return rendered;
}

/** `text` cut to `max` tokens at a line end where it can, with the cut said; never half of a character (shared/tokenEstimate.mjs). */
export function clipTo(text, max, note) {
  const limit = max * 3;
  if (weight(text) <= limit) return text;
  const room = Math.max(0, limit - weight(note) - 1);
  const keep = prefixLengthWithin(text, room);
  const at = text.lastIndexOf('\n', keep);
  return `${text.slice(0, at > keep / 2 ? at : keep)}\n${note}`;
}

function fitHard(turns, limit, firstNumber, factsOf) {
  const n = turns.length;
  const fullCap = Math.floor(limit * FULL_SHARE);
  /** the turns in full, newest first */
  const recent = [];
  let length = 0;
  while (recent.length < n) {
    const i = n - 1 - recent.length;
    const text = renderTurn(turns[i], firstNumber + i, true, factsOf(i));
    const add = weight(text) + (recent.length ? PART_GAP : 0);
    if (recent.length && length + add > fullCap) break;
    length += add;
    recent.push(text);
  }
  const keep = recent.length;
  let clipped = false;
  if (length > limit) {
    // only the newest turn is in, and it alone is over: a piece of it, ending in where to read the rest
    const number = firstNumber + n - 1;
    if (limit < MIN_TURN_TOKENS * 3)
      return {
        text: '',
        condensed: 0,
        tooLarge: true,
        receipt: { full: 0, shortened: 0, omitted: n, firstOmitted: firstNumber, clipped: false },
      };
    recent[0] = clipTo(recent[0], limit / 3, `[... turn ${number} is cut here: it is ${turnId(number)} in the history]`);
    length = weight(recent[0]);
    clipped = true;
  }
  const verbatim = recent.toReversed();
  /** one-liners newest first, within what the turns in full leave */
  const lines = [];
  let space = limit - length - weight(CONDENSED_HEADING) - 2 * PART_GAP;
  for (let i = n - keep - 1; i >= 0; i--) {
    const text = renderTurn(turns[i], firstNumber + i, false, factsOf(i));
    const w = weight(text) + PART_GAP;
    if (w > space) break;
    space -= w;
    lines.push(text);
  }
  const shortened = lines.length;
  const omitted = n - keep - shortened;
  const parts = [...(shortened ? [CONDENSED_HEADING, ...lines.toReversed(), ''] : []), ...verbatim];
  return {
    text: parts.join('\n\n'),
    condensed: shortened,
    receipt: { full: keep, shortened, omitted, firstOmitted: omitted ? firstNumber : 0, clipped },
  };
}

/** The most turns one read-back returns. */
export const READBACK_MAX_TURNS = 20;

/**
 * Turn numbers from ids a handoff named: `t12`, `12`, `t3-t7`, `3-7`. Order kept, repeats dropped; `bad` lists what is no id
 * and `more` how many past the limit were left unread.
 * @param {unknown} list
 */
export function parseTurnIds(list, limit = READBACK_MAX_TURNS) {
  const numbers = [];
  const bad = [];
  for (const raw of Array.isArray(list) ? list : [list]) {
    const m = /^\s*t?(\d{1,7})\s*(?:[-–]\s*t?(\d{1,7}))?\s*$/i.exec(String(raw));
    const from = m ? Number(m[1]) : 0;
    const to = m?.[2] ? Number(m[2]) : from;
    if (!m || from < 1 || to < from) {
      bad.push(String(raw).slice(0, 40));
      continue;
    }
    for (let n = from; n <= to && numbers.length < limit + 1000; n++) if (!numbers.includes(n)) numbers.push(n);
  }
  return { numbers: numbers.slice(0, limit), bad, more: Math.max(0, numbers.length - limit) };
}
