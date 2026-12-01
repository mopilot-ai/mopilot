// What an agent is told on the first prompt after its chat leaves plan mode, for a harness whose own switch reminder
// only covers its own build agent (opencode, #5937): the plan reminder stays in its history and keeps winning over a
// MoPilot agent that is not build, so its quirks' afterPlan text goes to the model once, ahead of the message.
const { acpCurrentMode } = require('../../../shared/acpMode.mjs');

/** The mode id that is plan under the quirks, or null. */
const planOf = (q) => (q?.plan ? (q.plan.mode ?? q.plan.value ?? null) : null);

/**
 * The note block for a prompt sent in `now` after one sent in `before`, or null.
 * @param {any} q the harness's quirks
 * @param {string | null | undefined} before the mode the chat's last prompt went out in
 * @param {string | null} now the mode this prompt goes out in
 */
function afterPlanBlock(q, before, now) {
  const plan = planOf(q);
  if (typeof q?.afterPlan !== 'string' || !plan || before !== plan || !now || now === plan) return null;
  return { type: 'text', text: q.afterPlan, annotations: { audience: ['assistant'] } };
}

/** The chat's mode as its next prompt will run in, and the note that mode change calls for. */
function takeAfterPlan(host, chat) {
  const now = acpCurrentMode(chat.state);
  const block = afterPlanBlock(host.quirksOf?.(chat.harness), chat.promptMode, now);
  chat.promptMode = now;
  return block;
}

module.exports = { afterPlanBlock, takeAfterPlan };
