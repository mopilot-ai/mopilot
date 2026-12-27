// Lets a spec make one of main's handlers fail (globalThis.__fail[channel]) or wait until released (globalThis.__hold[channel]), and count its calls (globalThis.__calls).
const { ipcMain } = require('electron');

const handle = ipcMain.handle;
ipcMain.handle = function (channel, listener) {
  return handle.call(this, channel, async (...args) => {
    globalThis.__calls ??= {};
    globalThis.__calls[channel] = (globalThis.__calls[channel] ?? 0) + 1;
    while (globalThis.__hold?.[channel]) await new Promise((done) => setTimeout(done, 100));
    if (globalThis.__fail?.[channel]) throw new Error('sweep: disk gone');
    return listener(...args);
  });
};
