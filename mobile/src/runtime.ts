// Phone runtime composition: account, pairing, relay, encrypted session, and request ownership.
import { phonePrimitives } from './platform/crypto';
import { requestError } from './remote/requestError';
import { createPhoneVault } from '../../shared/remote/phoneVault.mjs';
import { createPhoneAuth } from '../../shared/remote/phoneAuth.mjs';
import { createPhonePairing } from '../../shared/remote/phonePairing.mjs';
import { createInboxGuard, frameSize } from './inboxGuard';
import { createInboxQueue } from './inboxQueue';
import { perf } from './perfLog';
import { catchUpHandler, createCatchUp, createReturnReopen } from './inboxCatchUp';
import { createRelayLiveness, pingRelay } from './relayLiveness';
import { createRelayRefresh } from './relayRefresh';
import { createRelayReopen } from './relayReopen';
import { createPhoneRelay } from '../../shared/remote/phoneRelay.mjs';
import { createPhoneSession } from '../../shared/remote/phoneSession.mjs';
import { cleanupTarget, removePending } from '../../shared/remote/phoneCleanup.mjs';
import { pairView } from './computerName';
import * as accountApi from './platform/auth';
import { signedInToken } from './accountToken';
import { openVaultStorage } from './platform/vault';
import { onForeground } from './platform/lifecycle';
import { openPhoneSocket } from './platform/socket';

