// Why a message a bot's wait or run could not reach its chat, in plain words (never the raw error), and the mark a wait carries once its tries are used: it is shown under Needs you with that cause and Try again, and is never just canceled. No Electron imports.

const { failureReason } = require('../../shared/failureReason.mjs');

/** After this many failed sends a due wait stops trying and waits for the owner. */
const SEND_TRIES = 3;

const WORDS = {
  'usage-limit': "The bot's agent is out of usage.",
  'signed-out': "The bot's agent is signed out.",
  overload: "The bot's agent is busy.",
  'will-not-start': "The bot's agent would not start.",
  'model-gone': "The bot's model is no longer available.",
};

/** One plain sentence for why a send, a start or a turn failed; `unknown`: said when the cause is none of the known ones. @param {any} error */
function plainCause(error, unknown = 'The message could not be sent.') {
  if (error?.code === 'chat_gone') return 'Its chat is gone.';
  const reason = failureReason({ message: error?.message, signal: error?.code, phase: 'start' });
  return WORDS[reason] ?? unknown;
}

const PROBLEM = { 'signed-out': 'signed-out', 'usage-limit': 'usage-limit' };
const problemKey = (botId) => `agent:problem:${botId}`;

/** Remembers that a bot's agent is signed out or out of usage when that is why a send or a start failed; any other failure leaves it. */
function noteAgentProblem(s, botId, error) {
  const reason = failureReason({ message: error?.message, signal: error?.code, phase: 'start' });
  if (PROBLEM[reason]) s.setting.set(problemKey(botId), PROBLEM[reason]);
}

/** The agent took a message or finished a turn: it is fine. True when that was news. */
function clearAgentProblem(s, botId) {
  if (!s.setting.get(problemKey(botId))) return false;
  s.setting.set(problemKey(botId), '');
  return true;
}

/** 'signed-out', 'usage-limit' or null: what the page says about the bot's agent for every agent, not only Claude Code and Codex. */
const agentProblemOf = (s, botId) => PROBLEM[s.setting.get(problemKey(botId)) ?? ''] ?? null;

/** What a wait that could not be delivered carries in its spec, or null. */
const undeliveredOf = (wait) => {
  const u = wait?.spec?.undelivered;
  return u && typeof u.cause === 'string' ? u : null;
};

/** Marks an open wait as waiting for the owner, with the cause. */
const markUndelivered = (s, wait, error, at) => s.waits.saveSpec(wait.id, { ...wait.spec, undelivered: { cause: plainCause(error), at } });

/** Clears the mark and the tries of a wait the owner said Try again on; returns the wait as it is now. */
function retryUndelivered(s, wait) {
  if (!undeliveredOf(wait)) return wait;
  const { undelivered: _undelivered, ...spec } = wait.spec;
  s.waits.saveSpec(wait.id, spec);
  s.waits.resetAttempts(wait.id);
  return s.waits.get(wait.id);
}

module.exports = {
  noteAgentProblem,
  clearAgentProblem,
  agentProblemOf,
  plainCause,
  undeliveredOf,
  markUndelivered,
  retryUndelivered,
  SEND_TRIES,
};
