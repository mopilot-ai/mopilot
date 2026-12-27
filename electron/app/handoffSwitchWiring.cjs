// What a harness switch's handoff reads from main (session/switchHandoff.cjs): the file an agent without MoPilot's tools reads cut
// turns from, and whether the app's tools reach the target, and the target model's context window as the context service measured it.
const path = require('node:path');
const { createHandoffHistory } = require('../session/handoffHistory.cjs');
const { windowFromContext, targetWindowOf } = require('../session/targetWindow.cjs');
const { harnessCaps } = require('../session/harnessCaps.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { appContext } = require('../context/index.cjs');
const { noteIgnored } = require('../ignored.cjs');

/**
 * @param {any} live main's late-bound services: sets `handoffHistory`, which wireHandoffHistory removes with the chat; reads `providerCatalog`
 * @param {{ getPath: (name: 'userData') => string }} app
 */
function handoffSwitchOptions(live, app) {
  live.handoffHistory = createHandoffHistory({ root: () => path.join(app.getPath('userData'), 'handoff-history') });
  // a basic harness whose server lists its models (opencode) names each one's real window
  const catalog = (/** @type {string} */ harness) => {
    const id = parseKind(harness)?.basic;
    return id ? (live.providerCatalog?.(id) ?? null) : null;
  };
  // whether the app's tools reach the target now: what its caps say (a tool bridge that is down or a channel flag that is off means no),
  // never a guess by harness. Unknown is no: the agent is given the file.
  const hasTools = async (/** @type {string} */ harness) =>
    !!(
      await harnessCaps(live.capsService, harness, live.acpAdmission, live.capabilityHealth).catch((error) => {
        noteIgnored('read the target harness caps for a handoff', error);
        return null;
      })
    )?.works.tools;
  return { hasTools, historyFile: live.handoffHistory, windowOf: targetWindowOf({ measured: windowFromContext(appContext), catalog }) };
}

module.exports = { handoffSwitchOptions };
