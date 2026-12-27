// What a bot's agent may be changed to: one that can chat (not a terminal), and a model that belonged to the old agent is cleared.
const { parseKind } = require('../../shared/harnessKind.mjs');

/** The patch with its harness checked and the model cleared when the agent changes; throws `bad_harness` for one that cannot chat. */
function withHarnessChoice(patch, current, failure) {
  if (!('harness' in patch)) return patch;
  const family = parseKind(patch.harness)?.family;
  if (!family || family === 'terminal') throw failure('bad_harness', 'Pick an agent that can chat.');
  return patch.harness !== current.harness && !('model' in patch) ? { ...patch, model: null } : patch;
}

module.exports = { withHarnessChoice };
