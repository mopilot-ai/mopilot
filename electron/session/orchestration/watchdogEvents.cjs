// The watchdog's adapter: each harness family's live events (ChatController.onLiveEvent) read as the same few signals (progress, a turn started, a tool call started, one ended with its result), so watchdog.cjs knows no protocol.
const crypto = require('node:crypto');
const { contentBlocks } = require('../../../shared/contentBlocks.mjs');
const { codexProgress, claudeProgress } = require('../turnProgress.cjs');

/** Calls remembered per chat until they end. */
const MAX_PENDING = 200;
/** Codex items that are tool calls. */
const CODEX_TOOLS = new Set([
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'webSearch',
  'collabAgentToolCall',
  'imageGeneration',
  'imageView',
]);
/** What of a Codex tool item is its result; everything else says which call it is, but for what each run names anew. */
const CODEX_RESULT = new Set([
  'status',
  'success',
  'exitCode',
  'aggregatedOutput',
  'result',
  'results',
  'error',
  'failure',
  'contentItems',
  'changes',
  'agentsStates',
]);
const CODEX_PER_RUN = new Set(['id', 'processId', 'durationMs']);
/** ACP session updates that are the turn moving; a catalog, mode or usage change is not. */
const ACP_PROGRESS = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan']);
/** Keys of a result that differ between two identical calls: durations and moments, not a timeout or a runtime. */
const VOLATILE = /duration|elapsed|timestamp|(?:^|_)time(?:_|$)|[a-z]Time(?:Ms)?$/;

/** @typedef {{ type: 'progress' } | { type: 'turn' } | { type: 'start', lane: string, id: string } | { type: 'end', lane: string, id: string, failed: boolean | null, same: string | null }} Signal */

/** A value as stable text: keys in order, those `dropped` names left out. */
function stable(value, dropped) {
  if (Array.isArray(value)) return `[${value.map((v) => stable(v, dropped)).join(',')}]`;
  if (!value || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  const keys = Object.keys(value)
    .filter((k) => !dropped(k))
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(value[k], dropped)}`).join(',')}}`;
}

const whole = () => false;
const isVolatile = (key) => VOLATILE.test(key);

/** What makes two ended calls the same: the call, whole, and its result, without what differs by time. */
const digest = (call, result) =>
  crypto
    .createHash('sha1')
    .update(`${stable(call, whole)}\n${stable(result, isVolatile)}`)
    .digest('base64');

const entries = (item, keep) => Object.fromEntries(Object.entries(item).filter(([k]) => keep(k)));

/** A call's process exit code where an ACP agent gives one (`exitCode`, or opencode's `metadata.exit`). */
const acpExit = (call) => call.rawOutput?.exitCode ?? call.rawOutput?.metadata?.exit ?? 0;

/** What an ACP call returned: its text and diffs (a terminal's id differs each time) and its raw output. */
const acpResult = (call) => [call.status, contentBlocks(call.content).filter((c) => c?.type !== 'terminal'), call.rawOutput ?? null];

class ToolEvents {
  /**
   * @param {object} o
   * @param o.controller the ChatController: chatOf, requestChat, requestThread, isCurrentSource
   * @param o.wanted (chatId) => boolean: the chat is watched
   */
  constructor({ controller, wanted }) {
    this.controller = controller;
    this.wanted = wanted;
    /** @type {Map<string, Map<string, any>>} chat -> call id -> what is known of the call, until it ends */
    this.pending = new Map();
  }

  /**
   * One live event: the watched chat it is about and what it says, or null when it is about none (another chat's, a
   * segment the chat has left, or nothing the watchdog reads).
   * @param {string} family @param {any} e
   * @returns {{ chatId: string, signals: Signal[] } | null}
   */
  read(family, e) {
    const read = { codex: this.codex, claude: this.claude, acp: this.acp }[family];
    return read?.call(this, e) ?? null;
  }

  /** The chat, when it is watched and the event is from the session it is on now. */
  current(chatId, kind, key) {
    return this.wanted(chatId) && this.controller.isCurrentSource(chatId, { kind, key }) ? chatId : null;
  }

  /** A chat's calls still waiting for their end are forgotten (its turn is over). */
  forget(chatId) {
    this.pending.delete(chatId);
  }

  hold(chatId, id, call) {
    let calls = this.pending.get(chatId);
    if (!calls) this.pending.set(chatId, (calls = new Map()));
    calls.set(id, call);
    if (calls.size > MAX_PENDING) calls.delete(calls.keys().next().value);
  }

