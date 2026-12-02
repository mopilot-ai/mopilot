// IPC for the sessions people started outside MoPilot on each machine (#5576, Phase 4; flag `hosts.nativeSessions`, electron/host/nativeSessions.cjs): which machines a window shows (none once it closes, reloads or its page dies), their native rows and each change of them, a Try again, and reading one session. Registered by hostLists.cjs, beside the list of a machine's own chats.
const { isEnabled } = require('../../platform/flags.cjs');
const { createNativeSessions } = require('../../host/nativeSessions.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/**
 * @param {object} o
 * @param {{ handle: (channel: string, fn: (event: any, ...args: any[]) => unknown) => void }} o.ipcMain
 * @param {(channel: string, fn: (this: { sender?: any }, ...args: any[]) => unknown) => void} o.handle the Host IPC's own handler (gate, error shape)
 * @param {() => boolean} o.allowed whether Host access is open
 * @param {Parameters<typeof createNativeSessions>[0]['service']} o.service the machines service
 * @param {{ broadcastAll: (channel: string, payload: unknown) => void, live?: any }} [o.deps]
 * @param {() => boolean} [o.flagOn]
 */
function registerHostNative({ ipcMain, handle, allowed, service, deps, flagOn = () => isEnabled('hosts.nativeSessions') }) {
  const sessions = createNativeSessions({
    service,
    allowed,
    flagOn,
    onChange: () => deps?.broadcastAll('host:nativeIndex', sessions.snapshot()),
    report: (error) => noteIgnored('follow the sessions started outside MoPilot on a machine', error),
  });
  // the machines service tells it of every change of the registry (electron/app/ipc/host.cjs)
  if (deps?.live) deps.live.hostNative = sessions;
  /** windows whose end is already heard: a window that closes, loads its page again or whose page dies shows nothing until its page says again */
  const heard = new WeakSet();
  // through the Host IPC's handler, which gives the window as `this.sender`: refused while Host access is closed
  handle('host:nativeShown', function (/** @type {unknown} */ ids) {
    const sender = /** @type {{ sender?: any }} */ (this)?.sender;
    if (sender && !heard.has(sender) && typeof sender.on === 'function') {
      heard.add(sender);
      const none = () => sessions.show(sender, []);
      sender.on('destroyed', none);
      sender.on('render-process-gone', none);
      sender.on('did-start-navigation', (/** @type {{ isMainFrame?: boolean, isSameDocument?: boolean }} */ event) => {
        if (event?.isMainFrame && !event.isSameDocument) none();
      });
    }
    sessions.show(sender, ids);
  });
  ipcMain.handle('host:nativeIndex', () => sessions.snapshot());
  handle('host:nativeRetry', (machineId) => sessions.again(machineId));
  handle('host:nativeRead', (machineId, chatId) => sessions.read(machineId, chatId));
  return sessions;
}

module.exports = { registerHostNative, registeredBy: 'hostLists' };
