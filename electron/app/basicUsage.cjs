// The basic tier's plan usage composition: main's reader service (electron/harness/planUsage) with the login shell's
// environment, Electron's proxy-aware fetch and quiet CLI runs, its changes sent to every window, and the chat
// controller's turn ends: a turn ran on the harness, or ran into its limit with a reset its notice named.
const os = require('node:os');
const { BasicUsageService } = require('../harness/planUsage/index.cjs');
const { runQuiet } = require('../harness/planUsage/runQuiet.cjs');
const { addHook } = require('../session/hookChain.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { noteIgnored } = require('../ignored.cjs');

/**
 * The service, reading on its schedule, with the chat controller's turn ends attached when the sessions are open.
 * @param {object} o
 * @param {any} o.live main's late-bound services (the admission list, the chat controller)
 * @param {{ childEnv: () => Record<string, string | undefined> }} o.shellEnv
 * @param {(channel: string, payload: unknown) => void} o.broadcastAll
 * @param {import('../harness/planUsage/common.cjs').ReadContext['fetch']} [o.fetch]
 */
function openBasicUsage({ live, shellEnv, broadcastAll, fetch }) {
  const service = new BasicUsageService({
    list: () => live.acpAdmission?.list() ?? [],
    env: () => shellEnv.childEnv(),
    home: os.homedir(),
    // through the app's session, so the system proxy applies
    fetch: fetch ?? ((url, init) => /** @type {any} */ (require('electron').net.fetch(url, init))),
    run: runQuiet,
    onChange: (payload) => {
      broadcastAll('acp:usage', payload);
      live.menuStatus?.usageChanged();
    },
  });
  if (live.controller) attachBasicUsage(live.controller, service);
  service.start();
  return service;
}

/**
 * The controller's turn ends on a basic harness: one that finished counts as use (read soon after), and one that hit
 * its limit holds the harness there until the reset its notice named.
 * @param {any} controller the ChatController
 * @param {InstanceType<typeof BasicUsageService>} service
 */
function attachBasicUsage(controller, service) {
  const basicOf = (/** @type {string} */ chatId) => {
    try {
      return parseKind(controller.ref(chatId).kind)?.basic ?? null;
    } catch (error) {
      noteIgnored('read the harness of a chat whose turn ended', error);
      return null;
    }
  };
  addHook(controller, 'onLimit', (/** @type {string} */ chatId, /** @type {{ resetsAt?: number | null } | undefined} */ info) => {
    const id = basicOf(chatId);
    if (id) service.limited(id, info?.resetsAt);
  });
  addHook(controller, 'onFinished', (/** @type {{ chatId: string }} */ e) => {
    const id = basicOf(e.chatId);
    if (!id) return;
    service.used(id);
    void service.refresh(id, 'background').catch((/** @type {unknown} */ error) => noteIgnored(`read the plan usage of ${id}`, error));
  });
}

module.exports = { openBasicUsage, attachBasicUsage, runQuiet };
