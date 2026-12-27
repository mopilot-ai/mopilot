// The phone's direct sessions with its Hosts (#2709, P3 and X3): which machines it holds an enrollment with, one live session each (opened on
// demand, closed when the app goes to the background, the Host leaves the relay or the enrollment is revoked), the cards each Host waits
// on, and an answer sent once per tap. Pure: the relay lane, the vault, the Mac channel and the card store are injected.
import { mintKey, REPLACED, systemClock } from './phoneHost.mjs';
import { createHostSessions, tried } from './phoneHostSessions.mjs';
import { enrollDirect, DirectEnrollError, phoneHostRecord } from './phoneDirectEnroll.mjs';
import { createStandaloneEnrollment } from './phoneStandaloneEnrollment.mjs';
import { closedOf } from '../host/approvals.mjs';
import { agentsOf } from '../host/agentReadiness.mjs';
import { shownAgents } from '../host/machineLine.mjs';

export { systemClock };

/** How long a Host's report of its agents is used before it is asked again. */
export const AGENTS_MS = 60_000;
/** How soon a Host that could not say its agents is asked again. */
export const AGENTS_RETRY_MS = 10_000;
/** How long a Host must have been unreachable, while the Mac says the machine is up, before the phone enrols it again (a Host that is only reconnecting comes back sooner). */
export const HEAL_AFTER_MS = 15_000;
/** How soon after a repair another may be tried for the same machine. */
export const HEAL_RETRY_MS = 600_000;

/**
 * The phone's card store (mobile/src/remote/hostCards.ts), as this module uses it, and a card's state there.
 * @typedef {{ list: (hostKey?: string) => any[], setPending: (hostKey: string, listed: any[], closed?: any[]) => void, sending: (id: string, optionId: string) => void, settle: (id: string, state: any) => void }} CardStore
 * @typedef {{ kind: string, [k: string]: unknown }} CardState
 */

/**
 * @param {object} o
 * @param {import('./crypto.mjs').Primitives} o.prim
 * @param {{ getHosts: () => Promise<Record<string, any>>, putHost: (id: string, r: object, deviceId?: string, expectedHostId?: string | null) => Promise<unknown>, removeHost: (id: string, expectedHostId?: string) => Promise<boolean>, getIdentity: () => Promise<{ phoneId?: string, ed: { pk: Uint8Array, sk: Uint8Array } }> }} o.vault
 * @param {() => { connect: () => Promise<unknown>, request: (m: any) => Promise<unknown>, send: (f: any) => Promise<unknown>, close: () => void, connected: () => boolean, check?: () => void }} o.lane the phone's Host lane on the relay, made once and kept (its frames arrive through `frame`, peers through `peer`)
 * @param {(machineId: string, params: object) => Promise<any>} o.macEnroll `machines.enroll`
 * @param {(machineId: string) => Promise<unknown>} o.macForget `machines.forget`
 * @param {CardStore} o.cards
 * @param {string} o.relayUrl
 * @param {() => string} o.deviceName this phone's name
 * @param {() => void} o.changed told when a machine's set-up state or session changes
 * @param {(machineId: string, line: any) => void} [o.onEvent] a line a machine's Host sent that was not an answer (a chat's frames)
 * @param {(machineId: string) => void} [o.onSessionEnd] a machine's session ended (not replaced by a new connect): chats followed through it are out of date
 * @param {(machineId: string, hostKey?: string) => void} [o.onForget] direct access to a machine was given up: what the phone kept for it goes
 * @param {{ setInterval: (fn: () => void, ms: number) => any, clearInterval: (id: any) => void, now: () => number }} [o.timers] the clock `watch` ticks on (the global one by default)
 * @param {(use: { sessions: number, owed: number, watchers: number }) => void} [o.use] told what the lane is used for each time that changes: sessions open or opening, requests the Hosts owe an answer to, screens that watch
 * @param {number} [o.requestMs] how long a Host gets to answer a request (the session's own default when not given)
 * @param {(machineId: string) => boolean} [o.holds] whether a chat is followed through the machine's session; a session nobody follows a chat through does not keep the lane (all open sessions count when not given)
 * @param {number} [o.checkMs] how long a Host gets to answer the short question that tells a slow read from a dead session
 */
