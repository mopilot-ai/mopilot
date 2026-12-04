// Waiting on one peer message: resolves with it when the journal changes it, or when the time is up.
const { clock } = require('../platform/ports/clock.cjs');

/**
 * @param {any} service PeerMessageService
 * @param {string} sourceChatId
 * @param {string} id
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [opts]
 */
function waitForMessage(service, sourceChatId, id, { timeoutMs = 30000, signal } = {}) {
  const initial = service.get(sourceChatId, id);
  if (signal?.aborted) return Promise.reject(Object.assign(new Error('aborted'), { code: 'aborted' }));
  const timeout = Math.max(0, Math.min(30000, Number.isFinite(timeoutMs) ? timeoutMs : 30000));
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clock.clearTimeout(timer);
      service.listeners.delete(changed);
      signal?.removeEventListener('abort', aborted);
    };
    const changed = () => {
      const current = service.get(sourceChatId, id);
      if (JSON.stringify(current) === JSON.stringify(initial)) return;
      cleanup();
      resolve({ message: current, timedOut: false });
    };
    const aborted = () => {
      cleanup();
      reject(Object.assign(new Error('aborted'), { code: 'aborted' }));
    };
    service.listeners.add(changed);
    signal?.addEventListener('abort', aborted, { once: true });
    timer = clock.setTimeout(() => {
      cleanup();
      resolve({ message: service.get(sourceChatId, id), timedOut: true });
    }, timeout);
  });
}

module.exports = { waitForMessage };
