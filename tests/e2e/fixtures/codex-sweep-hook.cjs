// Loaded into main before it starts (Electron's -r): the fake Codex app-server is started through fake-codex-sweep.mjs.
// The app starts its harnesses through the core (platform/coreChild.cjs spawnCore), so that call is the one redirected.
const Module = require('node:module');
const path = require('node:path');

const fake = path.join(__dirname, 'fake-codex.mjs');
const sweep = path.join(__dirname, 'fake-codex-sweep.mjs');
const swap = (word) => (word === fake ? sweep : word);
const patched = new WeakSet();
const load = Module._load;
Module._load = function (request, ...rest) {
  const loaded = load.call(this, request, ...rest);
  if (String(request).endsWith('coreChild.cjs') && !patched.has(loaded)) {
    patched.add(loaded);
    const spawn = loaded.spawnCore;
    // on a Mac the binary is an argument of the disclaim launcher, elsewhere it is the command
    loaded.spawnCore = (command, args = [], ...more) => spawn(swap(command), args.map(swap), ...more);
  }
  return loaded;
};
