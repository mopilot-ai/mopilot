// Phone runtime composition: account, pairing, relay, encrypted session, and request ownership.
import { phonePrimitives } from './platform/crypto';
import { createPhoneVault } from '../../shared/remote/phoneVault.mjs';
import { createPhoneAuth } from '../../shared/remote/phoneAuth.mjs';
import { createPhonePairing } from '../../shared/remote/phonePairing.mjs';
import { createInboxGuard, frameSize } from './inboxGuard';
import { createInboxQueue } from './inboxQueue';
import { createLinkClock } from './linkClock';
import { createPhoneRelay } from '../../shared/remote/phoneRelay.mjs';
import type { createPhoneSession } from '../../shared/remote/phoneSession.mjs';
import { pairView } from './computerName';
import * as accountApi from './platform/auth';
import { signedInToken } from './accountToken';
import { onForeground } from './platform/lifecycle';
import { openPhoneSocket } from './platform/socket';

import { requestId } from './platform/requestId';
import { createUnpairing } from './removeComputer';
import { createRelayRouting } from './relayRouting';
import { errorLine, refusalIn, removedLine } from './relayRefused';
import { presenceAcrossConnect } from './presence';
import { createSendIdLearner } from './remote/sendIdLearner';
import { createComputerHello } from './remote/computerHello';
import { createMessageIdentity } from './remote/messageIdentity';
import { dropQueuedPair, queuePhoneSend, queuedDelivery } from './queuedDelivery';
import { keptFiles } from './keptFiles';
import { createOutboxStore } from './outboxStore';
import { createOutbox, sendActions, sendLost } from './outbox';
import { trackResuming } from './resumeTracking';
import { pairRemembering } from './pairRemembering';
import { phoneSnapshot, snapshotUpdates, type MobileState } from './snapshot';
import type { MobileRuntime } from './contracts';
import type { RemoteMessage } from '../../shared/remote/transport.mjs';
import { PRODUCTION } from './endpoints';
import { type DirectHosts } from './remote/directHosts';
import type { HostChatFlag } from './remote/hostChatFlag';
import { relayTokenMethods } from './runtimePush';
import { marked } from './startSteps';
import type { RuntimeContext } from './runtimeContext';
import { createChannels } from './runtimeChannels';
import { createDrain } from './runtimeDrain';
import { createConnection } from './runtimeConnect';
import { createAccountFlow } from './runtimeAccount';
import { createPairingFlow } from './runtimePairing';
import { createRequests } from './runtimeRequest';

