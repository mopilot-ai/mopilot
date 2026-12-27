// What a harness sends, redacted on the way in: every consumer (windows, the stored thread, phone, titles, handoff) then
// sees a saved secret's name and dots. Streamed text holds back a value split across chunks, and gives the rest at its end.
'use strict';
const { redactor: appRedactor } = require('./secretRedact.cjs');
const { contentBlocks } = require('./contentBlocks.mjs');
const { subAgentOf } = require('./acpSpeaker.cjs');

/** Claude Code stream deltas that carry text: the field and the delta type it comes in. */
const CLAUDE_DELTAS = { text: 'text_delta', thinking: 'thinking_delta', partial_json: 'input_json_delta' };

/** Codex requests whose answer holds a chat. Any other answer (a config, MCP servers, accounts) passes as it is: it is settings, which a window writes back. */
const CODEX_READS = /^(?:thread|turn|review)\//;

/** A Codex request MoPilot answers by running a tool: it gets what the agent wrote (app/secretsWiring.cjs redacts per tool). */
const CODEX_RUNS = 'item/tool/call';

/** ACP updates that carry a reply's or the thinking's text. */
const ACP_CHUNKS = new Set(['agent_message_chunk', 'agent_thought_chunk']);

/** ACP updates that come while a text goes on: a call's progress, and the session's settings and figures. */
const ACP_BESIDE = new Set([
  'tool_call_update',
  'usage_update',
  'available_commands_update',
  'current_mode_update',
  'config_option_update',
  'session_info_update',
  'prompt_suggestions_update',
  'turn_diff',
  'turn_input',
]);

