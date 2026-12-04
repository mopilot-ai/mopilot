// Params of the push methods a phone makes (phone only): the Mac's notification settings (chat titles in push, the mode and per-kind switches, quiet hours; a key it does not know is refused) and Lock Screen triage's key ack and notification answer. A factory over schema.mjs's helpers so the two modules never import each other.
import { PUSH_SETTINGS, readQuietHours } from './pushSettings.mjs';

const PUSH_SET_KEYS = ['titlesInPush', 'mode', 'kinds', 'quietHours', 'momoQuietHours'];
/** @param {{ bad: (message: string) => Error }} helpers @returns {Record<string, (p: any) => any>} */
export function pushParsers({ bad }) {
  return {
    // Lock Screen triage: the phone stored the card key it was handed, and answers a card straight from a notification
    'push.cardKey.ack': (p) => {
      if (typeof p.kid !== 'string' || !/^[0-9a-f]{16}$/.test(p.kid)) throw bad('Unknown notification key.');
      return { kid: p.kid };
    },
    'push.card.answer': (p) => {
      if (typeof p.ref !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(p.ref)) throw bad('That notification is not available.');
      if (typeof p.requestId !== 'string' || !p.requestId || p.requestId.length > 128) throw bad('That request was already answered.');
      if (p.decision !== 'allow' && p.decision !== 'deny') throw bad('Choose Allow or Deny.');
      return { ref: p.ref, requestId: p.requestId, decision: p.decision };
    },
    'push.settings.get': () => ({}),
    'push.settings.set': (p) => {
      if (Object.keys(p).some((k) => !PUSH_SET_KEYS.includes(k))) throw bad('Unknown notification setting.');
      const patch = /** @type {Record<string, unknown>} */ ({});
      if (p.titlesInPush !== undefined) {
        if (typeof p.titlesInPush !== 'boolean') throw bad('Choose on or off for titles in notifications.');
        patch.titlesInPush = p.titlesInPush;
      }
      if (p.mode !== undefined) {
        if (!PUSH_SETTINGS.mode.values.includes(p.mode)) throw bad('Choose when to notify.');
        patch.mode = p.mode;
      }
      if (p.kinds !== undefined) {
        const entries = p.kinds && typeof p.kinds === 'object' ? Object.entries(p.kinds) : [];
        if (!entries.length || !entries.every(([k, v]) => PUSH_SETTINGS.kinds.values.includes(k) && typeof v === 'boolean'))
          throw bad('Choose a known kind and on or off.');
        patch.kinds = Object.fromEntries(entries);
      }
      for (const key of /** @type {const} */ (['quietHours', 'momoQuietHours'])) {
        if (p[key] === undefined) continue;
        const q = p[key] === null ? null : readQuietHours(p[key]);
        if (p[key] !== null && !q) throw bad('Choose quiet hours as two different times, or none.');
        patch[key] = q;
      }
      if (!Object.keys(patch).length) throw bad('Nothing to change.');
      return patch;
    },
  };
}