export function createMobileRuntime(
  relayUrl: string = PRODUCTION.relayUrl,
  plainRelay = false,
  hostChat?: Omit<HostChatFlag, 'setOverride'>,
): MobileRuntime {
  let state: MobileState = {
    phase: 'loading',
    generation: 0,
    user: null,
    pairs: [],
    selectedPair: null,
    safetyNumber: null,
    pendingPair: false,
    error: null,
    presence: {},
    reconnect: null,
    outbox: [],
  };
  const listeners = new Set<() => void>(),
    events = new Set<(event: RemoteMessage) => void>();
  const prim = phonePrimitives();
  const nativeIds = createMessageIdentity(prim.sha256, () => state.selectedPair);
  let vault: ReturnType<typeof createPhoneVault>,
    auth: ReturnType<typeof createPhoneAuth>,
    pairing: ReturnType<typeof createPhonePairing>,
    session: ReturnType<typeof createPhoneSession> | null = null;
  let generation = 0;
  let direct: DirectHosts | null = null;
  const channels = new Map<string, ReturnType<typeof createPhoneSession>>();
  const guard = createInboxGuard(); // sized to the relay's 5000 frames per pair
  const inbox = createInboxQueue<{ frame: { pair: string; ctr: number }; owner: number }>();
  let processing: object | null = null;
  let routing = false;
  let started: Promise<void> | null = null;
  /** The pairing in progress: its expiry timer, its task, the owner of its pending record and a cleanup after it. */
  const pairScope: RuntimeContext['pairScope'] = { timer: null, task: null, owner: null, cleanup: null, leftover: null, taking: null };
  let stopForeground: (() => void) | null = null;
  const updates = snapshotUpdates(() => {
    for (const fn of listeners) fn();
  });
  const publish = (patch: Partial<MobileState>) => {
    state = { ...state, ...patch };
    updates.changed();
  };
  const fail = (error: unknown) => publish({ phase: 'error', error: errorLine(error), refusal: refusalIn(error), resuming: false });
  /** Current and last-known support for accepting a repeated send just once. */
  const sendIds = new Map<string, boolean>();
  const lastSendIds = new Map<string, boolean>();
  const learnSendIds = createSendIdLearner({
    request: (method, params, pair) => runtime.request(method, params, pair),
    generation: () => generation,
    sendIds,
    lastSendIds,
  });
  const outbox = createOutbox({
    online: (pairId) => outboxStore.restored() && connection.there(pairId),
    ready: learnSendIds,
    idempotent: (pairId) => lastSendIds.get(pairId) === true,
    send: queuedDelivery({
      generation: () => generation,
      request: (method, params, pair) => runtime.request(method, params, pair),
      supportsImages: nativeIds.supports,
      sendIds,
      readyToSend: () => outboxStore.readyToSend(),
    }),
    lost: sendLost,
    newId: () => requestId(prim.randomBytes),
    identity: (item, id) => nativeIds.id('chat.send', item.chatId, id, item.pairId),
    now: Date.now,
    onChange: (items) => {
      publish({ outbox: items });
      outboxStore.persist(items);
      connection.listen();
    },
  });
  const observeHello = createComputerHello(nativeIds, () => ({ generation, vault, updatePairs }));
  const outboxStore = createOutboxStore({
    vault: () => vault,
    user: () => state.user?.id,
    pairIds: () => state.pairs.map((pair) => pair.pairId),
    items: () => state.outbox,
    restore: (items) => outbox.restore(items),
    clear: () => outbox.clear(),
    files: keptFiles,
  });
  /** Sends what waits for a computer that is there, and writes what an earlier save could not. */
  function flushWhenRestored(pairId: string) {
    void outbox.flush(pairId);
    if (outboxStore.dirty()) outboxStore.persist(state.outbox);
  }
  const rememberPair = pairRemembering(() => vault);
  /** At start: connect to the computer used last, by itself and at once, beside reading back what was typed before. A tap, a pairing or any other connection made meanwhile wins. */
  async function resumeFromVault(owner: number, first?: () => Promise<unknown>) {
    const kept = first?.();
    const choices = connection.choices();
    try {
      const pairId = await vault.getLastPair().catch(() => null);
      if (!pairId || owner !== generation || state.phase !== 'ready' || state.pendingPair || state.selectedPair) return;
      // a computer chosen meanwhile may still be on its way in
      if (choices !== connection.choices()) return;
      if (!state.pairs.some((pair) => pair.pairId === pairId)) return rememberPair(null);
      await connection.select(marked('connect-start')(pairId)).catch(() => undefined);
    } finally {
      await kept; // counted with the connect, so the flag ends even when it fails after the sign-in moved on
      // each goes to its own computer, as far as that one is there
      for (const pairId of new Set(state.outbox.map((item) => item.pairId))) flushWhenRestored(pairId);
    }
  }
  const resumeLastPair = trackResuming((resuming) => state.resuming !== resuming && publish({ resuming }), resumeFromVault);
  /** A pairing is over and brought no new computer: the phone goes on with the one it had. */
  function backToLast(owner: number) {
    publish({ phase: 'ready', error: null, resuming: true });
    return resumeLastPair(owner);
  }
  const incoming = createRelayRouting({
    channels,
    selectedPair: () => state.selectedPair,
    generation: () => generation,
    refreshPairs: updatePairs,
    reconciliationError: fail,
    pairingSettled: (owner) => void backToLast(owner),
    removed: (pair) => removed(pair),
    broken: (error) => (disconnect(), publish({ phase: 'error', error })),
    probe: () => runtime.request('machine.hello', {}),
    there: (pair) => connection.there(pair),
    presence: (pair, presenceState, at) => connection.presence(pair, presenceState, at),
  });
  /** The computer removed this phone: it goes from the list with a word why and what to do, not silently. */
  function removed(pair: string) {
    dropQueuedPair(outbox, pair);
    const name = state.pairs.find((p) => p.pairId === pair)?.name;
    const owner = generation;
    void unpairing
      .forget(pair)
      .then(() => {
        if (owner !== generation) return;
        // no computer on screen: what Home offers next (another one, or pairing) is for a ready phone, not a failed one
        const idle = !state.selectedPair && !!state.user;
        publish({ error: removedLine(name), refusal: null, ...(idle && { phase: 'ready' as const }) });
      })
      .catch(fail);
  }
  const unpairing = createUnpairing({
    blocked: () =>
      pairScope.cleanup !== null || pairing.status() !== 'idle' || state.pendingPair ? 'Finish or cancel pairing first' : null,
    hasPair: async (id) => !!(await vault.getPair(id)),
    signedIn: () => !!state.user,
    generation: () => generation,
    selectedPair: () => state.selectedPair,
    relayRemove: (id) => connection.withLink('unpair', () => relay.remove(id)),
    closeChannel: (id) => {
      channels.get(id)?.close();
      channels.delete(id);
    },
    removePair: (id) => vault.removePair(id),
    showPairs: (owner) => updatePairs(owner),
    disconnect: () => (disconnect(), connection.listen()),
    publishError: (error) => publish({ error }),
  });
  let oldestHeld: number | null = null;
  let waited = '';
  /** The link asks sooner whether the relay is still there while something waits on it. */
  function noteWaiting() {
    const on = oldestHeld !== null || requests.open() > 0;
    const next = `${on}:${oldestHeld ?? 0}`;
    if (next === waited) return;
    waited = next;
    connection.waiting(on, oldestHeld ?? 0);
  }
  const now = createLinkClock(() => performance.now(), Date.now);
  const relay = createPhoneRelay({
    open: openPhoneSocket,
    now,
    onFrame: (frame: { pair: string; ctr: number }) => {
      const admission = guard.admit(inbox.length, frame.ctr, () => relay.acker.enabled(), frameSize(frame));
      if (admission === 'lost') {
        disconnect();
        fail(new Error('Relay inbox overflow'));
      }
      if (admission !== 'keep') return;
      inbox.push({ frame, owner: generation });
      void drain();
    },
    onEvent: incoming.event,
    onHeard: (kind) => connection.heard(kind === 'event'),
    onIncoming: (bytes) => connection.incoming(bytes),
    onHeld: (oldest) => {
      oldestHeld = oldest;
      noteWaiting();
    },
    onAcked: (bytes, ms) => connection.acked(bytes, ms),
    onClose: (refusal, code) => connection.closed(refusal, code),
  });
  /** The screens let go of the computer they were about: what was asked of it is refused, and the next one starts over. */
  function leave() {
    session = null;
    connection.unselect();
    publish({ generation: state.generation + 1, selectedPair: null, reconnect: null, refusal: null, catchingUp: false, calm: undefined });
    requests.leave();
  }
  /** The one place that ends what is bound to the sign-in and its pairs: signing in or out, a pairing, a removed computer, counters that cannot go on. A lost socket never comes here. */
  function disconnect() {
    updates.batch(() => {
      sendIds.clear();
      if (pairing && pairing.status() !== 'idle' && pairing.status() !== 'committing') pairing.cancel();
      generation++;
      incoming.reset();
      if (pairScope.timer) clearTimeout(pairScope.timer);
      pairScope.timer = null;
      for (const channel of channels.values()) channel.close();
      channels.clear();
      routing = false;
      inbox.clear();
      guard.clear();
      processing = null;
      leave();
      requests.end();
      connection.end();
      relay.close();
      publish({ phase: state.user ? 'offline' : 'signedOut' });
    });
  }
  async function updatePairs(owner = generation) {
    const [pairs, pending] = await Promise.all([vault.pairs(), vault.getPending()]);
    if (owner !== generation) return;
    const own = !!pending && pending.owner === pairScope.owner;
    pairScope.leftover = own ? null : pending;
    publish({ pairs: pairs.map(pairView), pendingPair: own });
    connection.listen();
  }
  let announced = 0;
  /** What the connection shows, told to the screens only when it differs from what they have. */
  const show: RuntimeContext['show'] = ({ status, ...patch }) => {
    const { announce, ...calm } = status;
    const spoken = announce === null ? (state.calm?.announce ?? null) : { text: announce, n: ++announced };
    const next: Partial<MobileState> = { ...patch, calm: { ...calm, announce: spoken } };
    if (patch.phase === 'online') next.resuming = false;
    const same = (Object.keys(next) as (keyof MobileState)[]).every((key) => JSON.stringify(state[key]) === JSON.stringify(next[key]));
    if (!same) publish(next);
  };
  /** What the split modules share with this closure; each field reads or writes the variable above, so no module holds a stale copy. */
  const ctx: RuntimeContext = {
    removed,
    relayUrl,
    plainRelay,
    hostChat,
    prim,
    now,
    pairScope,
    channels,
    events,
    inbox,
    guard,
    incoming,
    relay,
    outbox,
    outboxStore,
    connectPresence: presenceAcrossConnect(),
    sendIds,
    resumeLastPair,
    backToLast,
    observeHello,
    publish,
    batch: updates.batch,
    show,
    fail,
    disconnect,
    leave,
    updatePairs,
    rememberPair,
    flushWhenRestored,
    addChannel: (pairId, owner) => addChannel(pairId, owner),
    prepareChannels: (owner) => prepareChannels(owner),
    drain: () => drain(),
    get connection() {
      return connection;
    },
    get requests() {
      return requests;
    },
    get state() {
      return state;
    },
    get generation() {
      return generation;
    },
    get runtime() {
      return runtime;
    },
    get vault() {
      return vault;
    },
    set vault(value) {
      vault = value;
    },
    get auth() {
      return auth;
    },
    set auth(value) {
      auth = value;
    },
    get pairing() {
      return pairing;
    },
    set pairing(value) {
      pairing = value;
    },
    get direct() {
      return direct;
    },
    set direct(value) {
      direct = value;
    },
    get session() {
      return session;
    },
    set session(value) {
      session = value;
    },
    get processing() {
      return processing;
    },
    set processing(value) {
      processing = value;
    },
    get routing() {
      return routing;
    },
    set routing(value) {
      routing = value;
    },
    get started() {
      return started;
    },
    set started(value) {
      started = value;
    },
  };
  const connection = createConnection(ctx);
  const requests = createRequests(ctx, noteWaiting);
  const { addChannel, prepareChannels } = createChannels(ctx);
  const drain = createDrain(ctx);
  const account = createAccountFlow(ctx);
  const pairingFlow = createPairingFlow(ctx);
  const runtime: MobileRuntime = {
    snapshot: () => phoneSnapshot(state, pairing?.status(), !!processing),
    subscribe(fn) {
      listeners.add(fn);
      if (!stopForeground)
        stopForeground = onForeground(
          (awayMs) => (connection.returned(awayMs), direct?.returned(awayMs), void direct?.probe()),
          0,
          (net) => (connection.network(net), direct?.network(net)),
          () => (connection.left(), direct?.left()),
        );
      return () => {
        listeners.delete(fn);
        if (!listeners.size) {
          stopForeground?.();
          stopForeground = null;
        }
      };
    },
    onEvent(fn) {
      events.add(fn);
      return () => void events.delete(fn);
    },
    ...account,
    features: async () => (auth ? accountApi.accountFeatures(await auth.token()) : null),
    momoEntitlement: async (hostId) => accountApi.momoEntitlement(await signedInToken(auth), hostId),
    deleteAccount: async (confirm) => void (await accountApi.deleteAccount(await signedInToken(auth), confirm)),
    ...pairingFlow,
    async unpair(pairId) {
      if (started !== null) await started;
      if (!vault) throw new Error('Secure storage unavailable');
      await unpairing.unpair(pairId);
      if (!(await vault.getPair(pairId))) dropQueuedPair(outbox, pairId);
    },
    connect: connection.connect,
    reconnect: connection.reconnect,
    disconnect() {
      // leaving on purpose: the next start does not connect by itself
      rememberPair(null);
      disconnect();
    },
    messageIdentity: nativeIds.id,
    send: queuePhoneSend({
      pair: () => state.selectedPair,
      snapshot: () => state,
      outbox,
      supportsImages: nativeIds.supports,
      lastSendIds,
      persist: outboxStore.persist,
    }),
    ...sendActions(outbox),
    ...relayTokenMethods(relay, (task) => connection.withLink('tokens', task)),
    get direct() {
      return direct;
    },
    request: requests.request,
  };
  return runtime;
}