/** Frames opened between two saves of the receive counters (and so between two acknowledgements) while a backlog drains. */
const FLUSH_EVERY = 128;
import { requestId } from './platform/requestId';
import { createUnpairing } from './removeComputer';
import { createRelayRouting, isSealedReply } from './relayRouting';
import { ConnectionCancelled, createReconnector, isTransient, NotJoined, Unreachable, type ReconnectOutcome } from './reconnect';
import { closedBy, errorLine, outcomeOf, refusalIn, refusedWait, type RelayRefusal } from './relayRefused';
import { joinedPeer, presenceAcrossConnect } from './presence';
import { reconnectTiming } from './platform/reconnectTiming';
import { createSendIdLearner } from './remote/sendIdLearner';
import { createComputerHello } from './remote/computerHello';
import { createMessageIdentity } from './remote/messageIdentity';
import { dropQueuedPair, queuePhoneSend, queuedDelivery } from './queuedDelivery';
import { createOutboxStore } from './outboxStore';
import { createOutbox, sendActions, sendLost } from './outbox';
import { trackResuming } from './resumeTracking';
import { pairRemembering } from './pairRemembering';
import { phoneSnapshot, snapshotUpdates, type MobileState } from './snapshot';
import type { MobileRuntime } from './contracts';
import type { RemoteMessage } from '../../shared/remote/transport.mjs';
import { PRODUCTION } from './endpoints';
import { createDirectHosts, type DirectHosts } from './remote/directHosts';
import type { HostChatFlag } from './remote/hostChatFlag';
import { relayTokenMethods } from './runtimePush';
import { marked, restoreAccount } from './startSteps';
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
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  const prim = phonePrimitives();
  const nativeIds = createMessageIdentity(prim.sha256, () => state.selectedPair ?? reconnector.pair());
  let vault: ReturnType<typeof createPhoneVault>,
    auth: ReturnType<typeof createPhoneAuth>,
    pairing: ReturnType<typeof createPhonePairing>,
    session: ReturnType<typeof createPhoneSession> | null = null;
  let generation = 0;
  let direct: DirectHosts | null = null;
  const channels = new Map<string, ReturnType<typeof createPhoneSession>>();
  const guard = createInboxGuard(); // sized to the relay's 5000 frames per pair
  const idle = () => !inbox.length && !processing;
  const retryOverflow = () => guard.tripped() && idle();
  const catchUp = createCatchUp(
    { delayMs: guard.delayMs, retryOverflow },
    (o) => reopen.reopen(o),
    connectionLost,
    () => generation,
  );
  const comeBack = createReturnReopen(
    (owner) => liveness.foreground(owner),
    () => state.phase === 'online' && !reconnector.pair(),
    idle,
    () => generation,
  );
  let heardAt = Date.now();
  const liveness = createRelayLiveness({
    probe: () => pingRelay((m) => relay.request(m)),
    dead: (owner) => void catchUp(owner),
    generation: () => generation,
    quietFor: () => Date.now() - heardAt,
    heard: () => (heardAt = Date.now()),
  });
  const refresh = createRelayRefresh({
    token: (force) => auth.relayToken(force),
    authenticate: (token) => relay.authenticate(token),
    expiresAt: () => auth.relayExpiresAt(),
    generation: () => generation,
    lost: (error) => lose(error),
  });
  const reopen = createRelayReopen({
    pair: () => (state.phase === 'online' && !reconnector.pair() ? state.selectedPair : null),
    generation: () => generation,
    connect: (owner) => ensureRelay(owner),
    begin: () => connectPresence.begin(),
    hello: (h, pair) => (publish({ presence: connectPresence.hello(state.presence, h, Date.now()) }), state.presence[pair]?.state),
    flush: (pair) => void outbox.flush(pair),
  });
  const inbox = createInboxQueue<{ frame: { pair: string; ctr: number }; owner: number }>();
  let processing: object | null = null;
  let routing = false;
  let started: Promise<void> | null = null;
  let pairTimer: ReturnType<typeof setTimeout> | null = null;
  let pairTask: Promise<unknown> | null = null;
  let ownPairOwner: string | null = null;
  let cleanupTask: Promise<void> | null = null;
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
  const connectPresence = presenceAcrossConnect();
  const lastSendIds = new Map<string, boolean>();
  const learnSendIds = createSendIdLearner({
    request: (method, params) => runtime.request(method, params),
    generation: () => generation,
    sendIds,
    lastSendIds,
  });
  const outbox = createOutbox({
    online: (pairId) => state.phase === 'online' && state.selectedPair === pairId && !!session,
    ready: learnSendIds,
    idempotent: (pairId) => lastSendIds.get(pairId) === true,
    send: queuedDelivery({
      current: () => state,
      request: (method, params) => runtime.request(method, params),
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
    },
  });
  const observeHello = createComputerHello(nativeIds, () => ({ ...state, generation, vault, updatePairs }));
  const outboxStore = createOutboxStore({
    vault: () => vault,
    user: () => state.user?.id,
    pairIds: () => state.pairs.map((pair) => pair.pairId),
    items: () => state.outbox,
    restore: (items) => outbox.restore(items),
    clear: () => outbox.clear(),
  });
  const rememberPair = pairRemembering(() => vault);
  /** At start: connect to the computer used last, by itself and at once, then with the usual backoff if it is away. A tap, a pairing or any other connection made meanwhile wins. */
  async function resumeFromVault(owner: number, first?: () => Promise<unknown>) {
    if (first) await first(); // counted with the connect, so the flag ends even when it fails after the sign-in moved on
    let pairId: string | null = null;
    try {
      pairId = await vault.getLastPair();
    } catch {
      return;
    }
    if (!pairId || owner !== generation || state.phase !== 'ready' || state.pendingPair || reconnector.pair()) return;
    if (!state.pairs.some((pair) => pair.pairId === pairId)) return rememberPair(null);
    reconnector.start(marked('connect-start')(pairId), 0);
  }
  const resumeLastPair = trackResuming((resuming) => state.resuming !== resuming && publish({ resuming }), resumeFromVault);
  const incoming = createRelayRouting({
    channels,
    selectedPair: () => state.selectedPair,
    // an unreadable frame from the computer being connected ends that connection visibly
    connecting: () => reconnector.pair(),
    generation: () => generation,
    refreshPairs: updatePairs,
    reconciliationError: fail,
    pairingSettled: (owner) => void (publish({ phase: 'ready', error: null, resuming: true }), resumeLastPair(owner)),
    removed: (pair) => {
      dropQueuedPair(outbox, pair);
      void unpairing.forget(pair).catch(fail);
    },
    interrupt: (error, phase) => linkDown({ phase, error }, phase === 'offline' ? state.selectedPair : null, phase === 'offline'),
    probe: () => runtime.request('machine.hello', {}),
    presence: (pair, presenceState, at) => {
      publish({ presence: connectPresence.event(state.presence, pair, presenceState, at, Date.now()) });
      // the computer being waited for came back: try now rather than at the end of the backoff
      if (presenceState === 'online' && reconnector.pair() === pair) reconnector.nudge();
    },
  });
  const reconnector = createReconnector({
    attempt: (pairId) => autoConnect(pairId),
    timing: reconnectTiming,
    onChange: (reconnect) => publish({ reconnect }),
  });
  const unpairing = createUnpairing({
    blocked: () => (cleanupTask || pairing.status() !== 'idle' || state.pendingPair ? 'Finish or cancel pairing first' : null),
    hasPair: async (id) => !!(await vault.getPair(id)),
    signedIn: () => !!state.user,
    generation: () => generation,
    // a computer being waited for is the one a removal is about
    selectedPair: () => state.selectedPair ?? reconnector.pair(),
    reaching: () => reconnector.pair(),
    relayConnected: () => relay.connected(),
    connectRelay: (owner) => ensureRelay(owner),
    relayRemove: (id) => relay.remove(id),
    closeChannel: (id) => {
      channels.get(id)?.close();
      channels.delete(id);
    },
    removePair: (id) => vault.removePair(id),
    showPairs: (owner) => updatePairs(owner),
    disconnect: () => disconnect(),
    publishError: (error) => publish({ error }),
  });
  const relay = createPhoneRelay({
    open: openPhoneSocket,
    onFrame: (frame: { pair: string; ctr: number }) => {
      const admission = guard.admit(inbox.length, frame.ctr, () => relay.acker.enabled(), frameSize(frame));
      if (admission === 'lost') {
        disconnect();
        fail(new Error('Relay inbox overflow'));
      }
      if (admission !== 'keep') return;
      heardAt = Date.now();
      inbox.push({ frame, owner: generation });
      void drain();
    },
    onEvent: incoming.event,
    onHeard: () => (heardAt = Date.now()),
    onClose: (refusal?: RelayRefusal | null) =>
      !refusal && reopen.quietClose() ? void catchUp(generation) : connectionLost(...closedBy(refusal)),
  });
  function connectionLost(error: string, delayMs?: number, refusal: RelayRefusal | null = null) {
    linkDown({ phase: 'offline', error, refusal }, state.selectedPair ?? reconnector.pair(), false, delayMs);
  }
  function linkDown(patch: Partial<MobileState>, pair: string | null, keepRelay: boolean, delayMs?: number) {
    // An intermediate offline snapshot without the reconnect target would pop the open chat.
    updates.batch(() => {
      teardown(keepRelay);
      publish(patch);
      if (pair) reconnector.start(pair, delayMs);
    });
  }
  function disconnect() {
    reconnector.stop();
    teardown();
    publish({ refusal: null });
  }
  /** Drops the connection to the computer; `keepRelay` leaves the relay socket open so the computer's return (a presence event) reaches a phone waiting for it. */
  function teardown(keepRelay = false) {
    sendIds.clear();
    if (pairing && pairing.status() !== 'idle' && pairing.status() !== 'committing') pairing.cancel();
    generation++;
    liveness.stop();
    incoming.reset();
    if (pairTimer) clearTimeout(pairTimer);
    pairTimer = null;
    refresh.stop();
    for (const channel of channels.values()) channel.close();
    channels.clear();
    session = null;
    routing = false;
    inbox.clear();
    guard.reset();
    processing = null;
    if (!keepRelay) relay.close();
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Connection closed'));
    }
    pending.clear();
    publish({ generation, selectedPair: null, catchingUp: false, phase: state.user ? 'offline' : 'signedOut' });
  }
  async function updatePairs(owner = generation) {
    const [pairs, pendingPair] = await Promise.all([vault.pairs(), vault.getPending()]);
    if (owner === generation)
      publish({
        pairs: pairs.map(pairView),
        pendingPair: !!pendingPair,
      });
  }
  function addChannel(pairId: string, owner: number) {
    const channel = createPhoneSession({
      prim,
      vault,
      pairId,
      send: (frame) => relay.send(frame).then(() => undefined),
      acker: relay.acker,
      batchAcks: true,
      onCatchUp: catchUpHandler(() => owner === generation && state.selectedPair === pairId, publish, connectionLost),
      onMalformed: ({ inReplyTo }) => {
        const item = inReplyTo ? pending.get(inReplyTo) : undefined;
        if (!item || owner !== generation) return;
        clearTimeout(item.timer);
        pending.delete(inReplyTo!);
        item.reject(requestError({ code: 'reply_unreadable', message: 'The computer sent a reply this phone could not read' }));
      },
      onMessage: (message) => {
        if (owner !== generation || state.selectedPair !== pairId) return;
        if (message.kind === 'reply') {
          const item = pending.get(message.inReplyTo);
          if (item) {
            clearTimeout(item.timer);
            pending.delete(message.inReplyTo);
            void (message.ok ? item.resolve(message.result) : item.reject(requestError(message.error)));
          }
        } else if (message.kind === 'event') {
          if (message.ev === 'pair.resync') void incoming.resync(pairId);
          else if (message.ev === 'live.missed') connectionLost('Catching up with your computer…', 0); // events skipped while the computer thought this phone away: read again
          for (const fn of events) fn(message);
        }
      },
    });
    channels.set(pairId, channel);
    return channel;
  }
  async function prepareChannels(owner: number) {
    const pairs = await vault.pairs();
    if (owner !== generation) throw new ConnectionCancelled();
    for (const pair of pairs) {
      if (pair.relay === relayUrl) addChannel(pair.pairId, owner);
    }
    routing = true;
    void drain();
  }
  async function drain() {
    if (processing || !routing) return;
    const processOwner = {};
    processing = processOwner;
    const drainOwner = generation;
    let justPaired: string | null = null;
    let unsaved = 0;
    try {
      do {
        // frames that came while the counters were being saved are taken in the next round: this drain still owns the queue
        unsaved = 0;
        while (drainOwner === generation && inbox.length && routing) {
          const { frame, owner } = inbox.shift()!;
          if (frame.ctr === 0) {
            if (pairing.status() === 'idle') continue;
            if (!isSealedReply(frame)) continue;
            let paired;
            try {
              paired = await pairing.finish(frame);
            } catch (error) {
              if (
                error instanceof SyntaxError ||
                (error instanceof Error && ['invalid pairing reply', 'invalid pairing data', 'no pending pairing'].includes(error.message))
              )
                continue;
              if (owner !== generation) {
                await incoming.failed(owner, error);
                continue;
              }
              throw error;
            }
            await incoming.committed(owner);
            if (owner !== generation) continue;
            incoming.reset();
            if (pairTimer) clearTimeout(pairTimer);
            pairTimer = null;
            addChannel(paired.pairId, owner);
            publish({ phase: 'ready', safetyNumber: null, error: null });
            justPaired = paired.pairId;
          } else {
            await incoming.receive(frame);
            // the counters of the frames opened so far are saved, and only then acknowledged, once per batch
            if (++unsaved % FLUSH_EVERY === 0) await incoming.flush();
          }
        }
        if (unsaved % FLUSH_EVERY) await incoming.flush();
      } while (drainOwner === generation && inbox.length && routing);
    } catch (error) {
      if (drainOwner === generation) {
        disconnect();
        fail(error);
      }
    } finally {
      if (processing === processOwner) processing = null;
    }
    const current = drainOwner === generation;
    if (current && retryOverflow())
      void catchUp(drainOwner); // the rest comes again, on a fresh socket, unseen
    else if (current && idle()) comeBack.drained(drainOwner);
    if (justPaired && current) reconnector.start(justPaired, 0); // just paired in order to use it: it connects by the path a cold start takes
  }
  async function ensureRelay(owner: number) {
    const token = await auth.relayToken();
    if (owner !== generation) throw new ConnectionCancelled();
    guard.reset(); // a new socket starts with an empty inbox
    const hello = await relay.connect(relayUrl, token);
    heardAt = Date.now();
    if (owner !== generation) throw new ConnectionCancelled();
    refresh.schedule(owner);
    return hello;
  }
  /** The connection failed: a computer or network that is away is waited for, anything else ends it visibly. */
  function lose(error: unknown) {
    const pair = state.selectedPair;
    if (pair && isTransient(error)) linkDown({ phase: 'offline', error: (error as Error).message }, pair, false);
    else disconnect(), fail(error);
  }
  /** Opens the pair for a user's tap (a miss starts the wait to reconnect) or for the reconnector (a miss is its outcome). */
  async function open(pairId: string, auto: boolean) {
    teardown();
    const owner = generation;
    try {
      if (!(await vault.getPair(pairId))) throw new Error('Unknown pair');
      await prepareChannels(owner);
      connectPresence.begin();
      const hello = await ensureRelay(owner).then(marked('hello'));
      if (owner !== generation) throw new ConnectionCancelled();
      publish({ presence: connectPresence.hello(state.presence, hello, Date.now()) });
      const peer = joinedPeer(hello, pairId);
      // a pair the relay does not list as joined will not come back by waiting; a listed pair whose computer is away will
      if (!peer) throw new NotJoined('Computer is offline');
      if (state.presence[pairId]?.state !== 'online') throw new Unreachable('Computer is offline');
      session = channels.get(pairId) ?? null;
      if (!session) throw new Error('Pair relay does not match');
      publish({ selectedPair: pairId, phase: 'online', error: null, refusal: null });
      liveness.start(owner);
      rememberPair(pairId);
      if (!auto) reconnector.stop();
      void outbox.flush(pairId);
      if (outboxStore.dirty()) outboxStore.persist(state.outbox);
    } catch (error) {
      if (owner === generation) {
        // the relay answered and the computer is not there: keep listening on it for the computer's return
        teardown(error instanceof Unreachable);
        if (error instanceof Unreachable) liveness.start(generation); // a relay socket kept for the computer's return is checked too
        if (isTransient(error)) {
          publish({ phase: 'offline', error: (error as Error).message, refusal: refusalIn(error) });
          if (!auto) reconnector.start(pairId, refusedWait(refusalIn(error)));
        } else {
          if (!auto) reconnector.stop();
          // a computer the relay no longer lists will not be there at the next launch either
          else if (error instanceof NotJoined) rememberPair(null);
          fail(error);
        }
      }
      throw error;
    }
  }
  const autoConnect = (pairId: string): Promise<ReconnectOutcome> => open(pairId, true).then(() => 'connected', outcomeOf);
  const runtime: MobileRuntime = {
    snapshot: () => phoneSnapshot(state, pairing?.status(), !!processing),
    subscribe(fn) {
      listeners.add(fn);
      if (!stopForeground) stopForeground = onForeground(resumeConnection, 0, networkChanged);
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
    start() {
      if (started !== null) return started;
      const owner = generation;
      started = (async () => {
        try {
          const storage = await openVaultStorage().then(marked('vault-open'));
          vault = createPhoneVault({ prim, ...storage, note: (name, fields) => perf.note(name, fields) });
          auth = createPhoneAuth({ vault, refresh: accountApi.refresh, revoke: accountApi.revoke, relayToken: accountApi.relayToken });
          direct = createDirectHosts({
            prim,
            vault,
            auth,
            relayUrl,
            request: runtime.request,
            open: openPhoneSocket,
            deviceName: accountApi.thisPhoneName,
            hostChat,
          });
          void hostChat?.load().catch(() => undefined);
          pairing = createPhonePairing({
            prim,
            store: {
              ...vault,
              claimPending: (pending: Parameters<typeof vault.claimPending>[0]) => {
                ownPairOwner = pending.owner;
                return vault.claimPending(pending);
              },
            },
            relayUrl,
            plainRelay,
            transport: {
              join: async (_url, pair) => {
                const owner = generation;
                incoming.joining(pair);
                await prepareChannels(owner);
                await ensureRelay(owner);
                if (owner !== generation) throw new ConnectionCancelled();
                await relay.join(pair);
              },
              send: (frame) => relay.send(frame).then(() => undefined),
            },
          });
          if (owner !== generation) return;
          const account = await restoreAccount({ auth, direct, updatePairs: () => updatePairs(owner) });
          if (owner !== generation) return;
          publish({
            user: account?.user ? { id: account.user.id, name: account.user.name, email: account.user.email } : null,
            phase: account ? 'ready' : 'signedOut',
            error: null,
            resuming: !!account?.user,
          });
          // with no account there is nothing to read back, and what is typed from now on is kept
          if (account?.user) await resumeLastPair(owner, () => outboxStore.restore(account.user.id));
          else outboxStore.markRestored();
        } catch (error) {
          if (owner === generation) {
            started = null;
            fail(error);
          }
        }
      })();
      return started;
    },
    async signIn() {
      disconnect();
      outboxStore.forget();
      const owner = generation;
      try {
        if (started !== null) await started;
        if (owner !== generation || !auth) throw new Error('Sign-in cancelled');
        // a new sign-in starts with no computer chosen
        rememberPair(null);
        const installId = await vault.getInstallId();
        if (owner !== generation) throw new Error('Sign-in cancelled');
        const account = await accountApi.authorize(installId);
        if (owner !== generation) throw new Error('Sign-in cancelled');
        await auth.install(account);
        if (owner !== generation) throw new Error('Sign-in cancelled');
        await updatePairs();
        if (owner === generation)
          publish({ user: { id: account.user.id, name: account.user.name, email: account.user.email }, phase: 'ready', error: null });
      } catch (error) {
        if (owner === generation) {
          started = null;
          fail(error);
        }
        throw error;
      }
    },
    async signOut() {
      disconnect();
      outboxStore.forget();
      const owner = generation;
      if (started !== null) await started;
      if (owner !== generation) return;
      if (!auth) throw new Error('Secure storage unavailable');
      rememberPair(null);
      await auth.signOut();
      await direct?.afterSignOut();
      await updatePairs(owner);
      if (owner === generation) publish({ user: null, phase: 'signedOut', error: null });
    },
    features: async () => (auth ? accountApi.accountFeatures(await auth.token()) : null),
    momoEntitlement: async (hostId) => accountApi.momoEntitlement(await signedInToken(auth), hostId),
    deleteAccount: async (confirm) => void (await accountApi.deleteAccount(await signedInToken(auth), confirm)),
    async pair(qr, name) {
      if (cleanupTask) throw new Error('Pair cleanup is in progress');
      disconnect();
      ownPairOwner = null;
      const owner = generation;
      let attempt: Promise<{ pairId: string; safetyNumber: string }> | null = null;
      try {
        publish({ phase: 'pairing', error: null });
        attempt = pairing.begin(qr, name);
        pairTask = attempt;
        const result = await attempt;
        if (pairTask === attempt) pairTask = null;
        await updatePairs(owner);
        if (owner === generation && pairing.status() !== 'idle') {
          publish({ safetyNumber: result.safetyNumber });
          const expire = () => {
            if (owner !== generation) return;
            if (pairing.status() === 'committing') {
              pairTimer = setTimeout(expire, 1000);
              return;
            }
            disconnect();
            const retired = generation;
            void updatePairs(retired).then(
              () => {
                if (retired === generation) fail(new Error('Pairing timed out. Clean up before trying again.'));
              },
              (error) => {
                if (retired === generation) fail(error);
              },
            );
          };
          pairTimer = setTimeout(expire, 5 * 60 * 1000);
        }
      } catch (error) {
        if (pairTask === attempt) pairTask = null;
        await incoming.failed(owner, error);
        throw error;
      }
    },
    async cancelPairing() {
      if (cleanupTask) return cleanupTask;
      pairing.cancel();
      disconnect();
      const owner = generation;
      const settling = pairTask;
      const task = (async () => {
        try {
          const target = await cleanupTarget({
            getPending: vault.getPending,
            settling,
            localOwner: () => ownPairOwner,
            current: () => owner === generation,
          });
          const claim = target ? await vault.claimCleanup(target.owner, target.pairId) : null;
          if (owner !== generation) throw new Error('Pair cleanup cancelled');
          let note: string | null = null;
          if (claim) {
            note = await removePending({
              claim,
              relayUrl,
              prepare: () => prepareChannels(owner),
              connect: () => ensureRelay(owner),
              join: relay.join,
              remove: relay.remove,
              current: () => owner === generation,
            });
            if (owner !== generation) throw new Error('Pair cleanup cancelled');
            await vault.finishCleanup(claim.cleanupClaim);
            if (owner !== generation) throw new Error('Pair cleanup cancelled');
          }
          disconnect();
          const completedOwner = generation;
          await updatePairs(completedOwner);
          if (completedOwner === generation) publish({ safetyNumber: null, error: note });
        } catch (error) {
          if (owner === generation) {
            disconnect();
            const retired = generation;
            try {
              await updatePairs(retired);
            } catch (storageError) {
              if (retired === generation) fail(storageError);
              throw storageError;
            }
            if (retired === generation) fail(error);
          }
          throw error;
        }
      })();
      cleanupTask = task;
      try {
        await task;
      } finally {
        if (cleanupTask === task) cleanupTask = null;
      }
    },
    async unpair(pairId) {
      if (started !== null) await started;
      if (!vault) throw new Error('Secure storage unavailable');
      const waited = reconnector.pair();
      await unpairing.unpair(pairId);
      if (!(await vault.getPair(pairId))) dropQueuedPair(outbox, pairId);
      // removing another computer closes the relay it opened for that, which ends the wait; this one is still being waited for
      if (waited && waited !== pairId && state.phase === 'offline' && !reconnector.pair() && (await vault.getPair(waited)))
        reconnector.start(waited);
    },
    async connect(pairId) {
      reconnector.hold(pairId);
      await open(pairId, false);
    },
    disconnect() {
      // leaving on purpose: the next start does not connect by itself
      rememberPair(null);
      disconnect();
    },
    messageIdentity: nativeIds.id,
    send: queuePhoneSend({
      pair: () => state.selectedPair ?? reconnector.pair(),
      snapshot: () => state,
      outbox,
      supportsImages: nativeIds.supports,
      lastSendIds,
      persist: outboxStore.persist,
    }),
    ...sendActions(outbox),
    ...relayTokenMethods(relay, () => ensureRelay(generation)),
    get direct() {
      return direct;
    },
    async request(method, params) {
      const channel = session;
      if (!channel) throw new Error('Connect to a computer first');
      const id = requestId(prim.randomBytes);
      if (pending.has(id)) throw new Error('Request identity collision');
      const snapshot = JSON.parse(JSON.stringify(params));
      let requestOwner: { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
      const answer = new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pending.get(id) !== requestOwner) return;
          pending.delete(id);
          reject(new Error('Request timed out'));
        }, 30000);
        requestOwner = { resolve, reject, timer };
        pending.set(id, requestOwner);
      });
      void channel.send({ id, t: Date.now(), kind: 'request', method, params: snapshot }).catch((error) => {
        const item = pending.get(id);
        if (item === requestOwner) {
          clearTimeout(item.timer);
          pending.delete(id);
          item.reject(error instanceof Error ? error : new Error('Send failed'));
        }
      });
      if (method === 'machine.hello') observeHello(answer);
      return answer;
    },
  };
  /** Wi-Fi to cellular or a lost signal: the OS may keep a dead socket open, so the watched one is asked now and a wait for the computer ends. */
  const networkChanged = () => (liveness.foreground(generation), reconnector.kick(), direct?.checkLane());
  function resumeConnection(awayMs = 0) {
    reconnector.kick();
    comeBack.returned(awayMs);
    void direct?.probe();
  }
  return runtime;
}
