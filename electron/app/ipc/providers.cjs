// IPC for a basic harness's providers (Settings → its page): the models its connected providers offer, the providers it can
// connect and the ways to connect one, through the harness's own server (electron/harness/opencode). A key passes through to
// that request only. Every value a window sends is checked here; a harness without the capability has no provider service.
const os = require('node:os');
const { OpencodeService, OpencodeServe } = require('../../harness/opencode/index.cjs');
const { quirks } = require('../../harness/quirks/index.cjs');
const { providerLogos } = require('../../harness/opencode/logos.cjs');
const { openExternal } = require('../../platform/ports/openExternal.cjs');

/** A string a window sent, within its limit; '' for anything else (the service refuses an empty one). */
const text = (v, max = 500) => (typeof v === 'string' && v.length <= max ? v : '');

/** The binary and environment opencode's server starts with: the admitted harness's own binary, null while it has none. */
function resolver(live, harness, shellEnv) {
  return () => {
    const bin = live.acpAdmission?.list().find((h) => h.id === harness)?.bin;
    return bin ? { bin, env: shellEnv.childEnv(), cwd: os.tmpdir() } : null;
  };
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ handle: (channel: string, fn: (...args: any[]) => any) => void, live: any, shellEnv: { childEnv: () => Record<string, string | undefined> }, app?: any }} deps
 * @param {{ service?: (harness: string) => any, fetch?: typeof globalThis.fetch }} [io] tests' own service and network
 */
function register(ipcMain, { handle, live, shellEnv, app }, io = {}) {
  const logos = providerLogos({ fetch: io.fetch });
  /** @type {Map<string, any>} */
  const services = new Map();
  /** The provider service of a harness that has one; it starts its server only when asked. */
  const serviceOf = (/** @type {unknown} */ id) => {
    const harness = text(id, 100);
    if (!harness) throw new Error('Not a harness');
    if (io.service) return io.service(harness);
    if (quirks(harness)?.providerConnect !== true) throw new Error('This harness has no providers to connect');
    let service = services.get(harness);
    if (!service) {
      service = new OpencodeService({
        popular: quirks(harness).popularProviders,
        serve: new OpencodeServe({
          resolve: resolver(live, harness, shellEnv),
        }),
        open: openExternal,
      });
      services.set(harness, service);
    }
    return service;
  };
  handle('providers:catalog', (id) => serviceOf(id).catalog());
  // a harness switch reads the same list for the target model's window (session/targetWindow.cjs); null for a harness with no server
  live.providerCatalog = (/** @type {string} */ id) => (quirks(id)?.providerConnect === true ? serviceOf(id).catalog() : null);
  // a logo is the same for every harness: no service, no server
  handle('providers:logo', (provider) => logos.logo(provider));
  handle('providers:list', (id) => serviceOf(id).providers());
  handle('providers:setKey', (id, provider, key) => serviceOf(id).setKey(text(provider, 100), text(key, 4000)));
  handle('providers:disconnect', (id, provider) => serviceOf(id).disconnect(text(provider, 100)));
  handle('providers:signIn', (id, provider, method) => serviceOf(id).signIn(text(provider, 100), Number(method)));
  handle('providers:finishSignIn', (id, provider, method, code) =>
    serviceOf(id).finishSignIn(text(provider, 100), Number(method), text(code, 4000) || null),
  );
  // the server goes with the app
  app?.on('will-quit', () => {
    for (const s of services.values()) s.stop();
  });
}

module.exports = { register, resolver };
