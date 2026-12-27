// The native sessions a switch starts are held to the machine's permission ceiling, and the ones a switch that does not settle started are let go.
const { parseKind } = require('../../shared/harnessKind.mjs');
const { overCeiling } = require('./switchPermission.cjs');
const { switchAdapter: inPlace } = require('./switchAdapters.cjs');
const { configuredSwitchModel } = require('../../shared/switchModel.mjs');

const NOT_IN_PLACE = 'This harness cannot take over this chat';

/** Let go of a freshly started basic session (never an earlier segment's, which a switch back resumes). */
function release(r, prepared) {
  const key = prepared?.chat?.key;
  if (key) r.acpHost.close(key);
}

/**
 * The session a start made, or a refusal (the session let go) when it cannot stand within the ceiling: a continue or a restart starts on its agent's own mode.
 * @param {any} r the SwitchRunner
 * @param {string} harness
 * @param {any} prepared
 */
function heldToCeiling(r, harness, prepared) {
  const basic = parseKind(harness)?.basic;
  const over = basic ? overCeiling(r, basic, prepared) : null;
  if (!over) return prepared;
  release(r, prepared);
  throw new Error(over);
}

/** Let go of every session in `started` when the switch did not settle (`out` is its answer). */
function releaseUnsettled(r, out, started) {
  if (!out?.ready) for (const prepared of started) release(r, prepared);
}

/**
 * A new native session for the target; the first message starts it. It is claimed for the chat before it
 * can send anything (a Codex thread: as thread/start answers, before its lease and notifications), and
 * `claimed` lists the keys so perform() drops the claims once the segment is committed or the switch fails; `config`: a basic harness's model picked with it.
 * @param {any} r the SwitchRunner
 * @param {boolean} carrying a switch carries the chat's row onto the session and holds it to the ceiling then; a continue or a restart is held at once
 */
async function startNative(r, chatId, harness, cwd, model, claimed, config, carrying) {
  const claim = (/** @type {string} */ key) => (claimed.push(key), r.claim(key, chatId));
  const own = inPlace(harness);
  if (!own) throw new Error(NOT_IN_PLACE);
  const prepared = await own.start(r, cwd, configuredSwitchModel(harness, model), claim, chatId, harness, config);
  return carrying ? prepared : heldToCeiling(r, harness, prepared);
}

/**
 * Settle the chat's pending switch: SwitchRunner.perform. The claims are dropped when the segment is committed or the switch fails, and the sessions it started are let go unless it settled.
 * @param {any} r the SwitchRunner
 */
async function perform(r, chatId, ps, origin, check) {
  /** @type {string[]} native sessions claimed for the chat while it switches */
  const claimed = [];
  /** the sessions this switch started */
  const started = [];
  let out;
  try {
    out = await r.settle(chatId, ps, origin, claimed, check, started);
  } finally {
    for (const key of claimed) r.unclaim(key, chatId);
    releaseUnsettled(r, out, started);
  }
  // a move nobody confirmed that the chat's access stops is never kept waiting: the message goes out on the agent the chat is on, and no retry meets the same refusal
  return out?.held && ps?.auto && ps.auto !== 'step' ? { ready: true, dropped: true } : out;
}

module.exports = { NOT_IN_PLACE, perform, startNative };
