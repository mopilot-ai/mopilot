// The remote methods of Lock Screen triage (phones only): the phone says it stored its card key, and answers the exact card a notification named. This Mac decides what a notification may do, so a held action stays held whatever the phone sends.
const { RemoteError } = require('../serviceErrors.cjs');

/** How many answers are remembered, so a tap tried again hears what its first try did and not "answered elsewhere". */
const REMEMBERED = 100;
/** @type {WeakMap<object, Map<string, string>>} per service */
const done = new WeakMap();

function lockOf(/** @type {any} */ svc) {
  const lock = svc.pushSettings?.lockScreen;
  if (!lock?.enabled()) throw new RemoteError('forbidden', 'This Mac does not take answers from notifications.');
  return lock;
}

module.exports = {
  'push.cardKey.ack': async (svc, client, p) => {
    await lockOf(svc).stored(client.pairId, p.kid);
    return { stored: true };
  },
  'push.card.answer': async (svc, client, p) => {
    const lock = lockOf(svc);
    const mine = done.get(svc) ?? new Map();
    done.set(svc, mine);
    const key = `${client.pairId}\n${p.requestId}\n${p.decision}`;
    const first = mine.get(key);
    if (first) return { outcome: first };
    const card = await lock.find(client.pairId, p.ref, p.requestId);
    if (!card) return { outcome: 'answered' };
    const choice = card.app || !lock.mayAct(client.pairId) ? null : p.decision === 'allow' ? card.allow : card.deny;
    if (!choice) return { outcome: 'app' };
    svc.assertPaired(client);
    const taken = await svc.ops.answer({
      chatId: card.chatId,
      approvalId: card.approvalId,
      choice,
      version: card.version,
    });
    if (!taken) return { outcome: 'answered' };
    const outcome = p.decision === 'allow' ? 'allowed' : 'denied';
    mine.set(key, outcome);
    if (mine.size > REMEMBERED) mine.delete(/** @type {string} */ (mine.keys().next().value));
    return { outcome };
  },
};