export function createPhoneHosts({
  prim,
  vault,
  lane: makeLane,
  macEnroll,
  macForget,
  cards,
  relayUrl,
  deviceName,
  changed,
  onEvent,
  onSessionEnd,
  onForget,
  timers = systemClock(),
  use,
  holds,
  requestMs,
  checkMs,
}) {
  /** @type {Record<string, any>} */
  let hosts = {};
  /** @type {Map<string, 'working' | 'failed' | 'update'>} */
  const setup = new Map();
  /** Whether the last read of a Host got an answer, whatever kept it from coming. @type {Map<string, boolean>} */
  const up = new Map();
  /** Whether a Host was there when a lane that worked last asked for it: what a screen may say of the machine. @type {Map<string, boolean>} */
  const heard = new Map();
  /** The machines whose last failed read was on a session already open: it says nothing of what a new connect would hear. @type {Set<string>} */
  const unproven = new Set();
  /** The choice last sent for a card and its idempotency key, kept until the Host answered so a retry is the same request. @type {Map<string, { choice: string, key: string }>} */
  const taps = new Map();
  /** A set-up that was given up on while it ran. @type {Map<string, number>} */
  const epochs = new Map();
  /** What each Host last reported of its agents, and when. @type {Map<string, { at: number, list: any[] | null, failure?: string }>} */
  const agents = new Map();
  /** The Hosts being asked for their agents now: one question at a time each. @type {Set<string>} */
  const asking = new Set();
  /** The screens that want the cards read now and then (`watch`), the clock they share, and the Hosts being read or tried too lately. @type {Set<{ ms: number }>} */
  const watchers = new Set();
  /** @type {any} */
  let tick = null;
  /** @type {Set<string>} */
  const reading = new Set();
  /** When each Host that did not answer was last tried. @type {Map<string, number>} */
  const lastTry = new Map();
  /** Since when each Host has been found unreachable without an answer in between. @type {Map<string, number>} */
  const downSince = new Map();
  /** The machines the Mac says are up (its own path reaches them), and when each was last repaired. */
  let macUp = new Set();
  /** @type {Map<string, number>} */
  const healed = new Map();
  const RETRY_DOWN_MS = 5000;
  function retime() {
    if (tick !== null) timers.clearInterval(tick);
    tick = null;
    if (watchers.size === 0) return;
    tick = timers.setInterval(
      () => {
        for (const id of Object.keys(hosts)) {
          if (reading.has(id)) continue;
          const last = lastTry.get(id);
          // a Host found down is tried again after a pause, unless this watch has not tried it yet
          if (up.get(id) === false && last !== undefined && timers.now() - last < RETRY_DOWN_MS) continue;
          reading.add(id);
          lastTry.set(id, timers.now());
          void api.refresh(id).finally(() => reading.delete(id));
        }
      },
      Math.min(...[...watchers].map((w) => w.ms)),
    );
  }
  const live = createHostSessions({
    prim,
    vault,
    lane: makeLane,
    record: (id) => hosts[id],
    removed: (id, h) => removedByHost(id, h),
    changed,
    onEvent,
    onSessionEnd,
    use,
    holds,
    watching: () => watchers.size,
    requestMs,
    checkMs,
  });
  const { sessions, pairingSessions, theLane, makeSession, opened, report } = live;
  const byPair = (/** @type {string} */ pair) => Object.entries(hosts).find(([, h]) => h.pairId === pair);

  /**
   * The Host removed this phone (its relay link answers only that, #5750): no repair brings it back, and the record says so from here on, so
   * an app killed midway or a relay answer that was lost still knows. The relay pair is this phone's, so it gives it back and then gives
   * direct access up as the person's own Remove does; a relay that does not take it is asked again at the next read.
   * @param {string} machineId @param {any} h the enrollment the Host answered on
   */
  async function removedByHost(machineId, h) {
    if (hosts[machineId]?.hostId !== h.hostId) return;
    const marked = { ...hosts[machineId], removed: true };
    hosts = { ...hosts, [machineId]: marked };
    // a repair on its way is given up
    epochs.set(machineId, (epochs.get(machineId) ?? 0) + 1);
    setup.delete(machineId);
    await vault.putHost(machineId, marked, undefined, h.hostId);
    const l = theLane();
    if (!l.connected()) await l.connect();
    if (!(await tried(() => l.request({ t: 'host.revoke', host: h.hostId })))) return;
    if (hosts[machineId]?.hostId === h.hostId) await api.forget(machineId);
  }

  /**
   * The agents the Host says it has (installed, signed in or not), read now and then: a report younger than AGENTS_MS stands, a Host that does
   * not answer keeps the last one. @param {string} machineId @param {import('./phoneHostSessions.mjs').HostSession} s @param {string} name
   */
  async function readAgents(machineId, s, name) {
    const known = agents.get(machineId);
    if ((known && timers.now() - known.at < AGENTS_MS) || asking.has(machineId)) return;
    asking.add(machineId);
    try {
      const status = /** @type {{ harnesses?: any[] }} */ (await s.status());
      if (sessions.get(machineId) !== s) return;
      const list = shownAgents(agentsOf(Array.isArray(status.harnesses) ? status.harnesses : [], name));
      agents.set(machineId, {
        at: timers.now(),
        list: list.map((a) => ({ id: a.id, label: a.label, state: a.state, reason: a.reason, via: null })),
      });
    } catch (error) {
      if (sessions.get(machineId) !== s) return;
      agents.set(machineId, {
        at: timers.now() - AGENTS_MS + AGENTS_RETRY_MS,
        list: known?.list ?? null,
        failure: /** @type {Error} */ (error).message,
      });
    } finally {
      asking.delete(machineId);
      changed();
    }
  }

  /** The machine is there. Says whether that is news. @param {string} machineId */
  function answered(machineId) {
    const news = up.get(machineId) !== true || heard.get(machineId) !== true;
    up.set(machineId, true);
    heard.set(machineId, true);
    downSince.delete(machineId);
    return news;
  }

  /** The machine could not be reached, or did not answer on a session already open (`wasOpen`). @param {string} machineId @param {boolean} wasOpen */
  function missed(machineId, wasOpen) {
    up.set(machineId, false);
    if (wasOpen) unproven.add(machineId);
    else unproven.delete(machineId);
    // without its own way to the relay the phone has seen nothing of the machine: what it last said stands, and how long it is down is counted from what a working lane says
    if (!theLane().connected()) downSince.delete(machineId);
    else {
      heard.set(machineId, false);
      if (!downSince.has(machineId)) downSince.set(machineId, timers.now());
    }
    changed();
    void api.heal(machineId);
  }

  /** Reads the Host's waiting cards over a session opened for it: whether it answered. @param {string} machineId */
  async function readHost(machineId) {
    const h = hosts[machineId];
    if (!h) return false;
    const before = sessions.get(machineId);
    const wasOpen = before?.state === 'open' && !before.lost;
    /** The session whose read failed, when it is one that may be closed. @type {import('./phoneHostSessions.mjs').HostSession | null} */
    let failed = null;
    try {
      const s = await opened(machineId);
      if (hosts[machineId] !== h) return false;
      answered(machineId);
      if (!s.supportsCards()) return changed(), false;
      failed = s;
      const result = /** @type {{ cards?: any[] }} */ (await s.pending());
      if (hosts[machineId] !== h) return false;
      if (Array.isArray(result?.cards)) cards.setPending(h.hostKey, result.cards, closedOf(result));
      void readAgents(machineId, s, h.name);
      changed();
      return true;
    } catch (error) {
      if (hosts[machineId] !== h) return false;
      // a session that could not be opened has nothing in use to protect; one that was read and failed is closed only when it is dead
      if (!failed) sessions.get(machineId)?.close('The Host could not be read.');
      else if (await live.dead(machineId, failed, error)) failed.close('The Host could not be read.');
      if (hosts[machineId] !== h) return false;
      missed(machineId, wasOpen);
      return false;
    }
  }

  const reads = /** @type {Map<string, Promise<boolean>>} */ (new Map());

  const beginStandalonePair = createStandaloneEnrollment({
    prim,
    vault,
    relayUrl,
    deviceName,
    lane: theLane,
    makeSession,
    pairingSessions,
    records: () => hosts,
    adopt(machineId, kept, session) {
      hosts = { ...hosts, [machineId]: kept };
      const previous = sessions.get(machineId);
      sessions.set(machineId, session);
      previous?.close('Direct access was set up again.');
      reads.delete(machineId);
      answered(machineId);
      agents.delete(machineId);
      changed();
      void api.refresh(machineId);
    },
  });

  const api = {
    beginStandalonePair,
    /** The agents a Host last reported, or null before it has. @param {string} machineId */
    agents: (machineId) => agents.get(machineId)?.list ?? null,
    agentsFailure: (machineId) => agents.get(machineId)?.failure ?? null,
    /** The machine's session, open (a chat's requests go on it). Whether it opened is what the phone knows of the machine from then on. @param {string} machineId */
    async session(machineId) {
      const h = hosts[machineId];
      try {
        const s = await opened(machineId);
        if (hosts[machineId] === h && answered(machineId)) changed();
        return s;
      } catch (error) {
        if (h && hosts[machineId] === h && /** @type {any} */ (error)?.code === 'unreachable') missed(machineId, false);
        throw error;
      }
    },
    /** Reads the enrollments the vault holds. */
    async load() {
      hosts = await vault.getHosts();
      changed();
    },
    /** Whether this phone holds an enrollment with the machine. @param {string} machineId */
    enrolled: (machineId) => Object.prototype.hasOwnProperty.call(hosts, machineId),
    /** The enrolled machines, as the phone lists them. */
    records: () => Object.values(hosts).map(phoneHostRecord),
    /** Whether the machine was there when it was last asked over a lane that worked: true or false, null before. The phone's own outage is no answer. @param {string} machineId */
    reachable: (machineId) => heard.get(machineId) ?? null,
    /** The phone's own path to a machine, which a message goes by: read and answered ('up'), read and not answered for whatever reason ('down'), or not read yet or not enrolled ('unknown'). @param {string} machineId @returns {'up' | 'down' | 'unknown'} */
    link: (machineId) => (!api.enrolled(machineId) || !up.has(machineId) ? 'unknown' : up.get(machineId) ? 'up' : 'down'),
    /** The machines the Mac says are up now (a list of ids): the one fact the phone cannot learn from its own path. @param {string[]} ids */
    macSays(ids) {
      macUp = new Set(ids);
      for (const id of ids) void api.heal(id);
    },
    /**
     * Enrols a machine again when its Host cannot be opened and the Mac nonetheless reaches the machine: a Host that lost its relay enrollment
     * (reset, reinstalled) answers nothing on the old one, however healthy the stored record looks. Only after the Host has been down a while,
     * and not again for a while after a try. Says whether a repair was started.
     * @param {string} machineId
     */
    async heal(machineId) {
      const since = downSince.get(machineId);
      if (!hosts[machineId] || hosts[machineId].standalone || up.get(machineId) !== false || since === undefined || !macUp.has(machineId))
        return false;
      // only a new connect can say the Host lost the enrollment rather than removed this phone
      if (unproven.has(machineId) || hosts[machineId].removed) return false;
      const now = timers.now();
      if (now - since < HEAL_AFTER_MS || setup.get(machineId) === 'working') return false;
      const last = healed.get(machineId);
      if (last !== undefined && now - last < HEAL_RETRY_MS) return false;
      healed.set(machineId, now);
      void api.setUp(machineId);
      return true;
    },
    /** @param {string} machineId */
    setupState: (machineId) => setup.get(machineId) ?? 'idle',
    /** The machine's Host key, the first part of every card's identity here. @param {string} machineId */
    hostKeyOf: (machineId) => hosts[machineId]?.hostKey ?? null,
    /** A frame the relay delivered on the Host lane. @param {any} frame */
    handleFrame(frame) {
      const pending = pairingSessions.get(frame?.pair);
      if (pending) return pending.handleFrame(frame);
      const found = byPair(frame?.pair);
      if (found) sessions.get(found[0])?.handleFrame(frame);
    },
    /** The relay says a Host came or went: a session of a Host that left is over, and one found down is read again as soon as it is back. @param {{ ev?: string, pair?: string, online?: boolean }} event */
    handleEvent(event) {
      if (event?.ev !== 'peer') return;
      const found = byPair(/** @type {string} */ (event.pair));
      if (!found) return;
      if (event.online === false) sessions.get(found[0])?.close('The machine left the relay.');
      else if (up.get(found[0]) === false) void api.refresh(found[0]);
    },
    /** The relay had nobody to pass a frame on to: the machine's session ends now, not after the Host's silence. A pairing waits its own time (its Host may still be on its way to the relay). @param {string} pair */
    absent(pair) {
      const found = byPair(pair);
      if (found) sessions.get(found[0])?.close('The machine is not connected to the relay.');
    },
    /** Sets direct access up through the Mac (it must be online once). @param {string} machineId */
    async setUp(machineId) {
      if (setup.get(machineId) === 'working') return;
      const mine = (epochs.get(machineId) ?? 0) + 1;
      epochs.set(machineId, mine);
      setup.set(machineId, 'working');
      changed();
      try {
        const l = theLane();
        if (!l.connected()) await l.connect();
        const identity = await vault.getIdentity();
        const previous = hosts[machineId];
        await enrollDirect({
          prim,
          identity,
          machineId,
          name: deviceName(),
          relayUrl,
          lane: { register: (h) => l.request({ t: 'host.register', ...h }), revoke: (host) => l.request({ t: 'host.revoke', host }) },
          enroll: (params) => macEnroll(machineId, params),
          forget: () => macForget(machineId),
          save: async (record) => {
            await vault.putHost(machineId, record, identity.phoneId, previous?.hostId ?? null);
            hosts = { ...hosts, [machineId]: record };
            reads.delete(machineId);
          },
          current: () => epochs.get(machineId) === mine,
        });
        setup.delete(machineId);
        sessions.get(machineId)?.close('Direct access was set up again.');
        up.delete(machineId);
        heard.delete(machineId);
        downSince.delete(machineId);
        unproven.delete(machineId);
        agents.delete(machineId);
        if (previous && previous.hostId !== hosts[machineId]?.hostId)
          await tried(() => l.request({ t: 'host.revoke', host: previous.hostId }));
      } catch (error) {
        const code = error instanceof DirectEnrollError ? error.code : 'failed';
        // a set-up the person gave up leaves nothing to show
        if (code === 'cancelled') setup.delete(machineId);
        else setup.set(machineId, code === 'update' ? 'update' : 'failed');
      }
      changed();
    },
    /** Gives direct access up: the relay credential goes, the Mac is told, the record goes. Says whether the relay and the Mac both took it (the record goes either way). @param {string} machineId */
    async forget(machineId) {
      epochs.set(machineId, (epochs.get(machineId) ?? 0) + 1);
      const h = hosts[machineId];
      sessions.get(machineId)?.close('Direct access was removed.');
      setup.delete(machineId);
      agents.delete(machineId);
      let complete = true;
      if (h) {
        const l = theLane();
        if (!l.connected()) await tried(() => l.connect());
        complete =
          (await tried(() => l.request({ t: 'host.revoke', host: h.hostId }))) &&
          hosts[machineId]?.hostId === h.hostId &&
          (h.standalone || (await tried(() => macForget(machineId))));
        if (!(await vault.removeHost(machineId, h.hostId)) || hosts[machineId]?.hostId !== h.hostId) return { complete: false };
        const { [machineId]: _gone, ...rest } = hosts;
        hosts = rest;
      }
      onForget?.(machineId, h?.hostKey);
      changed();
      return { complete };
    },
    /**
     * Reads the Host's waiting cards (the latest list wins) over a session opened for it. A Host that cannot be reached leaves the cards as
     * they were: nothing is queued, and the card stays answerable.
     * @param {string} machineId
     */
    refresh(machineId) {
      const going = reads.get(machineId);
      if (going) return going;
      const read = readHost(machineId).finally(() => {
        if (reads.get(machineId) === read) reads.delete(machineId);
      });
      reads.set(machineId, read);
      return read;
    },
    /** Whether the Host speaks what a card needs ("Update <machine>" when not). @param {string} machineId */
    supportsCards: (machineId) => sessions.get(machineId)?.supportsCards() ?? false,
    /**
     * One tap: a retry of the same choice reuses its key, so the Host takes it once; another choice is another request, or the Host would answer it with what it did for the first. The Host's reply or refusal settles the card.
     * @param {string} machineId @param {string} machineName @param {string} cardId @param {string} optionId
     * @param {(error: any, machine: string, optionId: string) => CardState} failure
     * @param {(kind: 'allow' | 'deny' | 'other') => CardState} answered
     * @param {object} [form] a question's answer, `{ action, content }`, sent instead of an option
     */
    async answer(machineId, machineName, cardId, optionId, failure, answered, form) {
      const shown = cards.list().find((c) => c.id === cardId);
      const h = hosts[machineId];
      if (!shown || !h) return;
      const choice = JSON.stringify([optionId, form ?? null]);
      let tap = taps.get(cardId);
      if (tap?.choice !== choice) taps.set(cardId, (tap = { choice, key: mintKey(prim) }));
      cards.sending(cardId, optionId);
      try {
        const s = await opened(machineId).catch((error) => {
          // nothing was asked of the Host: the card waits on, unless the machine removed this phone
          if (error?.details?.linkRemoved === true) throw error;
          throw Object.assign(new Error(error?.message), { code: 'unreachable' });
        });
        await s.answer({
          chatId: shown.card.chatId,
          epoch: shown.card.epoch,
          requestId: shown.card.requestId,
          ...(form ? { form } : { optionId }),
          key: tap.key,
        });
        const kind = shown.card.options.find((o) => o.optionId === optionId)?.kind ?? 'other';
        cards.settle(cardId, answered(kind));
        taps.delete(cardId);
      } catch (error) {
        const state = failure(error, machineName, optionId);
        // a closed card is settled for good; one that could not be reached keeps its key for the retry
        if (state.kind === 'closed') taps.delete(cardId);
        cards.settle(cardId, state);
      }
    },
    /**
     * Reads every enrolled Host's waiting cards every `ms` while a screen that shows them is open, so a card another client answered turns to its
     * receipt within that time. Several screens may watch: the shortest wish rules. A Host that did not answer is tried again after a pause,
     * and a read still on its way is never doubled. Returns the stop.
     * @param {number} ms
     */
    watch(ms) {
      const mine = { ms };
      watchers.add(mine);
      retime();
      report();
      return () => {
        watchers.delete(mine);
        retime();
        report();
      };
    },
    /** What decides whether a session is in use changed (a chat began or stopped being followed through one). */
    holdsChanged: () => report(),
    /** The lane's socket was lost (`why`): every session on it ends, and the lane goes on dialling by itself, so the next use finds it up. @param {string} why */
    laneLost: (why) => live.end(why),
    /** The lane was let go of because nothing used it: the sessions left on it end without telling the chats (none follows through them). */
    laneIdle: () => live.end(REPLACED),
    /** Every session ends and the lane is let go of (sign-out, `why`); nothing is queued. */
    background: (why = 'The app went to the background.') => live.letGo(why),
  };
  return api;
}
