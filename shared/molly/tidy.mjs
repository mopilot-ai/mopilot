// A bot's memory tidy-up, checked in code: MEMORY.md's fact lines numbered L1, L2, ..., and the operations a tidy-up run sends (merge, retire, demote) applied only where they fit: never an undated line or one in the owner's standing words, at most a fifth of the lines leaving by merge or retire, and every line that leaves kept word for word in memory/archive.md or a topic file. Pure; the service reads and writes the files.

import { factOf } from './memory.mjs';

/** The share of fact lines one tidy-up may remove by merge or retire. */
export const TIDY_MAX_LOSS = 0.2;
const STANDING = /\b(always|never|from now on|don't ever|do not ever)\b/i;
const TOPIC = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REASONS = new Set(['stale', 'done', 'wrong', 'not-a-lesson']);

/** The fact lines of MEMORY.md with their refs and whether a tidy-up may touch them. */
export function numberedLines(memory) {
  const lines = String(memory ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const out = [];
  lines.forEach((raw, index) => {
    const fact = factOf(raw);
    if (!fact) return;
    out.push({ ref: `L${out.length + 1}`, index, raw, keep: !fact.date || STANDING.test(fact.text) });
  });
  return out;
}

/** The numbered memory as a tidy-up run reads it; a line it may not touch is marked. */
export function numberedText(memory) {
  return numberedLines(memory)
    .map((l) => `${l.ref} ${l.raw.trim()}${l.keep ? '   [owner or undated: leave alone]' : ''}`)
    .join('\n');
}

/**
 * Applies the operations that fit. Returns the new MEMORY.md, what moves to the archive and to each topic file, and
 * which operations were applied or skipped (with why).
 * @param {string} memory @param {unknown} ops
 */
export function applyTidy(memory, ops, maxLoss = TIDY_MAX_LOSS) {
  const lines = numberedLines(memory);
  const byRef = new Map(lines.map((l) => [l.ref, l]));
  const gone = new Set();
  const archive = [];
  /** @type {Record<string, string[]>} */
  const topics = {};
  const applied = [];
  const skipped = [];
  const budget = Math.floor(lines.length * maxLoss);
  let lost = 0;
  const usable = (ref) => {
    const line = byRef.get(ref);
    if (!line) return 'no such line';
    if (gone.has(ref)) return 'already moved';
    if (line.keep) return "an owner's or undated line";
    return null;
  };
  for (const op of Array.isArray(ops) ? ops : []) {
    const kind = op && typeof op === 'object' ? op.op : null;
    if (kind === 'merge') {
      const refs = Array.isArray(op.lines) ? [...new Set(op.lines.filter((r) => typeof r === 'string'))] : [];
      const leaving = refs.filter((r) => r !== op.keep);
      const why =
        !refs.includes(op.keep) || leaving.length === 0
          ? 'a merge names its lines and the one it keeps'
          : [op.keep, ...leaving].map(usable).find(Boolean);
      if (why) skipped.push({ op, why });
      else if (lost + leaving.length > budget) skipped.push({ op, why: 'more lines than one tidy-up may remove' });
      else {
        for (const r of leaving) {
          gone.add(r);
          archive.push(byRef.get(r).raw.trim());
        }
        lost += leaving.length;
        applied.push(op);
      }
    } else if (kind === 'retire') {
      const why = !REASONS.has(op.reason) ? 'a retire says why: stale, done, wrong or not-a-lesson' : usable(op.line);
      if (why) skipped.push({ op, why });
      else if (lost + 1 > budget) skipped.push({ op, why: 'more lines than one tidy-up may remove' });
      else {
        gone.add(op.line);
        archive.push(`${byRef.get(op.line).raw.trim()} (retired: ${op.reason})`);
        lost += 1;
        applied.push(op);
      }
    } else if (kind === 'demote') {
      const refs = Array.isArray(op.lines) ? [...new Set(op.lines.filter((r) => typeof r === 'string'))] : [];
      const why = !TOPIC.test(String(op.topic ?? ''))
        ? 'a topic is lowercase words joined by "-"'
        : refs.length === 0
          ? 'a demote names its lines'
          : refs.map(usable).find(Boolean);
      if (why) skipped.push({ op, why });
      else {
        for (const r of refs) {
          gone.add(r);
          (topics[op.topic] ??= []).push(byRef.get(r).raw.trim());
        }
        applied.push(op);
      }
    } else skipped.push({ op, why: 'unknown operation' });
  }
  const drop = new Set([...gone].map((r) => byRef.get(r).index));
  const text = String(memory ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((_, i) => !drop.has(i))
    .join('\n');
  return { text, archive, topics, applied, skipped, moved: gone.size };
}