function createInbound(redactor = appRedactor) {
  /** @type {Map<unknown, any>} what Codex asked, by the request's id, where the card shows dots for some of it */
  const asked = new Map();
  /** @type {Map<string, (rest: string) => any>} streams holding text back -> the message that hands the rest over */
  const open = new Map();
  /** One chunk of stream `id`; `again` builds a message like this one around other text. */
  const feed = (/** @type {string} */ id, /** @type {string} */ delta, /** @type {(rest: string) => any} */ again) => {
    const chunk = redactor.stream(id, delta);
    if (redactor.holding(id)) open.set(id, again);
    else open.delete(id);
    return chunk;
  };
  /** Ends the streams whose id starts with `prefix`, but `running`: the messages carrying what they held. */
  const end = (/** @type {string} */ prefix, /** @type {string | null} */ running = null) => {
    const out = [];
    for (const [id, again] of open) {
      if (!id.startsWith(prefix) || id === running) continue;
      open.delete(id);
      out.push(again(redactor.flush(id)));
    }
    return out;
  };

  /** The messages an SDK message of session `key` becomes. */
  const claude = (/** @type {string} */ key, /** @type {any} */ msg) => {
    // a sub-agent's blocks count from 0 of their own
    const from = `${key}\n${msg?.parent_tool_use_id ?? ''}\n`;
    const event = msg?.type === 'stream_event' ? msg.event : null;
    const delta = event?.delta;
    const field = delta && Object.keys(CLAUDE_DELTAS).find((f) => typeof delta[f] === 'string');
    if (field) {
      const around = (/** @type {string} */ text) => ({
        ...msg,
        event: { ...event, delta: { ...delta, type: CLAUDE_DELTAS[field], [field]: text } },
      });
      const chunk = feed(`${from}${event.index}\n${field}`, delta[field], around);
      return [chunk === delta[field] ? msg : { ...msg, event: { ...event, delta: { ...delta, [field]: chunk } } }];
    }
    // the whole block, its stop or the turn's end: what is held goes first
    let rest = [];
    if (msg?.type === 'assistant') rest = end(from);
    else if (event?.type === 'content_block_stop') rest = end(`${from}${event.index}\n`);
    else if (event?.type === 'message_stop') rest = end(from);
    else if (msg?.type === 'result') rest = end(`${key}\n`);
    // a new reply never starts with what an earlier one left
    else if (event?.type === 'message_start') end(from);
    return [...rest, redactor.value(msg)];
  };
  /** A session's messages, redacted. */
  async function* claudeStream(/** @type {string} */ key, /** @type {AsyncIterable<any>} */ source) {
    for await (const msg of source) yield* claude(key, msg);
  }
  /**
   * The messages a Codex app-server message (a notification, a request or an answer) becomes.
   * @param {any} msg
   * @param {string} [answers] the method of the request an answer is to
   */
  const codex = (msg, answers) => {
    const p = msg?.params;
    const method = msg?.method ?? '';
    if (method === CODEX_RUNS || (answers && !method && !CODEX_READS.test(answers))) return [msg];
    if (/delta$/i.test(method) && typeof p?.delta === 'string') {
      const around = (/** @type {string} */ text) => ({ ...msg, params: { ...p, delta: text } });
      // each part of a summary or a reasoning is a text of its own, and the one before it has ended
      const text = `${p.threadId}\n${p.itemId}\n${method}\n`;
      const part = `${text}${p.summaryIndex ?? p.contentIndex ?? 0}\n`;
      const before = end(text, part);
      const chunk = feed(part, p.delta, around);
      return [...before, chunk === p.delta ? msg : around(chunk)];
    }
    let rest = [];
    if (method === 'item/completed') rest = end(`${p?.threadId}\n${p?.item?.id}\n`);
    else if (method === 'turn/completed') rest = end(`${p?.threadId}\n`);
    const shown = redactor.value(msg);
    if (method && msg.id != null) {
      // an id comes again after Codex restarts
      if (shown === msg) asked.delete(msg.id);
      else asked.set(msg.id, p);
    }
    return [...rest, shown];
  };
  /** Hands each to `send`; what the message itself got back. */
  const codexInto = (/** @type {any} */ msg, /** @type {(m: any) => any} */ send, /** @type {string | undefined} */ answers) =>
    codex(msg, answers).map(send).at(-1);
  /** The answer to Codex's request `id`, with what its card showed as dots as Codex asked it. */
  const codexReply = (/** @type {unknown} */ id, /** @type {any} */ result) => {
    const was = asked.get(id);
    asked.delete(id);
    return redactor.restore(was, result);
  };
  /**
   * An ACP session update, after what an earlier chunk held back and no longer can become a value. A chat's agent and its
   * sub-agents speak at once in one session: each one's texts are streams of their own, and only its own work ends them.
   * @returns {any[]}
   */
  const acp = (/** @type {string} */ key, /** @type {any} */ update) => {
    const kind = update?.sessionUpdate;
    const text = update?.content?.text;
    const from = `${key}\n${subAgentOf(update)}\n`;
    if (ACP_CHUNKS.has(kind) && typeof text === 'string') {
      const around = (/** @type {string} */ rest) => ({ ...update, content: { ...update.content, text: rest } });
      const stream = `${from}${kind}\n${update.messageId ?? ''}`;
      // the reply begins: the thinking before it has ended, and the other way round
      const before = end(from, stream);
      const chunk = feed(stream, text, around);
      return [...before, chunk === text ? update : around(chunk)];
    }
    const shown = redactor.value(update);
    if (shown !== update) noteEdits(update);
    return [...(ACP_BESIDE.has(kind) ? [] : end(from)), shown];
  };
  /** An ACP edit comes as the old and the new text: their lines as its card's patch has them, which Undo writes back. */
  const noteEdits = (/** @type {any} */ update) => {
    for (const { type, oldText, newText } of contentBlocks(update.content)) {
      if (type !== 'diff') continue;
      redactor.text(String(oldText ?? '').replace(/^/gm, '-'));
      redactor.text(String(newText ?? '').replace(/^/gm, '+'));
    }
  };
  /** The turn ended: what its texts held, each as a chunk of its own. */
  const acpEnd = (/** @type {string} */ key) => end(`${key}\n`);
  /** The end of a running command's output, asked for again and again: a cut one may begin inside a value. */
  const liveOutput = (/** @type {{ output: string, truncated: boolean }} */ msg) =>
    redactor.value(msg.truncated ? { ...msg, output: redactor.tail(msg.output) } : msg);
  return {
    claude,
    claudeStream,
    codex,
    codexInto,
    codexReply,
    acp,
    acpEnd,
    liveOutput,
    value: redactor.value,
    reply: redactor.restore,
  };
}

module.exports = { createInbound, inbound: createInbound() };
