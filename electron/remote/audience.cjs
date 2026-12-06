// Which kind of client a remote method is for: the Chrome side panel's alone, or a phone's alone; every other method is both's (remote/service.cjs permitted). It also passes the service pushMethods.cjs's offer gate.
const { HOST_METHODS } = require('./phoneMachines.cjs');
const { PUSH_METHODS, pushOffered } = require('./pushMethods.cjs');

/** Methods that only the panel makes (they act on the Mac's own windows and Chrome). */
const PANEL_ONLY = new Set(['panel.browserSettings', 'chat.open', 'dictation.begin', 'dictation.end']);
/** Methods that only a phone makes. */
const PHONE_ONLY = new Set([
  'chat.follow',
  'chat.unfollow',
  'device.unpair',
  'diff.list',
  'diff.read',
  'file.read',
  'folders.list',
  'mentions.list',
  'mentions.start',
  ...PUSH_METHODS,
  'steps.thumbnail',
  'messages.image',
  'surface.current',
  ...HOST_METHODS,
  'chats.rename',
  'chat.sideChat',
  'chats.archive',
]);

module.exports = { PANEL_ONLY, PHONE_ONLY, pushOffered };
