// Main-process preload for a quit while the core's threads are busy: as the app quits, work is queued on them that outlasts it,
// so whatever the quit reads on those threads answers after the app is gone.
const path = require('node:path');
const { app } = require('electron');

app.prependListener('will-quit', () => {
  const addon = require(path.join(__dirname, '../../../electron/platform/core.cjs')).core();
  for (let i = 0; i < 2000; i++) void addon.dispatch('proc.commands', Buffer.alloc(0)).catch(() => {});
});
