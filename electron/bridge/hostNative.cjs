// window.native.hostNative: the sessions people started outside MoPilot on each machine, read-only (flag `hosts.nativeSessions`; electron/host/nativeSessions.cjs, electron/app/ipc/hostNative.cjs).
const { call, invoke, on } = require('./spec.cjs');

module.exports = {
  // the machines whose group this window shows now, expanded and visible: only those are asked
  shown: call('host:nativeShown'),
  list: invoke('host:nativeIndex'),
  onChanged: on('host:nativeIndex'),
  retry: call('host:nativeRetry'),
  // the answer as a value or an error with its code: a thrown Error crossing into the page keeps only its message
  read: invoke('host:nativeRead', 2),
};
