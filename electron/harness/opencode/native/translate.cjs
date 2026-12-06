// `opencode serve`'s events as the session updates the chat reads, following `opencode acp`'s own translation (its
// translate.ts): replies, thinking, tool calls, compactions, and a sub-agent's work under its launch. Native names and ids
// stay on this side: what leaves is the same shape the ACP path sends.
const tools = require('./tools.cjs');
const { errorText } = require('../../../../shared/userError.mjs');

const RETRY_META = 'opencode/retry';
const CHILD_META = 'opencode/child-session';
const CHILD_METHOD = 'opencode/session/child_update';
const CANCELLED_COMPACTION = new Set(['aborted', 'compaction.interrupted']);

/**
 * @typedef {{ id: string, parentID: string, depth: number, title?: string, status: 'running' | 'completed' | 'interrupted' | 'failed' }} Child
 * @typedef {{ sessionID: string, id: string, name: string, input: any, done?: boolean }} Tool
 * @typedef {{ id: string, cwd: string, servers: string[], tools: Map<string, Tool>, children: Map<string, Child>,
 *   compactions: Map<string, string>, said: Map<string, number>, whole: Set<string> | null }} Folded what the translation
 *   remembers of one session; `said`: how much of each reply or thinking part was sent; `whole`: after a gap in the stream,
 *   the parts seen from their start since, whose pieces can still be sent as they come
 * @typedef {{ update: any } | { child: any }} Output a session update, or a sub-agent's (sent beside it, as opencode does)
 */

/** @returns {Folded} */
function folded(/** @type {string} */ id, /** @type {string} */ cwd, /** @type {string[]} */ servers) {
  return { id, cwd, servers, tools: new Map(), children: new Map(), compactions: new Map(), said: new Map(), whole: null };
}

const childMeta = (/** @type {Child} */ c) => ({
  [CHILD_META]: { id: c.id, parentID: c.parentID, depth: c.depth, ...(c.title ? { title: c.title } : {}) },
});

/** A call's id and title as a sub-agent's are told apart from the chat's own. */
function projected(/** @type {any} */ update, /** @type {Child} */ child) {
  const out = { ...update, _meta: { ...update._meta, ...childMeta(child) } };
  if (typeof out.toolCallId === 'string') out.toolCallId = `${child.id}:${out.toolCallId}`;
  if (out.title && child.title) out.title = `${child.title}: ${out.title}`;
  return out;
}

const childNote = (/** @type {Folded} */ s, /** @type {Child} */ c, /** @type {object} */ event) => ({
  child: {
    rootSessionId: s.id,
    childSessionId: c.id,
    parentSessionId: c.parentID,
    depth: c.depth,
    ...(c.title ? { title: c.title } : {}),
    ...event,
  },
});

const route = (/** @type {Folded} */ s, /** @type {Child | undefined} */ child, /** @type {any} */ update) =>
  /** @type {Output} */ (child ? childNote(s, child, { type: 'update', update: projected(update, child) }) : { update });

const toolKey = (/** @type {string} */ session, /** @type {string} */ id) => `${session}:${id}`;

/** The call a key names, or one with only its name unknown (its first sight was missed). */
function toolAt(/** @type {Folded} */ s, /** @type {any} */ data) {
  return s.tools.get(toolKey(data.sessionID, data.id)) ?? { sessionID: data.sessionID, id: data.id, name: 'tool', input: {} };
}

const call = (/** @type {Folded} */ s, /** @type {Tool} */ t) => ({
  id: t.id,
  name: t.name,
  input: t.input,
  cwd: s.cwd,
  servers: s.servers,
});

/** Reply or thinking text, counted by part so what a gap in the stream lost can be sent later. */
function chunk(/** @type {Folded} */ s, /** @type {'text' | 'reasoning'} */ part, /** @type {any} */ data, /** @type {string} */ delta) {
  const key = partKey(part, data.assistantMessageID, data.ordinal);
  s.said.set(key, (s.said.get(key) ?? 0) + delta.length);
  return part === 'text'
    ? { sessionUpdate: 'agent_message_chunk', messageId: data.assistantMessageID, content: { type: 'text', text: delta } }
    : {
        sessionUpdate: 'agent_thought_chunk',
        messageId: `${data.assistantMessageID}:reasoning:${data.ordinal ?? 0}`,
        content: { type: 'text', text: delta },
      };
}

const partKey = (/** @type {string} */ part, /** @type {string} */ message, /** @type {number} */ ordinal = 0) =>
  `${message}:${part}:${ordinal}`;

