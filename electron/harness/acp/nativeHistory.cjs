// What a chat made in opencode's or Antigravity's own terminal said, read from the files they keep and turned into the
// transcript records a MoPilot chat holds. Read only and schema guarded: a file, row or line in a shape this does not know
// gives no messages instead of an error, and only the message and part tables of opencode's database are ever selected
// (its credentials live in the same file).
const { noteIgnored } = require('../../ignored.cjs');

/** The most messages one adoption reads: a very long chat keeps its newest. */
const MAX_MESSAGES = 400;

/** @typedef {{ role: 'user' | 'assistant', text: string, at: number }} Message */

/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const stamp = (v) => {
  const t = typeof v === 'number' ? (v < 1e11 ? v * 1000 : v) : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) && t > 0 ? Math.round(t) : 0;
};

/**
 * Antigravity's `transcript_full.jsonl`: one JSON object a line (`step_index`, `source`, `type`, `status`, `created_at`,
 * `content`). A person's message is a USER_EXPLICIT USER_INPUT step whose content wraps the words in <USER_REQUEST>; its
 * reply is a MODEL PLANNER_RESPONSE step that has text of its own (the steps that only call tools have none).
 * @param {string} text the file's contents
 * @returns {Message[]}
 */
function agyMessages(text) {
  /** @type {Message[]} */
  const out = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      // a half-written last line
      continue;
    }
    if (!isRecord(r) || r.status === 'ERROR' || typeof r.content !== 'string') continue;
    const at = stamp(r.created_at);
    if (r.source === 'USER_EXPLICIT' && r.type === 'USER_INPUT') {
      const m = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/.exec(r.content);
      const said = (m ? m[1] : r.content).trim();
      if (said) out.push({ role: 'user', text: said, at });
    } else if (r.source === 'MODEL' && r.type === 'PLANNER_RESPONSE' && r.content.trim()) {
      out.push({ role: 'assistant', text: r.content.trim(), at });
    }
  }
  return out.slice(-MAX_MESSAGES);
}

/**
 * opencode's `message` and `part` tables (1.x layout: a message's `data` names its role, a part's `data` is `{ type: 'text', text }`),
 * for one session, oldest first. Anything else gives none.
 * @param {{ prepare(sql: string): { all(...a: unknown[]): unknown[] } }} db
 * @param {string} sessionId
 * @returns {Message[]}
 */
function opencodeMessages(db, sessionId) {
  /** @type {Message[]} */
  const out = [];
  const parts = new Map();
  for (const row of db.prepare('SELECT message_id, data FROM part WHERE session_id = ? ORDER BY time_created, id').all(sessionId)) {
    const r = /** @type {Record<string, unknown>} */ (row);
    let d;
    try {
      d = JSON.parse(String(r.data));
    } catch {
      continue;
    }
    if (!isRecord(d) || d.type !== 'text' || typeof d.text !== 'string' || d.synthetic === true) continue;
    const list = parts.get(r.message_id) ?? [];
    list.push(d.text);
    parts.set(r.message_id, list);
  }
  for (const row of db
    .prepare('SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id')
    .all(sessionId)) {
    const r = /** @type {Record<string, unknown>} */ (row);
    let d;
    try {
      d = JSON.parse(String(r.data));
    } catch {
      continue;
    }
    const role = isRecord(d) ? d.role : null;
    const said = (parts.get(r.id) ?? []).join('\n').trim();
    if ((role === 'user' || role === 'assistant') && said) out.push({ role, text: said, at: stamp(r.time_created) });
  }
  return out.slice(-MAX_MESSAGES);
}

/**
 * The transcript records of a chat that held these messages: each person's message opens a turn, and the replies that
 * follow it are the turn's reply; a reply before any message of a person's has no turn to join and is left out.
 * @param {Message[]} messages @param {() => string} newId
 */
function recordsOf(messages, newId) {
  /** @type {object[]} */
  const out = [];
  /** @type {string | null} */
  let open = null;
  /** @param {number} at */
  const close = (at) => {
    if (open) out.push({ t: 'end', at, turnId: open, stopReason: 'end_turn' });
    open = null;
  };
  let last = 0;
  for (const m of messages) {
    last = m.at || last;
    if (m.role === 'user') {
      close(last);
      open = newId();
      out.push({ t: 'user', at: last, turnId: open, user: { id: newId(), content: [{ type: 'text', text: m.text }] } });
    } else if (open) {
      out.push({
        t: 'update',
        at: last,
        turnId: open,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: m.text } },
      });
    }
  }
  close(last);
  return out;
}

/** Reads and swallows: a reader that throws (a locked or foreign file) says why once and gives no messages. @param {string} what @param {() => Message[]} read */
function guarded(what, read) {
  try {
    return read();
  } catch (error) {
    noteIgnored(`read ${what} for adoption`, error);
    return [];
  }
}

module.exports = { agyMessages, opencodeMessages, recordsOf, guarded, MAX_MESSAGES };
