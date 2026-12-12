// Auto-route replay's dataset: the human turns in local Claude Code and Codex transcripts, with what each ran on and how much work it took.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

/** How much of an answer or an earlier request the router reads (electron/autoRoute/service.cjs KEEP_CHARS). */
export const KEEP_CHARS = 8000;
/** How much of a request a turn keeps: the router reads the whole current request, so only a pasted dump is cut. */
export const REQUEST_CHARS = 100_000;
/** Codex turn triggers that mean a person sent the request: none (older Codex) or the composer. */
const TYPED = new Set([undefined, null, 'composer']);
/** Claude Code's note that the person stopped the turn. */
const INTERRUPTED = /^\[Request interrupted by user/;
/** A user entry that is the harness's own text (a slash command's echo, a reminder, a notification), never a request. */
const HARNESS_TEXT =
  /^<(?:command-name|command-message|command-args|local-command-stdout|local-command-caveat|system-reminder|task-notification|bash-input|bash-stdout|bash-stderr)/;
/** Codex items that are the agent acting (a command, a tool, an edit, a search, a subagent), not thinking or talking. */
const CODEX_ACTIONS = new Set([
  'CommandExecution',
  'McpToolCall',
  'FileChange',
  'Extension',
  'ImageView',
  'CollabAgentToolCall',
  'SubAgentActivity',
]);

const clip = (/** @type {string} */ s) => (s.length > KEEP_CHARS ? s.slice(0, KEEP_CHARS) : s);
const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const time = (/** @type {unknown} */ t) => {
  const v = typeof t === 'string' ? Date.parse(t) : Number.NaN;
  return Number.isFinite(v) ? v : null;
};
/** The text blocks of a message's content (a string is all text). */
const textOf = (/** @type {unknown} */ content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter((b) => (b?.type === 'text' || b?.type === 'Text') && typeof b.text === 'string')
          .map((b) => b.text)
          .join('\n')
      : '';

/**
 * @typedef {{
 *   harness: 'claude' | 'codex', session: string, id: string, at: number | null, text: string,
 *   model: string | null, effort: string | null, toolCalls: number, outputTokens: number,
 *   usage: { inputTokens: number, outputTokens: number, cachedReadTokens: number, cachedWriteTokens: number },
 *   durationMs: number | null, answer: string, interrupted: boolean, error: boolean,
 * }} Turn
 */

const blank = (
  /** @type {'claude' | 'codex'} */ harness,
  /** @type {string} */ session,
  /** @type {string} */ id,
  /** @type {number | null} */ at,
) =>
  /** @type {Turn} */ ({
    harness,
    session,
    id,
    at,
    text: '',
    model: null,
    effort: null,
    toolCalls: 0,
    outputTokens: 0,
    usage: { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0 },
    durationMs: null,
    answer: '',
    interrupted: false,
    error: false,
  });

/**
 * A Claude Code session's turns, one per request a person typed, from its transcript entries in order. Subagent
 * (sidechain) entries, tool results, compaction summaries and the harness's own text are not requests; work after a
 * notification or a slash command belongs to no typed request. One API message spans several lines (one per content
 * block) that repeat its usage, which is counted once. The effort is the one the main loop's API request asked for on
 * the turn's model.
 * @param {Iterable<any>} records
 * @param {{ session?: string }} [o]
 * @returns {Turn[]}
 */
export function claudeTurns(records, { session = '' } = {}) {
  /** @type {Turn[]} */
  const turns = [];
  /** @type {(Turn & { end: number | null, asked: { model: unknown, effort: unknown }[], counted: Set<unknown> }) | null} */
  let turn = null;
  const close = () => {
    if (!turn) return;
    const { end, asked, counted, ...done } = turn;
    const own = asked.find((r) => r.model === done.model);
    done.effort = typeof own?.effort === 'string' ? own.effort : null;
    done.durationMs = end !== null && done.at !== null ? end - done.at : null;
    turns.push(done);
    turn = null;
  };
  for (const o of records) {
    if (!o || typeof o !== 'object' || o.isSidechain) continue;
    const at = time(o.timestamp);
    if (o.type === 'user' && !o.isMeta && !o.isCompactSummary) {
      const content = o.message?.content;
      const result = Array.isArray(content) && content.some((b) => b?.type === 'tool_result');
      const text = result ? '' : textOf(content).trim();
      if (INTERRUPTED.test(text)) {
        if (turn) turn.interrupted = true;
      } else if (text && !HARNESS_TEXT.test(text) && (!o.origin || o.origin.kind === 'human')) {
        close();
        turn = {
          ...blank('claude', session, String(o.uuid ?? `${session}#${turns.length}`), at),
          text: text.slice(0, REQUEST_CHARS),
          end: at,
          asked: [],
          counted: new Set(),
        };
        continue;
      } else if (text) {
        // a notification or the harness's own command: what runs next is no typed request's work
        close();
        continue;
      }
    }
    if (!turn) continue;
    if (at !== null) turn.end = turn.end === null ? at : Math.max(turn.end, at);
    if (o.type === 'api-request') turn.asked.push({ model: o.params?.model, effort: o.params?.output_config?.effort });
    if (o.type !== 'assistant') continue;
    const m = o.message ?? {};
    if (o.isApiErrorMessage) turn.error = true;
    if (typeof m.model !== 'string' || m.model === '<synthetic>') continue;
    turn.model ??= m.model;
    if (m.id === undefined || !turn.counted.has(m.id)) {
      turn.counted.add(m.id);
      const u = m.usage ?? {};
      turn.usage.inputTokens += num(u.input_tokens);
      turn.usage.outputTokens += num(u.output_tokens);
      turn.usage.cachedReadTokens += num(u.cache_read_input_tokens);
      turn.usage.cachedWriteTokens += num(u.cache_creation_input_tokens);
      turn.outputTokens = turn.usage.outputTokens;
    }
    const blocks = Array.isArray(m.content) ? m.content : [];
    turn.toolCalls += blocks.filter((b) => b?.type === 'tool_use').length;
    const said = textOf(blocks).trim();
    if (said) turn.answer = clip(said);
  }
  close();
  return turns;
}

/**
 * A Codex rollout's turns that a person started, by turn id: the request, the model and effort its turn context set,
 * the actions it took, its tokens and how it ended. A subagent's rollout (its requests come from the parent agent) and
 * turns a goal, an automation or another trigger started are no one's typed requests.
 * @param {Iterable<any>} records
 * @param {{ session?: string }} [o]
 * @returns {Turn[]}
 */
export function codexTurns(records, { session = '' } = {}) {
  /** @type {Map<string, Turn>} */
  const byId = new Map();
  /** @type {Set<Turn>} */
  const triggered = new Set();
  const get = (/** @type {unknown} */ id) => {
    const key = String(id);
    let t = byId.get(key);
    if (!t) byId.set(key, (t = blank('codex', session, key, null)));
    return t;
  };
  for (const o of records) {
    const p = o?.payload;
    if (o?.type === 'session_meta' && p?.source?.subagent) return [];
    if (!p || typeof p !== 'object' || !p.turn_id) continue;
    const t = get(p.turn_id);
    if (o.type === 'turn_context') {
      t.model = typeof p.model === 'string' ? p.model : t.model;
      t.effort = typeof p.effort === 'string' ? p.effort : t.effort;
    } else if (o.type === 'token_usage_record') {
      const u = p.usage ?? {};
      t.usage.inputTokens += Math.max(0, num(u.input_tokens) - num(u.cached_input_tokens));
      t.usage.cachedReadTokens += num(u.cached_input_tokens);
      t.usage.outputTokens += num(u.output_tokens);
      t.outputTokens = t.usage.outputTokens;
    } else if (o.type === 'event_msg') {
      if (p.type === 'task_started') {
        t.at = num(p.started_at) ? p.started_at * 1000 : time(o.timestamp);
        if (!TYPED.has(p.turn_attribution?.turn_trigger)) triggered.add(t);
      } else if (p.type === 'task_complete') {
        t.durationMs = num(p.duration_ms) || t.durationMs;
        t.error = !!p.error;
      } else if (p.type === 'turn_aborted') {
        t.durationMs = num(p.duration_ms) || t.durationMs;
        t.interrupted = p.reason === 'interrupted';
      } else if (p.type === 'item_completed') {
        const item = p.item ?? {};
        if (item.type === 'UserMessage' && !t.text) t.text = textOf(item.content).trim().slice(0, REQUEST_CHARS);
        else if (item.type === 'AgentMessage') t.answer = clip(textOf(item.content).trim()) || t.answer;
        else if (CODEX_ACTIONS.has(item.type)) t.toolCalls += 1;
        if (t.at === null) t.at = time(o.timestamp);
      }
    }
  }
  return [...byId.values()].filter((t) => t.text && !triggered.has(t));
}

/**
 * The JSON lines of a file that `keep` passes, parsed; a line that is not JSON (the partial last line of a transcript
 * still being written) goes to `onBad` instead.
 * @param {string} file
 * @param {(line: string) => boolean} keep
 * @param {(file: string, error: unknown) => void} onBad
 */
export async function* readJsonl(file, keep, onBad) {
  const lines = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line || !keep(line)) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch (error) {
      onBad(file, error);
      continue;
    }
    yield record;
  }
}