/** One piece as it streams; of a part whose pieces a gap may have cut, none: its whole text sends the rest when it ends. */
function piece(/** @type {Folded} */ s, /** @type {'text' | 'reasoning'} */ part, /** @type {any} */ data) {
  if (s.whole && !s.whole.has(partKey(part, data.assistantMessageID, data.ordinal))) return [];
  return [chunk(s, part, data, data.delta)];
}

/** What of a part's whole text has not been sent. */
function rest(/** @type {Folded} */ s, /** @type {'text' | 'reasoning'} */ part, /** @type {any} */ data) {
  const left = String(data.text ?? '').slice(s.said.get(partKey(part, data.assistantMessageID, data.ordinal)) ?? 0);
  return left ? [chunk(s, part, data, left)] : [];
}

/** The stream dropped: pieces of a part already begun can no longer be trusted to follow what was sent. */
function gapped(/** @type {Folded} */ s) {
  s.whole = new Set();
}

function compaction(/** @type {Folded} */ s, /** @type {any} */ event) {
  const data = event.data;
  const open = s.compactions.get(data.sessionID);
  const id = open ?? data.inputID ?? String(event.id).replace(/^evt_/, 'msg_');
  const update = (/** @type {object} */ rest) => ({ sessionUpdate: 'compaction_update', compactionId: id, ...rest });
  if (event.type === 'session.compaction.started') {
    s.compactions.set(data.sessionID, id);
    return [update({ status: 'in_progress' })];
  }
  s.compactions.delete(data.sessionID);
  if (event.type === 'session.compaction.ended')
    return open ? [update({ status: 'completed', summary: data.text ? [{ type: 'text', text: data.text }] : null })] : [];
  const said = data.error?.message;
  const ended = CANCELLED_COMPACTION.has(data.error?.type)
    ? update({ status: 'cancelled', summary: null })
    : update({ status: 'failed', summary: null, error: said && !said.includes('\n') ? said : 'Compaction failed' });
  // an automatic one can fail with no start: it is opened first
  return open ? [ended] : [update({ status: 'in_progress' }), ended];
}

/** The updates one session's event is, the chat's own or a sub-agent's. @returns {any[]} */
function updatesOf(/** @type {Folded} */ s, /** @type {any} */ event) {
  const data = event.data;
  switch (event.type) {
    case 'session.text.started':
    case 'session.reasoning.started':
      s.whole?.add(partKey(event.type.split('.')[1], data.assistantMessageID, data.ordinal));
      return [];
    case 'session.text.delta':
      return piece(s, 'text', data);
    case 'session.reasoning.delta':
      return piece(s, 'reasoning', data);
    case 'session.text.ended':
      return rest(s, 'text', data);
    case 'session.reasoning.ended':
      return rest(s, 'reasoning', data);
    case 'session.tool.input.started': {
      const tool = { sessionID: data.sessionID, id: data.id, name: data.name, input: {} };
      s.tools.set(toolKey(data.sessionID, data.id), tool);
      return [{ sessionUpdate: 'tool_call', ...tools.pendingCall(call(s, tool)) }];
    }
    case 'session.tool.called': {
      const tool = { ...toolAt(s, data), input: data.input };
      s.tools.set(toolKey(data.sessionID, data.id), tool);
      return [{ sessionUpdate: 'tool_call_update', ...tools.runningCall(call(s, tool)) }];
    }
    case 'session.tool.progress': {
      const tool = s.tools.get(toolKey(data.sessionID, data.id));
      return tool ? [{ sessionUpdate: 'tool_call_update', ...tools.runningCall(call(s, tool)) }] : [];
    }
    case 'session.tool.success':
    case 'session.tool.failed': {
      const tool = toolAt(s, data);
      s.tools.set(toolKey(data.sessionID, data.id), { ...tool, done: true });
      const result =
        event.type === 'session.tool.success'
          ? tools.completedCall({ ...call(s, tool), content: data.content ?? [], metadata: data.metadata })
          : tools.failedCall({ ...call(s, tool), content: data.content, metadata: data.metadata, error: errorText(data.error) });
      return [{ sessionUpdate: 'tool_call_update', ...result }];
    }
    case 'session.compaction.started':
    case 'session.compaction.ended':
    case 'session.compaction.failed':
      return compaction(s, event);
    case 'session.compaction.delta': {
      const id = s.compactions.get(data.sessionID);
      return id ? [{ sessionUpdate: 'compaction_summary_chunk', compactionId: id, content: { type: 'text', text: data.text } }] : [];
    }
    case 'session.retry.scheduled':
      return [
        {
          sessionUpdate: 'session_info_update',
          _meta: { [RETRY_META]: { attempt: data.attempt, nextRetryAt: new Date(data.at).toISOString(), error: data.error } },
        },
      ];
    case 'session.renamed':
      return [{ sessionUpdate: 'session_info_update', title: data.title }];
    default:
      return [];
  }
}

