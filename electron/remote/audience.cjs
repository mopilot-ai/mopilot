// Which kind of client a remote method is for, and the offer gates of optional phone features (remote/service.cjs).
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
  'usage.glance',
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

/** @param {any} svc @param {string} method */
function methodOffered(svc, method) {
  if (method.startsWith('momo.') && svc.momoAllowed() !== true) return false;
  if (method === 'folders.list' && !svc.folders.on()) return false;
  // the usage ring's reads: this Mac's current chat and the other computers' plans (#6224, #6151)
  if ((method === 'usage.glance' || method === 'machines.usage') && svc.ops.usageGlanceOn?.() !== true) return false;
  return (
    (svc.homeOffered() || !method.startsWith('momo.home.')) &&
    (svc.bots() !== null || !method.startsWith('bots.')) &&
    pushOffered(svc, method)
  );
}

module.exports = { PANEL_ONLY, PHONE_ONLY, methodOffered };
