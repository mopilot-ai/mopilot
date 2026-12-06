// A Stop the agent ignores: session/cancel is sent once more after cancelRetryMs, and a turn still running after cancelForceMs ends here, as one that did not stop.
const { clock } = require('../../platform/ports/clock.cjs');

/**
 * @param {any} host the AcpHost @param {any} chat @param {any} run the prompt that was stopped
 */
function escalate(host, chat, run) {
  const live = () => chat.prompting === run && chat.agent && host.chats.get(chat.key) === chat;
  const retry = clock.setTimeout(() => {
    if (!live()) return;
    host.cancelPermissions(chat.key);
    chat.agent.notify('session/cancel', { sessionId: chat.sessionId });
  }, host.cancelRetryMs);
  const force = clock.setTimeout(() => {
    if (!live()) return;
    host.cancelPermissions(chat.key);
    // its late answer to the prompt, if one ever comes, is ignored: the turn is over here
    host.finish(
      chat,
      'error',
      `${host.label(chat.harness)} did not stop when asked. The turn was ended here; anything it was still doing may keep running.`,
      run,
      { forced: true },
    );
  }, host.cancelForceMs);
  retry.unref?.();
  force.unref?.();
  run.escalation = [retry, force];
}

module.exports = { escalate };
