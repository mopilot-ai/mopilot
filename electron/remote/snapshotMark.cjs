// A mark of what a chat's snapshot says. An open chat is read again and again while nothing happens in it: a phone that names the mark it holds hears that nothing changed, instead of every row once more.
'use strict';
const { createHash } = require('node:crypto');

/**
 * @param {{ chatId: string } & Record<string, unknown>} snapshot
 * @param {string} [held] the mark of the snapshot the phone still shows as it got it
 */
function markSnapshot(snapshot, held) {
  const mark = createHash('sha256').update(JSON.stringify(snapshot)).digest('base64url').slice(0, 16);
  return held === mark ? { chatId: snapshot.chatId, unchanged: true } : { ...snapshot, mark };
}

module.exports = { markSnapshot };
