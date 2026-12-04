// IPC for adding a machine, registered by ipc/host.cjs (`registeredBy`): the add itself (ssh may ask the windows while it runs) and its cancel, which stops the add under way and undoes what it made.

const { chosenIdentity } = require('../../host/chosenIdentity.cjs');

/**
 * @param {object} o
 * @param {(channel: string, fn: (...args: any[]) => unknown) => void} o.handle
 * @param {() => { add: (destination: string, opts: { daemonPassword?: string, identity?: string }) => Promise<unknown>, cancelAdd: (destination: string) => boolean, addByCode: (code: string, onProgress?: (e: { state: string, safety?: string }) => void) => Promise<unknown>, cancelAddByCode: () => void }} o.service
 * @param {{ during: <T>(destination: string, add: () => Promise<T>) => Promise<T> }} o.prompts
 */
/** The id a page names its run by: what it may be, so nothing else crosses into an event. */
const RUN_ID = /^[A-Za-z0-9_-]{8,64}$/;

function registerHostAdd({ handle, service, prompts }) {
  // a Mac nobody is signed in on is added with its administrator password, straight to the machine's sudo and not kept here
  handle('host:add', (destination, opts) => {
    const d = String(destination ?? '');
    const password = opts?.daemonPassword;
    // an identity file the person chose for this machine: it must be a file here before anything runs
    // '' is said on purpose (the field was emptied): a machine added before then keeps no file
    const file = typeof opts?.identity === 'string' ? { identity: chosenIdentity(opts.identity) } : null;
    const asked = { ...(typeof password === 'string' && password && { daemonPassword: password }), ...file };
    return prompts.during(d, () => service().add(d, asked));
  });
  handle('host:cancelAdd', (destination) => service().cancelAdd(String(destination ?? '')));
  // pairing by a code typed here (R2b, #5576; behind `host.codePair`): its steps go to the page that started it, under the run id that page chose, and to no other window (#5762)
  handle('host:addByCode', function (code, runId) {
    const sender = /** @type {{ sender?: { send: (c: string, p: unknown) => void, isDestroyed: () => boolean } }} */ (this).sender;
    const id = typeof runId === 'string' && RUN_ID.test(runId) ? runId : null;
    const onProgress =
      id && sender
        ? (/** @type {{ state: string, safety?: string }} */ e) => {
            if (sender.isDestroyed()) return;
            sender.send('host:addByCodeProgress', { runId: id, state: e.state, ...(typeof e.safety === 'string' && { safety: e.safety }) });
          }
        : undefined;
    return service().addByCode(String(code ?? ''), onProgress);
  });
  handle('host:cancelAddByCode', () => service().cancelAddByCode());
}

module.exports = { registerHostAdd, registeredBy: 'host' };
