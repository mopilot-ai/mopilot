// The phone's live sessions with its Hosts on the one lane (phoneHosts.mjs owns the enrollments and the cards): one per machine, made on first use and opened by one caller at a time, and what they use the lane for. Pure: the lane, the vault and the callers are injected.
import { createPhoneHost, PhoneHostError, REPLACED } from './phoneHost.mjs';
import { fromBase64 } from './envelope.mjs';

/** How long a Host gets to answer the one short question that tells a slow read from a dead session. */
export const CHECK_MS = 5000;

/** @typedef {ReturnType<typeof createPhoneHost>} HostSession */
/** @typedef {{ connect: () => Promise<unknown>, request: (m: any) => Promise<unknown>, send: (f: any) => Promise<unknown>, close: () => void, connected: () => boolean }} Lane */

/**
 * Why a machine's session did not open. The Host's own refusal keeps its code; anything else that ended it (the lane did not come up, the relay
 * found nobody there, the Host kept silent) is the machine out of reach, which callers wait out instead of taking for an answer.
 * @param {unknown} error
 */
const notOpened = (error) =>
  error instanceof PhoneHostError ? error : new PhoneHostError('unreachable', /** @type {Error} */ (error).message);

/** A best-effort step: whether it worked. @param {() => Promise<unknown>} step */
export async function tried(step) {
  try {
    await step();
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {object} o
 * @param {import('./crypto.mjs').Primitives} o.prim
 * @param {{ getIdentity: () => Promise<{ ed: { pk: Uint8Array, sk: Uint8Array } }> }} o.vault
 * @param {() => Lane} o.lane makes the lane, on its first use
 * @param {(machineId: string) => any} o.record the machine's enrollment as it is now
 * @param {(machineId: string, h: any) => Promise<void>} o.removed told when the Host answers that it removed this phone
 * @param {() => void} o.changed
 * @param {(machineId: string, line: any) => void} [o.onEvent]
 * @param {(machineId: string) => void} [o.onSessionEnd]
 * @param {(use: { sessions: number, owed: number, watchers: number }) => void} [o.use]
 * @param {(machineId: string) => boolean} [o.holds]
 * @param {() => number} o.watching how many screens read the Hosts now and then
 * @param {number} [o.requestMs]
 * @param {number} [o.checkMs]
 */
export function createHostSessions({
  prim,
  vault,
  lane: makeLane,
  record,
  removed,
  changed,
  onEvent,
  onSessionEnd,
  use,
  holds,
  watching,
  requestMs,
  checkMs = CHECK_MS,
}) {
  /** One live session at a time per machine. @type {Map<string, HostSession>} */
  const sessions = new Map();
  /** A not-yet-saved standalone pairing proves its Host on the same lane before publishing anything. */
  const pairingSessions = new Map();
  /** @type {Lane | null} */
  let lane = null;
  /** How many requests each session waits an answer for. @type {Map<object, number>} */
  const owed = new Map();
  /** The sessions being opened, with their machine. @type {Map<HostSession, string>} */
  const opening = new Map();
  let told = '';
  /** Tells whoever holds the lane what it is used for, when that changed. */
  function report() {
    if (!use) return;
    // a machine counts once, however far its session is
    const busy = new Set([
      ...opening.values(),
      ...[...sessions].filter(([id, s]) => s.state !== 'closed' && (holds?.(id) ?? true)).map(([id]) => id),
    ]);
    const pairing = [...pairingSessions.values()].filter((s) => s.state !== 'closed').length;
    const next = { sessions: busy.size + pairing, owed: [...owed.values()].reduce((a, b) => a + b, 0), watchers: watching() };
    const key = JSON.stringify(next);
    if (key === told) return;
    told = key;
    use(next);
  }
  const theLane = () => (lane ??= makeLane());

  /** Sends a frame on the lane without waiting for the relay's receipt. @param {any} frame */
  const send = (frame) => {
    const l = theLane();
    if (!l.connected()) return false;
    void tried(() => l.send(frame));
    return true;
  };

  /** A session using exactly this enrollment. @param {string} machineId @param {any} h @param {{pk: Uint8Array, sk: Uint8Array}} ed */
  function makeSession(machineId, h, ed) {
    const s = createPhoneHost({
      prim,
      enrollment: { root: fromBase64(h.root), pairId: h.pairId, hostKey: h.hostKey },
      identity: h.authEd ? { pk: fromBase64(h.authEd.pk), sk: fromBase64(h.authEd.sk) } : ed,
      send,
      requestMs,
      onEvent: (event) => onEvent?.(machineId, event),
      onOwed: (n) => {
        if (n > 0) owed.set(s, n);
        else owed.delete(s);
        report();
      },
      onState: (state, reason) => {
        const current = sessions.get(machineId) === s;
        if (state === 'closed' && current) sessions.delete(machineId);
        report();
        // a chat followed through the session hears of its end (a new connect replacing it is not one)
        if (state === 'closed' && current && reason !== REPLACED) onSessionEnd?.(machineId);
        if (current) changed();
      },
    });
    return s;
  }

  /** The session of a machine, made on first use with the phone's key. @param {string} machineId */
  async function sessionFor(machineId) {
    const prior = sessions.get(machineId);
    if (prior) return prior;
    const h = record(machineId);
    const { ed } = await vault.getIdentity();
    const current = sessions.get(machineId);
    if (current) return current;
    if (!h || h !== record(machineId)) throw new Error('The machine connection changed.');
    const s = makeSession(machineId, h, ed);
    sessions.set(machineId, s);
    return s;
  }

  /** The sessions being opened, one per machine. @type {Map<string, { session: HostSession, run: Promise<void> }>} */
  const connecting = new Map();

  /** Opens `s` over the lane (dialled first when it is not up). @param {string} machineId @param {any} h @param {HostSession} s */
  async function connectSession(machineId, h, s) {
    opening.set(s, machineId);
    report();
    try {
      const l = theLane();
      if (!l.connected()) await l.connect();
      await s.connect();
    } catch (error) {
      if (/** @type {any} */ (error)?.details?.linkRemoved === true) await removed(machineId, h);
      throw notOpened(error);
    } finally {
      opening.delete(s);
      report();
    }
  }

  /** The machine's session, open: the lane first, then the session on it. @param {string} machineId */
  async function opened(machineId) {
    const h = record(machineId);
    if (h?.removed) {
      await removed(machineId, h);
      throw Object.assign(new Error('That machine removed this phone.'), { code: 'unknown_client', details: { linkRemoved: true } });
    }
    let s = await sessionFor(machineId);
    // a stream the Host cut leaves its session up with nothing on it: the session goes (the chats followed through it hear), and a new one is made
    if (s.state === 'open' && s.lost) {
      s.close('The Host closed the connection.');
      s = await sessionFor(machineId);
    }
    if (s.state !== 'open') {
      // a second caller joins the open on its way: a new connect would replace it, and the Host's answer to the first (its counter is 0 too) would be dropped as a repeat
      let joined = connecting.get(machineId);
      if (!joined || joined.session !== s) {
        const session = s;
        const run = connectSession(machineId, h, s).finally(() => connecting.get(machineId)?.run === run && connecting.delete(machineId));
        joined = { session, run };
        connecting.set(machineId, joined);
      }
      await joined.run;
    }
    return s;
  }

  /**
   * Whether a read that failed says the session it was on is dead. The Host's own answer (an error) and a session that already ended (the lane was
   * lost) leave it alone, and so does a lane that is down: those are handled where they happen, and closing the session here would end the one a chat
   * has opened since. A read that timed out on a lane that is up is asked once more, briefly; only when that fails too is the session closed.
   * @param {string} machineId @param {HostSession} s @param {any} error
   */
  async function dead(machineId, s, error) {
    if (error?.code !== 'timeout' || sessions.get(machineId) !== s || !theLane().connected()) return false;
    try {
      await s.pending(checkMs);
      return false;
    } catch (again) {
      return sessions.get(machineId) === s && /** @type {any} */ (again)?.code === 'timeout';
    }
  }

  /** @param {string} why */
  const end = (why) => [...sessions.values()].forEach((s) => s.close(why));

  return {
    sessions,
    pairingSessions,
    theLane,
    makeSession,
    opened,
    dead,
    report,
    /** Ends every session; `why` is what the chats followed through them are told ({@link REPLACED}: nothing). */
    end,
    /** Ends every session and lets the lane go. @param {string} why */
    letGo(why) {
      end(why);
      lane?.close();
      lane = null;
    },
  };
}
