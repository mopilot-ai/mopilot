// Antigravity (agy) over ACP: the parts of its dialect that are plain functions of what it sends (quota notices and Google API
// errors, a lost session, the slash commands ACP offers, the security warning on a permission option, the plan tier, the
// one system-prompt append). quirks/antigravity.cjs hands them to the generic adapter as hooks.
const { noteIgnored } = require('../../ignored.cjs');
const { limitResetAt } = require('../../../shared/acpStop.mjs');

/** A notice line is far shorter than this; a longer chunk is the model's reply. */
const MAX_NOTICE = 2048;
/** agy's own line naming the account's quota ("Individual quota reached ..."); one model running out leaves its other models, so it is no limit (shared/acpStop.mjs). */
const QUOTA_NOTICE = /^⚠️? ?Individual quota reached\b/;
/** `Cloud Code Assist API error (429): {"error": {...}}`, Google's own error as agy reports it. */
const CLOUD_ERROR = /^(?:⚠️? ?)?Cloud Code Assist API error \((\d{3})\):\s*([\s\S]*)$/;

/** @param {string} text @returns {{ code: number, message: string, status: string } | null} */
function cloudError(text) {
  const m = CLOUD_ERROR.exec(text.trim());
  if (!m) return null;
  let message = m[2].trim();
  let status = '';
  try {
    const body = JSON.parse(m[2])?.error;
    if (typeof body?.message === 'string' && body.message.trim()) message = body.message.trim();
    if (typeof body?.status === 'string') status = body.status;
  } catch (error) {
    // not JSON: the words stay as they are
    noteIgnored('read the body of a Google API error', error);
  }
  return { code: Number(m[1]), message, status };
}

/**
 * Whether `text` is agy running out of quota, from its notice line or Google's error, and when it resets (absolute ms).
 * @param {unknown} text @param {number} at when it was observed
 * @returns {{ resetsAt: number | null } | null}
 */
function quotaOf(text, at) {
  if (typeof text !== 'string' || text.length > 16_384) return null;
  const line = text.trim();
  if (line.length <= MAX_NOTICE && !line.includes('\n') && QUOTA_NOTICE.test(line)) return { resetsAt: limitResetAt(line, at) };
  const google = cloudError(line);
  if (google && (google.code === 429 || google.status === 'RESOURCE_EXHAUSTED')) return { resetsAt: limitResetAt(google.message, at) };
  return null;
}

/** The sentence to show for a failed prompt: Google's own message for its API errors, else the words as they are. */
function failureWords(text) {
  const google = typeof text === 'string' ? cloudError(text) : null;
  return google?.message ? `Google returned an error: ${google.message}` : text;
}

/** agy's words for a session it no longer has: the process restarted, or it could not rebuild the agent. */
const LOST = /\bSession not found\b|Failed to rebuild agent:/i;
const sessionLost = (/** @type {unknown} */ text) => typeof text === 'string' && LOST.test(text);

/** The slash commands agy serves over ACP; its other terminal commands reach the model as plain text there. */
const ACP_COMMANDS = new Set([
  'goal',
  'compact',
  'schedule',
  'browser',
  'plan',
  'grill-me',
  'learn',
  'agy-customizations',
  'antigravity-guide',
  'run-workflow',
  'swarm',
]);
/** The terminal-only commands a person is likely to type, and where the same thing lives in MoPilot. */
const TERMINAL_ONLY = new Map([
  ['context', 'The context ring in the composer shows how full the conversation is.'],
  ['usage', 'Plan usage is in Settings > Harnesses.'],
  ['quota', 'Plan usage is in Settings > Harnesses.'],
  ['rewind', 'Edit an earlier message to go back.'],
  ['undo', 'Edit an earlier message to go back.'],
  ['fork', 'Fork the chat from its menu.'],
  ['branch', 'Fork the chat from its menu.'],
  ['boost', 'Antigravity runs it only in its terminal app.'],
  ['btw', 'Antigravity runs it only in its terminal app.'],
  ['diff', 'The changes of a turn are shown under its reply.'],
]);

/** The spellings agy's command tools give their command line, first found wins; ACP clients read it as `command`. */
const COMMAND_KEYS = ['CommandLine', 'command_line', 'commandLine'];
/** agy's own line when its model's answer was unusable and it asks again: a retry, not a failure or a reply. */
const RETRY_NOTICE = /^⚠️? ?Model produced invalid output\b/;