/** The .jsonl files under `dir` changed since `since`, newest first; subagent transcripts are left out. */
export function transcriptFiles(/** @type {string} */ dir, /** @type {number} */ since) {
  /** @type {{ file: string, mtime: number }[]} */
  const found = [];
  const walk = (/** @type {string} */ d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch (error) {
      // a harness that was never used has no folder
      if (/** @type {any} */ (error)?.code === 'ENOENT') return;
      throw error;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'subagents') walk(p);
      } else if (e.isFile() && e.name.endsWith('.jsonl')) {
        const mtime = fs.statSync(p).mtimeMs;
        if (mtime >= since) found.push({ file: p, mtime });
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => b.mtime - a.mtime).map((f) => f.file);
}

const CLAUDE_LINE = (/** @type {string} */ l) =>
  l.includes('"type":"user"') || l.includes('"type":"assistant"') || l.startsWith('{"type":"api-request",');
const CODEX_LINE = (/** @type {string} */ l) =>
  l.includes('"type":"session_meta"') ||
  l.includes('"type":"turn_context"') ||
  l.includes('"type":"token_usage_record"') ||
  l.includes('"type":"event_msg"');

/**
 * About the newest `limit` turns of each harness (whole sessions, newest first, until the limit is reached) from its
 * transcript folder (a folder that is missing gives none), oldest first. A line that is not JSON goes to `onBad`.
 * @param {{ claudeDir?: string | null, codexDir?: string | null, since: number, limit: number, onBad: (file: string, error: unknown) => void }} o
 */
export async function collectTurns({ claudeDir, codexDir, since, limit, onBad }) {
  /** @type {Turn[]} */
  const turns = [];
  const sources = [
    { dir: claudeDir, keep: CLAUDE_LINE, parse: claudeTurns },
    { dir: codexDir, keep: CODEX_LINE, parse: codexTurns },
  ];
  for (const { dir, keep, parse } of sources) {
    if (!dir) continue;
    let taken = 0;
    for (const file of transcriptFiles(dir, since)) {
      if (taken >= limit) break;
      const records = [];
      for await (const r of readJsonl(file, keep, onBad)) records.push(r);
      const found = parse(records, { session: path.basename(file, '.jsonl') }).filter((t) => t.at !== null && t.at >= since);
      turns.push(...found);
      taken += found.length;
    }
  }
  return turns.sort((a, b) => /** @type {number} */ (a.at) - /** @type {number} */ (b.at));
}
