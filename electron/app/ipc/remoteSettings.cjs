// Mobile Remote settings are local, flag-gated and bound to the calling preload document.
const { registerRemoteWindows } = require('../../remote/settingsWindows.cjs');
const { createSettingsPairing } = require('../../remote/settingsPairing.cjs');
const { accountScope } = require('../../remote/accountScope.cjs');
const { phoneAccess, FLAG } = require('../../remote/phoneAccess.cjs');
const { isEnabled } = require('../../platform/flags.cjs');
const { phoneDevices } = require('../../remote/phoneDevices.cjs');

/** What the window reads while the gate is closed only because nobody is signed in: the way to sign in stays, and nothing else is told. */
const SIGNED_OUT = Object.freeze({
  visible: true,
  signedIn: false,
  account: null,
  enabled: false,
  consentWarning: false,
  running: false,
  refusal: null,
  locked: false,
  pairing: null,
  devices: [],
  everPaired: false,
});

function register(ipcMain, { live, allowed = phoneAccess, switchedOn = () => isEnabled(FLAG) }) {
  const settings = createSettingsPairing(() => live.remote?.pairing ?? null);
  live.remoteSettings = settings;
  const windows = registerRemoteWindows(ipcMain, (owner) => settings.cancel(owner));
  const owner = (event, token) => windows.owner(event, token);
  // the remote.enabled kill switch and the account's `phone` invite, together
  const visible = () => allowed();
  const scope = () => accountScope(live.mopilot);
  const enabled = () => live.remoteConsent.enabled();
  // switched on, in a build with the MoPilot service, and nobody signed in: told apart from switched off
  const signedOut = () => switchedOn() && !!live.mopilot && !scope() && !live.mopilot.status().unavailable;
  const state = (token) => ({
    visible: visible(),
    signedIn: !!scope(),
    account: live.mopilot?.creds?.user?.email ?? null,
    enabled: enabled(),
    consentWarning: live.remoteConsent.warning,
    running: !!live.remote?.running,
    // why the relay is turning this Mac away, while it is: at capacity, the account's device limit, or switched off for the account
    refusal: live.remote?.refusal ?? null,
    locked: !!live.remote?.devices?.locked,
    pairing: settings.snapshot(token),
    devices: phoneDevices(live.remote),
    // while off the saved phones are not listed: this says whether there ever were any
    everPaired: live.remote?.everPaired === true,
  });
  const handle = (channel, fn) => ipcMain.handle(channel, (event, token, ...args) => fn(owner(event, token), ...args));
  handle('remoteSettings:state', (token) => {
    if (visible()) return state(token);
    return signedOut() ? SIGNED_OUT : { visible: false };
  });
  handle('remoteSettings:setEnabled', async (_token, value) => {
    if (!visible() || typeof value !== 'boolean') throw new Error('Mobile Remote is unavailable');
    const key = scope();
    if (value && !key) throw new Error('Sign in to MoPilot first');
    try {
      live.remoteConsent.set(value);
    } finally {
      await live.remote?.sync();
    }
    return true;
  });
  handle('remoteSettings:begin', (token) => {
    if (!visible() || !enabled() || live.remote?.devices?.locked) throw new Error('Mobile Remote is unavailable');
    return settings.begin(token);
  });
  handle('remoteSettings:cancel', (token, onlyWaiting) => settings.cancel(token, onlyWaiting === true));
  handle(
    'remoteSettings:answer',
    (token, allow) => visible() && enabled() && !live.remote?.devices?.locked && settings.answer(token, allow),
  );
  handle('remoteSettings:revoke', async (_token, id, pairId) => {
    if (!visible() || !enabled() || typeof id !== 'string' || !id || typeof pairId !== 'string' || !pairId) return false;
    return live.remote?.pairing?.unpair(id, pairId) ?? false;
  });
  // the name this Mac shows for a phone: the person's own words, for two phones that read alike
  handle('remoteSettings:rename', async (_token, id, pairId, name) => {
    if (
      !visible() ||
      !enabled() ||
      typeof id !== 'string' ||
      !id ||
      typeof pairId !== 'string' ||
      !pairId ||
      typeof name !== 'string' ||
      !name.trim()
    )
      return false;
    const device = live.remote?.devices?.get(id);
    if (!device || device.pairId !== pairId) return false;
    await live.remote.devices.rename(id, name);
    return true;
  });
  // the Mac's per-device switches for Lock Screen triage (sealed details in this phone's pushes; answering from a notification), read at each push and each answer
  handle('remoteSettings:setLockScreen', async (_token, id, pairId, key, value) => {
    if (!visible() || !enabled() || typeof id !== 'string' || !id || typeof pairId !== 'string' || !pairId || typeof value !== 'boolean')
      return false;
    if (key !== 'pushDetails' && key !== 'lockAllow') return false;
    return (await live.remote?.devices?.update(id, { [key]: value }, pairId)) ?? false;
  });
  // the Mac's per-device switch for terminal and frame mirrors; a running mirror notices on its next write or frame
  handle('remoteSettings:setMirrors', async (_token, id, pairId, value) => {
    if (!visible() || !enabled() || typeof id !== 'string' || !id || typeof pairId !== 'string' || !pairId || typeof value !== 'boolean')
      return false;
    const changed = (await live.remote?.devices?.update(id, { mirrors: value }, pairId)) ?? false;
    live.chromePanel?.service?.mirror.recheck();
    return changed;
  });
}
module.exports = { register };