/** A tool call whose input names its command under one of agy's spellings, with it under `command` too. */
function withCommand(/** @type {any} */ update) {
  const input = update?.rawInput;
  if ((update?.sessionUpdate !== 'tool_call' && update?.sessionUpdate !== 'tool_call_update') || !input || typeof input !== 'object')
    return update;
  if (typeof input.command === 'string' || Array.isArray(input.command)) return update;
  const key = COMMAND_KEYS.find((k) => typeof input[k] === 'string' && input[k].trim());
  return key ? { ...update, rawInput: { ...input, command: input[key] } } : update;
}

/** Whether a message chunk is agy's retry notice (short, alone on its line). */
function isRetryNotice(/** @type {any} */ update) {
  if (update?.sessionUpdate !== 'agent_message_chunk' || update.content?.type !== 'text') return false;
  const text = String(update.content.text ?? '').trim();
  return text.length <= MAX_NOTICE && !text.includes('\n') && RETRY_NOTICE.test(text);
}

/** What a chat shows of agy's updates: only its ACP commands, its command lines under one key, and no retry notice. */
function normalizeUpdate(/** @type {any} */ update) {
  if (isRetryNotice(update)) return null;
  return withCommand(onlyAcpCommands(update));
}

/**
 * Whether a permission request is agy asking the user a question (a formless client gets its choices, and plan approvals,
 * as a tool call named `interaction_*`): the user's answer, never a safety check any mode may answer for them.
 * @param {any} params
 */
const isQuestion = (params) => typeof params?.toolCall?.toolCallId === 'string' && params.toolCall.toolCallId.startsWith('interaction_');

/** The command list a chat offers: only what agy's ACP server handles. */
function onlyAcpCommands(/** @type {any} */ update) {
  if (update?.sessionUpdate !== 'available_commands_update' || !Array.isArray(update.availableCommands)) return update;
  return {
    ...update,
    availableCommands: update.availableCommands.filter((/** @type {any} */ c) =>
      ACP_COMMANDS.has(String(c?.name ?? '').replace(/^\//, '')),
    ),
  };
}

/**
 * Why a message must not be sent: it starts with a terminal-only command, which agy's ACP server would hand to the model as
 * text. Null for anything else (an ACP command, a path like /tmp/x, ordinary text).
 * @param {unknown} text @returns {string | null}
 */
function refusedCommand(text) {
  const m = /^\s*\/([a-z][a-z-]*)(?:\s|$)/i.exec(typeof text === 'string' ? text : '');
  const name = m?.[1].toLowerCase();
  const where = name ? TERMINAL_ONLY.get(name) : undefined;
  return where ? `/${name} is a terminal command and doesn't run here. ${where}` : null;
}

/** The one-line security warning a permission option carries (`_meta["agy.security.warning"]`), or null. */
function securityWarning(/** @type {unknown} */ options) {
  if (!Array.isArray(options)) return null;
  for (const option of options) {
    const w = option?._meta?.['agy.security.warning'];
    const words = [w?.message, w?.title].find((v) => typeof v === 'string' && v.trim());
    if (words) return words.trim().replace(/\s+/g, ' ').slice(0, 200);
  }
  return null;
}

/** The plan agy reports on a session: its name, id and the page to upgrade it. */
function tierOf(/** @type {any} */ result) {
  const t = result?._meta?.antigravity?.tier;
  if (!t || typeof t.name !== 'string') return null;
  return {
    name: t.name,
    ...(typeof t.id === 'string' ? { id: t.id } : {}),
    ...(typeof t.upgradeUri === 'string' && /^https:\/\//.test(t.upgradeUri) ? { upgradeUri: t.upgradeUri } : {}),
  };
}

/**
 * `session/new`'s `_meta` carrying the chat's instructions as the one system-prompt append agy accepts (so its layers are
 * joined), when initialize says it takes one; null otherwise.
 * @param {{ init?: any, layers?: unknown[] }} o
 */
function newSessionMeta({ init, layers }) {
  if (init?.agentCapabilities?._meta?.antigravity?.systemPrompt?.append !== true) return null;
  const append = (layers ?? []).filter((l) => typeof l === 'string' && l.trim()).join('\n\n');
  return append ? { antigravity: { systemPrompt: { append } } } : null;
}

module.exports = {
  quotaOf,
  failureWords,
  sessionLost,
  onlyAcpCommands,
  normalizeUpdate,
  isQuestion,
  withCommand,
  isRetryNotice,
  refusedCommand,
  securityWarning,
  tierOf,
  newSessionMeta,
  ACP_COMMANDS,
};
