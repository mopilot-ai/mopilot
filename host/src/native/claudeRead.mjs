// A page of a Claude Code session started outside MoPilot, read-only (#5576, Phase 4, `host.native.read`): the transcript's lines from a cursor (the adapter's `lines`, electron/harness/claude/nativeLines.cjs), each a turn's prompt or what the CLI wrote of its answer, made into the items a Host chat shows through the same translator a Host Claude chat's stream uses (../claudeAcp.mjs). Paged oldest first by byte place, so a session still being written is read up to its last whole line; malformed and over-long lines are skipped.
import { createRequire } from 'node:module';
import { createClaudeAcp } from '../claudeAcp.mjs';
import { foldSummary } from '../../../shared/host/fold.mjs';
import { NATIVE_READ_BYTES, NATIVE_READ_LIMIT, finishItems, readFailure } from './nativeItems.mjs';

const require = createRequire(import.meta.url);
const { promptOf, NOT_A_PROMPT } = require('../../../electron/harness/claude/nativeTitle.cjs');

/** A place in a transcript: `o<byte>` at a turn's start or before the first, `o<byte>t<turn's byte>` inside a turn, then `i<n>` when the line there was cut after its first n records (a line with more items than a page holds) or `s` when that place is inside a line being skipped. Each number as this reader writes it (no leading zero, no `i0`), so one place has one spelling; an `i` past the line's records reads that line as given whole, and the page goes on past it. */
const CURSOR = /^o(0|[1-9]\d{0,14})(?:t(0|[1-9]\d{0,14}))?(?:i([1-9]\d{0,5})|(s))?$/;
/** What one line may add to a page's bytes at most: its texts are cut to that (./nativeItems.mjs), and a tool line is slimmed. */
const LINE_BYTES = 40 * 1024;

/** @param {string | undefined} cursor @returns {{ from: number, turnAt: number | null, inLine: boolean, given: number }} */
function placeOf(cursor) {
  if (cursor === undefined) return { from: 0, turnAt: null, inLine: false, given: 0 };
  const m = CURSOR.exec(cursor);
  const from = Number(m?.[1]);
  const turnAt = m?.[2] === undefined ? null : Number(m[2]);
  if (!m || !Number.isSafeInteger(from) || (turnAt !== null && turnAt >= from))
    throw readFailure('That is not a place in this transcript.', 'bad_cursor');
  return { from, turnAt, inLine: !!m[4], given: Number(m[3] ?? 0) };
}

/** @param {number} from @param {number | null} turnAt @param {{ inLine?: boolean, given?: number }} [o] */
const cursorOf = (from, turnAt, { inLine = false, given = 0 } = {}) =>
  `o${from}${turnAt === null || turnAt === from ? '' : `t${turnAt}`}${given > 0 ? `i${given}` : inLine ? 's' : ''}`;

/** A turn's id: where its prompt is in the transcript, the same on every page. @param {number} at */
const turnIdOf = (at) => `t${at}`;

/** A prompt line's content as a Host chat's user message: its text (a slash command by its name), and its pictures counted, not carried. @param {any} entry @param {{ text: string }} prompt */
function userOf(entry, prompt) {
  const content = entry.message?.content;
  // a prompt line's content is a string or a list of blocks (promptOf found words in it)
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content) }];
  const texts = blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text);
  const command = texts.some((t) => t.includes('<command-name>'));
  const text = command ? prompt.text : texts.filter((t) => !NOT_A_PROMPT.test(t.trim())).join('\n');
  const images = blocks.filter((b) => b?.type === 'image').map(() => ({ type: 'image' }));
  return { content: [{ type: 'text', text }, ...images] };
}

/** How many items a line may add: its prompt, or the turn's answer and one per block. @param {any} entry */
const itemsAtMost = (entry) => 1 + (Array.isArray(entry.message?.content) ? entry.message.content.length : 0);

/**
 * The read of the Claude adapter's capability.
 * @param {{ lines: (id: string, o: { from: number, inLine: boolean, signal?: AbortSignal }) => AsyncIterable<{ at: number, end: number, text: string | null, cut?: true, more?: true }> }} cap
 */
