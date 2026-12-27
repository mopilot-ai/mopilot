// Connection states and composer placeholders for the Chrome side panel, independent of the tab’s chat and draft.
/** The message box's line before anything is typed: a new chat's, or a follow-up's. */
export const PLACEHOLDER = { new: 'Ask anything', reply: 'Write a message…' };

/** What the panel shows until it is connected: a title, a line, and the one button that moves it on. */
export const STATES = Object.assign(Object.create(null), {
  starting: { spin: true, title: 'Starting MoPilot…', text: 'This takes a few seconds.' },
  connecting: { spin: true, title: 'Connecting…', text: '' },
  offline: { title: "MoPilot isn't running", text: 'Open it to chat from Chrome.', act: 'Open MoPilot', send: 'launch' },
  asking: { title: 'Allow this Chrome in MoPilot', text: 'Click Allow in MoPilot to connect.' },
  unpaired: { title: 'Connect to MoPilot', text: 'Press Connect, then click Allow in MoPilot.', act: 'Connect', send: 'connect' },
  unauthorized: {
    title: 'Connect to MoPilot',
    text: 'Press Connect, then click Allow in MoPilot.',
    act: 'Connect',
    send: 'connect',
  },
  // another profile's extension took the connection: this panel waits until the user picks this profile
  replaced: { title: 'MoPilot is using another Chrome profile', text: '', act: 'Use this one', send: 'useThis' },
  // the two speak different protocol versions: the older side updates (Claude's "Extension Update Required")
  updateExtension: {
    title: 'Extension Update Required',
    text: 'Update the extension to keep using MoPilot.',
    act: 'Update extension',
    send: 'update',
  },
  updateApp: {
    title: 'MoPilot Update Required',
    text: 'Update MoPilot to keep using this extension.',
    act: 'Download MoPilot',
    send: 'download',
  },
  updating: { spin: true, title: 'Updating…', text: 'Chrome is installing the new version.' },
  // where there is no native host (Linux, an older MoPilot on Windows), Connect is in MoPilot, and nothing here can open it
  byHand: {
    title: 'Connect to MoPilot',
    text: "Press Connect in MoPilot's Settings → Browser.",
    act: 'Download MoPilot',
    send: 'download',
  },
  closed: { title: "MoPilot isn't running", text: 'Open it to chat from Chrome.' },
  // Chrome found no native host: MoPilot isn't installed, or was never opened (its first start sets the host up)
  missing: {
    title: 'Get MoPilot',
    text: 'Install MoPilot, or open it once, to chat from Chrome.',
    act: 'Download MoPilot',
    send: 'download',
  },
  // the extension's background never came up: this page starts the extension again itself (statusFollow.mjs)
  stopped: { title: "The extension didn't start", text: 'Restart it to chat from Chrome.', act: 'Restart extension', send: 'restart' },
});

/**
 * The state the background's answer shows; null once connected (the chat shows).
 * @param {{ status?: string, asking?: boolean, starting?: boolean, update?: string, updating?: boolean, missing?: boolean, byHand?: boolean, refused?: boolean } | undefined} r
 */
export function stateOf(r) {
  if (r?.status === 'connected') return null;
  if (r?.status === 'update-required') {
    if (r.update === 'app') return STATES.updateApp;
    return r.updating ? STATES.updating : STATES.updateExtension;
  }
  if (r?.asking) return STATES.asking;
  if (r?.starting) return STATES.starting;
  if (r?.missing) return STATES.missing;
  if (r?.byHand) return r.status === 'offline' && !r.refused ? STATES.closed : STATES.byHand;
  return STATES[String(r?.status)] ?? STATES.connecting;
}