/** @type {Record<string, NonNullable<Child['status']>>} */
const CHILD_STATUS = {
  'session.execution.started': 'running',
  'session.execution.succeeded': 'completed',
  'session.execution.interrupted': 'interrupted',
  'session.execution.failed': 'failed',
};

/**
 * One event of the server, for the session `s` (the chat's own session, or a sub-agent under it): what the chat is told.
 * @param {Folded} s @param {any} event @returns {Output[]}
 */
function translate(s, event) {
  const data = event.data ?? {};
  if (event.type === 'session.created') {
    const parent = data.parentID === s.id ? null : s.children.get(data.parentID);
    if (data.parentID !== s.id && !parent) return [];
    const child = /** @type {Child} */ ({
      id: data.sessionID,
      parentID: data.parentID,
      depth: parent ? parent.depth + 1 : 1,
      title: data.title,
      status: 'running',
    });
    s.children.set(child.id, child);
    return [childNote(s, child, { type: 'status', status: 'created' })];
  }
  const child = s.children.get(data.sessionID);
  if (!child && data.sessionID !== s.id) return [];
  const status = child ? CHILD_STATUS[/** @type {keyof typeof CHILD_STATUS} */ (event.type)] : undefined;
  if (child && status) {
    child.status = status;
    return [childNote(s, child, { type: 'status', status, ...(data.error ? { error: data.error } : {}) })];
  }
  // a sub-agent's title is its launch's, not the chat's
  if (child && event.type === 'session.renamed') {
    if (typeof data.title === 'string' && data.title) child.title = data.title;
    return [];
  }
  return updatesOf(s, event).map((update) => route(s, child, update));
}

/**
 * What the stream lost while it was down, from the session's own messages: reply text past what was sent, and calls that
 * ended unseen.
 * @param {Folded} s @param {any[]} messages the turn's messages, oldest first @returns {Output[]}
 */
function missed(s, messages) {
  /** @type {Output[]} */
  const out = [];
  for (const message of messages.filter((m) => m?.type === 'assistant')) {
    const ordinals = { text: 0, reasoning: 0 };
    for (const part of message.content ?? []) {
      if (part.type === 'text' || part.type === 'reasoning') {
        const type = /** @type {'text' | 'reasoning'} */ (part.type);
        out.push(
          ...rest(s, type, { assistantMessageID: message.id, ordinal: ordinals[type]++, text: part.text }).map((update) => ({ update })),
        );
      }
      if (part.type !== 'tool') continue;
      const known = s.tools.get(toolKey(s.id, part.id));
      const state = part.state ?? {};
      if (known?.done || (state.status !== 'completed' && state.status !== 'error')) continue;
      const data = { sessionID: s.id, id: part.id, input: state.input ?? {} };
      if (!known) out.push(...translate(s, { type: 'session.tool.input.started', data: { ...data, name: part.name } }));
      out.push(...translate(s, { type: 'session.tool.called', data }));
      out.push(
        ...translate(
          s,
          state.status === 'completed'
            ? { type: 'session.tool.success', data: { ...data, content: state.content, metadata: state.metadata } }
            : { type: 'session.tool.failed', data: { ...data, content: state.content, error: state.error ?? { message: 'Failed' } } },
        ),
      );
    }
  }
  return out;
}

/** The calls still open when a turn is abandoned: each is shown as cancelled. @returns {Output[]} */
function abandoned(/** @type {Folded} */ s) {
  const open = [...s.tools.values()].filter((t) => !t.done);
  const out = open.flatMap((tool) => translate(s, { type: 'session.tool.failed', data: { ...tool, error: { message: 'Cancelled' } } }));
  for (const [session, id] of s.compactions) {
    out.push(
      route(s, s.children.get(session), { sessionUpdate: 'compaction_update', compactionId: id, status: 'cancelled', summary: null }),
    );
    s.compactions.delete(session);
  }
  return out;
}

/** What a step used, all of it (the context it filled). */
const totalOf = (/** @type {any} */ t) => t.input + t.output + t.reasoning + t.cache.read + t.cache.write;

module.exports = { folded, translate, missed, gapped, abandoned, totalOf, CHILD_METHOD, CHILD_META };