export const claudeRead =
  (cap) =>
  /** @param {string} id @param {{ cursor?: string, limit?: number, maxBytes?: number, signal?: AbortSignal }} [o] `signal`: once aborted, the transcript is read no further @returns {Promise<{ items: any[], next?: string, end?: string }>} `next` while more is already written (always past the place given), else `end`: the place after the last whole line (or inside a skipped line still being written), to read what is written later from (a live session followed) */
  async (id, { cursor, limit = NATIVE_READ_LIMIT, maxBytes = NATIVE_READ_BYTES, signal } = {}) => {
    const start = placeOf(cursor);
    let turnAt = start.turnAt;
    /** The translator of the turn being read: a tool's result is told only for a call it has seen start. */
    let acp = createClaudeAcp();
    /** The calls started on this page; a result of one from the page before (a turn cut between pages) still closes its card. */
    const started = new Set();
    /** The page's items, each record folded in as it is made. @type {any[]} */
    const items = [];
    /** @param {object} record */
    const add = (record) => foldSummary(items, record);
    let bytes = 0;
    /** @type {string | undefined} */
    let next;
    let place = start.from;
    let inLine = start.inLine;
    /** Whether the lines ended at their byte budget, not at the end of the file. */
    let stopped = false;
    /** A turn the next prompt ends ended: its answer says so (a turn with no answer text has no item to say it, and gets none, so a full page never grows). @param {number} at */
    const endTurn = (at) => {
      const answer = items.findLast((x) => x.t === 'assistant' && x.turnId === turnIdOf(at));
      if (answer) answer.stopReason = 'end_turn';
    };
    let lines;
    try {
      lines = cap.lines(id, { from: start.from, inLine: start.inLine, signal });
    } catch (error) {
      throw gone(error);
    }
    try {
      for await (const line of lines) {
        if (line.text === null) {
          // a line too long to keep: skipped unread, and a read cut inside it goes on skipping it; or the read's byte budget ended before the end of the file
          place = line.end;
          inLine = !!line.cut;
          stopped = !!line.more;
          continue;
        }
        /** @type {any} */
        let entry;
        try {
          entry = JSON.parse(line.text);
        } catch {
          entry = null;
        }
        // a line that is not a record, or a sub-agent's (shown inside its call by the agent's own stream, not here)
        if (!entry || typeof entry !== 'object' || entry.isSidechain === true) {
          place = line.end;
          inLine = false;
          continue;
        }
        const prompt = promptOf(entry);
        if (items.length > 0 && (items.length + itemsAtMost(entry) > limit || bytes >= maxBytes)) {
          // the page is full: a turn the next prompt ends is told ended, and the next page starts at this line
          if (prompt && turnAt !== null) endTurn(turnAt);
          next = cursorOf(line.at, prompt ? line.at : turnAt);
          break;
        }
        if (prompt) {
          if (turnAt !== null) endTurn(turnAt);
          turnAt = line.at;
          acp = createClaudeAcp();
          started.clear();
          add({ t: 'user', turnId: turnIdOf(line.at), user: userOf(entry, prompt) });
        } else if (turnAt !== null) {
          const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
          if (entry.type === 'assistant') for (const b of blocks) if (b?.type === 'tool_use') started.add(b.id);
          // a result whose call started on the page before: the translator is told of the call (its card is that page's), so the result still closes it
          if (entry.type === 'user')
            for (const b of blocks)
              if (b?.type === 'tool_result' && !started.has(b.tool_use_id)) {
                started.add(b.tool_use_id);
                acp.message({ type: 'assistant', message: { content: [{ type: 'tool_use', id: b.tool_use_id, name: '', input: {} }] } });
              }
          // the item limit is a hard cap: a line with more items than fit is cut after the records given, and the next page goes on inside it
          const given = line.at === start.from ? start.given : 0;
          let k = 0;
          for (const update of acp.message(entry)) {
            if (k++ < given) continue;
            const before = items.length;
            add({ t: 'update', turnId: turnIdOf(turnAt), update });
            if (items.length > limit) {
              items.length = before;
              next = cursorOf(line.at, turnAt, { given: k - 1 });
              break;
            }
          }
          if (next !== undefined) break;
        }
        bytes += Math.min(line.end - line.at, LINE_BYTES);
        place = line.end;
        inLine = false;
      }
      // the read stopped before the end (cut inside a skipped line, or at its byte budget) past where it began: the next page goes on from there; one that got nowhere (at the end of the file inside a skipped line still being written) has nothing more written, so `next` never repeats the place it was given
      if (next === undefined && (inLine || stopped) && place > start.from) next = cursorOf(place, turnAt, { inLine });
    } catch (error) {
      throw gone(error);
    }
    // `end` keeps a skip it is inside of, so a read from it once the line is ended skips the rest of it
    return { items: finishItems(items), ...(next ? { next } : { end: cursorOf(place, turnAt, { inLine }) }) };
  };

/** A file that is gone, made a link or is no plain file is the session gone; a cursor this file never gave stays what it is. @param {any} error */
function gone(error) {
  if (error?.code === 'bad_cursor') return error;
  if (['ENOENT', 'ELOOP', 'ENOTFILE', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error?.code))
    return readFailure('That session is no longer on this machine.', 'gone');
  return error;
}
