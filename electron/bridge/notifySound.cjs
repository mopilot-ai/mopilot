// window.native.notifySound: the Mac's own notification sounds, the play button, and picking a sound file (electron/app/ipc/notifyQuiet.cjs).
const { invoke } = require('./spec.cjs');

module.exports = {
  system: invoke('notifySound:system'),
  play: invoke('notifySound:play', 1),
  pick: invoke('notifySound:pick', 1),
};
