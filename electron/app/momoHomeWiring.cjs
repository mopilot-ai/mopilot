// MoMo's home over the machines (electron/momo/homeService.cjs) with the step that lets it use another of them (electron/host/momoMachineLink.cjs), over the same machines service and the relay paths that service was made with.
const { attachMomoHome } = require('../momo/homeService.cjs');
const { sayHello } = require('../host/helloFirst.cjs');
const { createMomoMachineLink } = require('../host/momoMachineLink.cjs');
const { isEnabled } = require('../platform/flags.cjs');
const { createRelayPaths, relayUrl } = require('../host/relayPaths.cjs');

/** One app's wiring: `relayPaths` makes the machines' relay paths (kept for MoMo), `attach` starts MoMo's home over the machines. */
function momoHomeWiring() {
  /** @type {any} */
  let relay = null;
  return {
    /**
     * The relay path to the machines (#2709): through the relay, on the account's relay token.
     * @param {{ app: { getPath: (name: string) => string }, live?: any }} d @param {any} safeStorage
     */
    relayPaths: (d, safeStorage) =>
      (relay = createRelayPaths({ dir: d.app.getPath('userData'), url: relayUrl, live: d.live, safeStorage })),
    /**
     * @param {Parameters<typeof attachMomoHome>[0]} machines @param {Parameters<typeof attachMomoHome>[1]} d
     * @param {{ wake?: (id: string) => Promise<unknown>, safeStorage?: any }} more
     */
    attach: (machines, d, more) =>
      attachMomoHome(machines, d, {
        ...more,
        hello: sayHello,
        momoLink: createMomoMachineLink({
          machines: /** @type {any} */ (machines),
          relay: () => relay,
          hello: sayHello,
          dir: d.app.getPath('userData'),
          flagOn: () => isEnabled('momo.hostLink'),
        }),
      }),
  };
}

module.exports = { momoHomeWiring };