  taken(chatId, id) {
    const call = this.pending.get(chatId)?.get(id);
    this.pending.get(chatId)?.delete(id);
    return call;
  }

  /** item/ and turn/ notifications; a sub-agent's thread counts for its chat, in a lane of its own. */
  codex(msg) {
    const p = msg?.params;
    if (msg?.id != null || !codexProgress(msg?.method) || !p?.threadId) return null;
    const chatId = this.current(this.controller.requestChat(p.threadId), 'codex', this.controller.requestThread(p.threadId));
    if (!chatId) return null;
    /** @type {Signal[]} */
    const signals = [{ type: 'progress' }];
    // the chat's own turn starting, not a sub-agent's
    if (msg.method === 'turn/started' && this.controller.requestThread(p.threadId) === p.threadId) signals.push({ type: 'turn' });
    const item = p.item;
    if (CODEX_TOOLS.has(item?.type) && typeof item.id === 'string') {
      const at = { lane: p.threadId, id: item.id };
      if (msg.method === 'item/started') signals.push({ type: 'start', ...at });
      else if (msg.method === 'item/completed') {
        // a call the user declined is neither a failure nor a success
        const failed = item.status === 'declined' ? null : item.status === 'failed' || item.success === false;
        // an item that carries no result (a web search without one) can't be told apart from another
        const known = item.type !== 'webSearch' || item.results != null;
        const call = entries(item, (k) => !CODEX_RESULT.has(k) && !CODEX_PER_RUN.has(k));
        const same =
          failed === null || !known
            ? null
            : digest(
                call,
                entries(item, (k) => CODEX_RESULT.has(k)),
              );
        signals.push({ type: 'end', ...at, failed, same });
      }
    }
    return { chatId, signals };
  }

  /** tool_use blocks start calls and their tool_result blocks end them; a sub-agent's are in a lane of its own. */
  claude(e) {
    if (e?.kind !== 'message' || !claudeProgress(e.msg)) return null;
    const chatId = this.current(this.controller.chatOf(e.key), 'claude', e.key);
    if (!chatId) return null;
    const m = e.msg;
    const lane = m.parent_tool_use_id ?? '';
    /** @type {Signal[]} */
    const signals = [{ type: 'progress' }];
    for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
      if (m.type === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string') {
        this.hold(chatId, b.id, [b.name, b.input]);
        signals.push({ type: 'start', lane, id: b.id });
      } else if (m.type === 'user' && b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        const call = this.taken(chatId, b.tool_use_id);
        const failed = b.is_error === true;
        signals.push({ type: 'end', lane, id: b.tool_use_id, failed, same: call ? digest(call, [failed, b.content]) : null });
      }
    }
    return { chatId, signals };
  }

  /** tool_call and its updates, merged until one says completed or failed. A card (permission, question) says nothing else. */
  acp(e) {
    const card = e?.kind === 'permission' || e?.kind === 'question';
    const u = e?.kind === 'update' ? e.update : null;
    if (!card && !ACP_PROGRESS.has(u?.sessionUpdate) && e?.kind !== 'turnStart') return null;
    const chatId = this.current(this.controller.chatOf(e.key), 'acp', e.key);
    if (!chatId) return null;
    if (card) return { chatId, signals: [] };
    /** @type {Signal[]} */
    const signals = [{ type: 'progress' }];
    if (e.kind === 'turnStart') signals.push({ type: 'turn' });
    if ((u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update') && typeof u.toolCallId === 'string') {
      const given = Object.fromEntries(Object.entries(u).filter(([, v]) => v != null));
      const call = { ...this.taken(chatId, u.toolCallId), ...given };
      const at = { lane: '', id: u.toolCallId };
      if (call.status === 'completed' || call.status === 'failed') {
        // a command that exited nonzero failed, though the agent's call itself completed (shared/acpItems/toolItems.mjs)
        const failed = call.status === 'failed' || (call.kind === 'execute' && acpExit(call) !== 0);
        const asked = [call.kind, call.title, call.rawInput, call.locations, call._meta?.toolName ?? call.name];
        signals.push({ type: 'end', ...at, failed, same: digest(asked, acpResult(call)) });
      } else {
        this.hold(chatId, u.toolCallId, call);
        signals.push({ type: 'start', ...at });
      }
    }
    return { chatId, signals };
  }
}

module.exports = { ToolEvents, MAX_PENDING };
