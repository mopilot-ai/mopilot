// A message into the prompt that is running (opencode's `_session/steering`), and its transcript record.
const { noteIgnored } = require('../../ignored.cjs');

/** How long a steering request may take before the message is kept in the queue: the agent only has to put it in its inbox. */
const STEER_TIMEOUT_MS = 20_000;

/**
 * @param {any} host the AcpHost
 * @param {string} key the chat's native session key
 * @param {any[]} blocks ACP content blocks, as a prompt's
 * @param {{ id: string, clientId: string, content: any[] }} [user] the message as the thread shows it, kept in the
 *   running turn's transcript once the agent took it
 * @returns {Promise<{ outcome: 'injected' } | { outcome: 'promptRequired', reason: string }>}
 */
function steer(host, key, blocks, user) {
  const chat = host.chats.get(key);
  if (!chat?.sessionId || !chat.agent || !chat.prompting) return Promise.resolve({ outcome: 'promptRequired', reason: 'noRunningTurn' });
  if (!host.quirksOf(chat.harness)?.steering) return Promise.resolve({ outcome: 'promptRequired', reason: 'unsupported' });
  const run = chat.prompting;
  return chat.agent
    .request('_session/steering', { sessionId: chat.sessionId, prompt: blocks }, { timeoutMs: STEER_TIMEOUT_MS })
    .then((res) => {
      // the message joined that run: a reload reads it in the turn it was sent to. A transcript failure must not turn a
      // delivered steer into one the controller queues and sends again.
      if (res?.outcome === 'injected' && user && chat.prompting === run) {
        try {
          host.items.append(chat.key, { t: 'user', turnId: run.turnId, user, at: host.now() });
        } catch (error) {
          noteIgnored('record a steered message', error);
        }
      }
      return res;
    });
}

module.exports = { steer, STEER_TIMEOUT_MS };
