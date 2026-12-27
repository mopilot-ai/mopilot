// The agent a bot runs on when nobody named one: where start_session's harness "auto" would put a session, else where a new chat would start now, so someone whose only agent is one MoPilot can't see the billing of gets a bot that can answer.
const { chooseHarness } = require('../session/orchestration/autoHarness.cjs');
const { savedHarnessKind } = require('../../shared/defaultHarness.mjs');
const { resolveStart } = require('../../shared/harnessStart.mjs');
const { noteIgnored } = require('../ignored.cjs');

/** Whether an agent can run here now: installed, signed in and not switched off; true before the orchestrator is up. */
const canRun = async (/** @type {any} */ live, /** @type {string} */ kind) =>
  live.orchestrator?.o?.usable ? !!(await live.orchestrator.o.usable(kind)) : true;

/**
 * "auto" goes first: a subscription with usage left before pay per use, the default for new chats first among equals. When it
 * finds none it may spend on, the bot is still its owner's own start, as a new chat is, so the rule of new chats decides.
 * @param {any} live main's late-bound services: orchestrator, acpAdmission
 * @param {() => any} prefs
 * @returns {Promise<string>} the saved default when nothing can run, or before the orchestrator is up
 */
async function newBotHarness(live, prefs) {
  const saved = savedHarnessKind(prefs());
  if (!live.orchestrator) return saved;
  try {
    return (await chooseHarness(live.orchestrator, null, { own: saved })).harness;
  } catch (e) {
    if (/** @type {any} */ (e)?.code !== 'no_harness') {
      noteIgnored('pick the harness for a new bot', e);
      return saved;
    }
  }
  const [codex, claude] = await Promise.all([canRun(live, 'codex'), canRun(live, 'claude')]);
  const basics = live.acpAdmission?.list?.() ?? [];
  return resolveStart({ saved, usable: { codex, claude }, pending: { codex: false, claude: false }, basics }).kind;
}

module.exports = { newBotHarness, canRun };
