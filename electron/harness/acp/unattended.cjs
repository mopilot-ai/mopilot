// A harness that works with no prompt running: it is cancelled again (at most once a second) and the user is told once.

/**
 * @param {any} host the AcpHost
 * @param {any} chat
 * @param {string} reason what it did (a tool call, a permission request)
 */
function unattended(host, chat, reason) {
  const now = host.now();
  if (now - chat.unattendedAt < 1000) return;
  const first = !chat.unattendedAt;
  chat.unattendedAt = now;
  chat.agent.notify('session/cancel', { sessionId: chat.sessionId });
  host.emitEvent({ key: chat.key, kind: 'unattended', reason });
  if (first)
    host.notifyFn('approval', chat.chatId, {
      title: `${host.label(chat.harness)} tried to work on its own`,
      body: 'It was stopped. Send a message to continue.',
    });
}

module.exports = { unattended };
