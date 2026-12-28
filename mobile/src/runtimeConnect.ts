// Phone runtime: the account's one relay connection (the link), the computer chosen on it, and what both mean for the screens and for what waits to be sent.
import { hold } from './backgroundHold';
import { MAC_GONE_DELAY_MS } from './calmStatus';
import { createConnectionNotes } from './connectionNotes';
import { createConnectionView } from './connectionView';
import { mark } from './launchTrace';
import { createLink } from './link';
import { ConnectionCancelled, NotJoined, Unreachable } from './linkErrors';
import { isRemovedLine } from './relayRefused';
import { REST_MS, type LinkHello, type NetType } from './linkTypes';
import { takeBackLeftover } from './pairLeftover';
import { joinedPeer, type PresenceMap } from './presence';
import { createRelayTransport } from './relayTransport';
import type { RuntimeContext } from './runtimeContext';
import { connectionLog } from './ui/support/connectionLog';

/** A computer that was out of sight this long may have restarted, or been updated: what it said it can do is asked again. */
export const RESTART_MS = 3000;
/** The computer's word that events were missed is already covered by a reading that began on the same socket this shortly before. */
export const MISSED_COVERED_MS = 3000;

const setTimer = (fn: () => void, ms: number) => {
  const timer = setTimeout(fn, ms);
  // a pending deadline must not keep a process alive; React Native timers have no unref
  (timer as { unref?: () => void }).unref?.();
  return () => clearTimeout(timer);
};

export type Connection = ReturnType<typeof createConnection>;

export function createConnection(ctx: RuntimeContext) {
  const { now } = ctx;
  let net: NetType = 'unknown';
  /** The app is in front: only then does a person's act count as coming back to it. */
  let front = true;
  /** The socket whose hello has been read; what the relay said of the computers before it is history. */
  let helloEpoch = 0;
  let hello: unknown = null;
  /** Pairs joined on the open socket, which its hello could not list yet. */
  const joinedHere = new Set<string>();
  /** Since when a computer is gone, and the loss of this phone's own socket nearest to that. */
  const gone = new Map<string, { since: number; ownClose: number | null }>();
  let lostAt: number | null = null;
  let wasUp = false;
  let halted = false;
  /** Why the connection ended, for those who wait for it. */
  let ended: unknown = null;
  /** The sign-in was refused: a waiting message does not make the phone ask again, the person does. */
  let barred = false;
  /** With no computer on screen, a message that waits for one is why the phone stays connected. */
  let listening = false;

  // the chosen computer
  let choice = 0;
  let wasThere = false;
  /** The relay said the computer was not there since it was last seen, so it is not only this phone that was away. */
  let itLeft = false;
  let arrivals = 0;
  let awaySince: number | null = null;
  let missedSince: { epoch: number; at: number } | null = null;
  /** Calls off the reading still owed for what was lost under the cover of the one before. */
  let owed: (() => void) | null = null;
  /** Something about reaching this computer failed since it was last there; before that the phone is simply connecting. */
  let failed = false;
  /** Since when it is there and answers nothing. */
  let silentSince: number | null = null;
  /** The other paired computers that are there. */
  const others = new Set<string>();

  let inFlight = false;
  /** Lets the phone sleep again, once it was asked to stay awake for what was on its way as the person left. */
  let release: () => void = () => undefined;
  let stopRest: () => void = () => undefined;
  const wants = new Set<string>();
  let serial = 0;
  const waiters = new Set<() => void>();

  /** Each change of the connection and of the computers, for the page that shows and copies them. */
  const notes = createConnectionNotes(connectionLog.add);

  const relay = createRelayTransport({
    url: ctx.relayUrl,
    relay: () => ctx.relay,
    auth: () => ctx.auth,
    opening: () => {
      ctx.connectPresence.begin();
      // the relay sends again what the last socket left unread
      ctx.guard.reset();
    },
    closing: notes.closing,
  });
  const link = createLink<number>({ transport: relay.transport, now, setTimer, random: Math.random, net: () => net });

  const answered = () => link.snapshot().state === 'up' && link.snapshot().epoch === helloEpoch;
  /** The relay listed this pair as joined, in its hello or since. */
  const listed = (pair: string) => joinedHere.has(pair) || !!joinedPeer(hello, pair);
  const there = (pair: string | null) => pair !== null && answered() && ctx.state.presence[pair]?.state === 'online';

  /** What the person sees of the chosen computer; it runs only while one is chosen. */
  const view = createConnectionView({
    now,
    setTimer,
    facts: () => {
      const pair = ctx.state.selectedPair as string;
      const left = gone.get(pair);
      return {
        link: link.snapshot(),
        net,
        there: there(pair),
        halted,
        pair: {
          presence: ctx.state.presence[pair]?.state ?? 'unknown',
          goneSince: left?.since ?? null,
          ownSocketClosedAt: left?.ownClose ?? null,
        },
        machineName: ctx.state.pairs.find((p) => p.pairId === pair)?.name?.trim() || 'Computer',
        followPendingSince: there(pair) ? ctx.requests.followSince() : null,
        macSilentSince: silentSince,
      };
    },
    show: ({ phase, status }) => {
      const pairId = ctx.state.selectedPair as string;
      const { cause, state } = link.snapshot();
      const refused = halted || (state === 'down' && (cause === 'refused' || cause === 'busy'));
      ctx.show({
        phase,
        status,
        // why a computer left the list outlasts another computer's connection news
        error: isRemovedLine(ctx.state.error) ? ctx.state.error : null,
        refusal: refused ? relay.refusal() : null,
        // an account that is switched off is not waited for: nothing is tried until the person comes back
        reconnect: phase === 'online' || halted ? null : { pairId, attempt: failed ? 1 : 0, nextAt: null },
      });
      // the person is told that the computer is away: nothing goes on waiting for its answer
      if (phase === 'offline' && answered()) ctx.requests.away(pairId);
    },
  });

  /** This phone's socket was lost, not let go of. A computer that vanishes around that moment was dropped by the same relay restart. */
  function lost() {
    lostAt = now();
    for (const left of gone.values()) if (lostAt - left.since < MAC_GONE_DELAY_MS) left.ownClose = lostAt;
  }

  /** The presence of every paired computer as the relay just told it, and since when a computer that vanished is gone. */
  function sawPresence(presence: PresenceMap) {
    notes.computers(presence, ctx.state.selectedPair);
    for (const [pair, entry] of Object.entries(presence)) {
      if (entry.state !== 'gone') gone.delete(pair);
      else if (!gone.has(pair)) gone.set(pair, { since: now(), ownClose: lostAt });
    }
    ctx.publish({ presence });
  }

  function forgive() {
    owed?.();
    owed = null;
  }

  /** The screens read again what they show: the phone may have missed something. */
  function relink() {
    forgive();
    missedSince = { epoch: link.snapshot().epoch, at: now() };
    ctx.publish({ relinks: (ctx.state.relinks ?? 0) + 1 });
  }

  /** The computer is there (again): what waited for it goes, and what is shown of it is read again. */
  function arrive(pair: string) {
    const restarted = itLeft || (awaySince !== null && now() - awaySince > RESTART_MS);
    if (restarted) ctx.sendIds.delete(pair);
    awaySince = null;
    itLeft = failed = false;
    ctx.requests.there(pair, restarted);
    if (arrivals++ === 0) {
      missedSince = { epoch: link.snapshot().epoch, at: now() };
      ctx.rememberPair(pair);
    } else relink();
    ctx.flushWhenRestored(pair);
  }

  /** What waits for a computer that is not on screen goes as soon as that one is back; it may have restarted meanwhile. */
  function serveOthers(chosen: string | null) {
    for (const pair of ctx.channels.keys()) {
      if (pair === chosen || !there(pair)) others.delete(pair);
      else if (!others.has(pair)) {
        others.add(pair);
        ctx.sendIds.delete(pair);
        ctx.requests.there(pair, true);
        ctx.flushWhenRestored(pair);
      }
    }
  }

  /** After anything that can change whether the computer is there: the screens are told what they should know, and what waits looks again. */
  function settle() {
    const pair = ctx.state.selectedPair;
    const here = there(pair);
    const { state, cause } = link.snapshot();
    if (pair && !here) {
      if (wasThere) awaySince = now();
      if (answered()) itLeft = true;
      if (wasThere || halted || answered() || (state === 'down' && cause !== null)) failed = true;
    }
    const arrived = here && !wasThere;
    wasThere = here;
    ctx.batch(() => {
      if (pair) view.refresh();
      if (arrived) arrive(pair as string);
      serveOthers(pair);
    });
    for (const check of [...waiters]) check();
  }

  link.subscribe((s) => {
    notes.link(s, net);
    if (wasUp && s.cause === 'checkFailed') lost();
    wasUp = s.state === 'up';
    if (s.state !== 'idle') halted = false;
    settle();
  });
  link.onUp((h: LinkHello) => {
    mark('hello');
    helloEpoch = link.snapshot().epoch;
    hello = h.info;
    joinedHere.clear();
    sawPresence(ctx.connectPresence.hello(ctx.state.presence, h.info, Date.now()));
    const pair = ctx.state.selectedPair;
    // a computer the relay no longer lists will not come back by waiting, nor at the next start
    if (pair && !joinedPeer(h.info, pair)) {
      ctx.rememberPair(null);
      notes.ended('notJoined');
      // said here what the relay could not say while the phone was away: it is forgotten, so nothing offers it again
      ended = new NotJoined('Computer is offline', ctx.state.pairs.find((p) => p.pairId === pair)?.name);
      ctx.disconnect();
      ctx.removed(pair);
      return listen();
    }
    settle();
    void takeBackLeftover(ctx).catch(() => undefined);
  });
  link.onHalt((reason) => {
    notes.ended(reason);
    if (reason !== 'disabled') return end(relay.lastError());
    // the account's access is switched off: said as it is, and asked again when the person comes back
    halted = true;
    settle();
  });

  /** The connection is over for a reason a person has to act on. */
  function end(error: unknown) {
    ended = error;
    ctx.disconnect();
    ctx.fail(error);
    barred = true;
  }

  function want(reason: string, on: boolean, urgent = false) {
    if (on) wants.add(reason);
    else if (!wants.delete(reason)) return;
    link.event({ type: 'want', reason, on, urgent });
  }

  /** A message that waits for a computer keeps the phone listening for it, also when none is on screen any more. Looked at after every change of the messages and of the computers. */
  function listen() {
    const { selectedPair, outbox, pairs } = ctx.state;
    const waits =
      !selectedPair && !barred && outbox.some((item) => item.status !== 'failed' && pairs.some((pair) => pair.pairId === item.pairId));
    if (waits === listening) return;
    listening = waits;
    if (!waits) return want('outbox', false);
    const owner = ctx.generation;
    const mine = () => listening && owner === ctx.generation;
    void ctx.prepareChannels(owner).then(
      () => void (mine() && want('outbox', true)),
      // the vault could not be read now: the next change looks again
      () => void (mine() && (listening = false)),
    );
  }

  /** Waits until `ready` answers something, or until the reason to wait is over; a dial that failed since the wait began ends it, though the link goes on trying. */
  function wait<T>(current: () => boolean, ready: () => T | null, unmet?: () => unknown): Promise<T> {
    const tries = relay.failures();
    ended = null;
    return new Promise((resolve, reject) => {
      const check = () => {
        const { state, cause } = link.snapshot();
        const value = current() ? ready() : null;
        let error: unknown = null;
        if (value === null) {
          const refused = halted || relay.failures() > tries || (state === 'down' && (cause === 'refused' || cause === 'busy'));
          if (!current()) error = ended ?? new ConnectionCancelled();
          else error = (refused ? relay.lastError() : unmet?.()) ?? null;
          if (error === null) return;
        }
        waiters.delete(check);
        if (value === null) reject(error);
        else resolve(value);
      };
      waiters.add(check);
      check();
    });
  }
  /** The relay's hello on the socket that is open, or the next one. */
  const up = (current: () => boolean) => wait(current, () => (answered() ? { info: hello } : null));

  /** Chooses the computer the screens are about. The socket is shared by every computer, so choosing opens none that is open. */
  async function select(pairId: string) {
    // also when it is the one already chosen: another one may be on its way in, and the last one asked for counts
    const mine = ++choice;
    if (ctx.state.selectedPair === pairId && ctx.session) return;
    const owner = ctx.generation;
    const current = () => mine === choice && owner === ctx.generation;
    if (!(await ctx.vault.getPair(pairId))) throw new Error('Unknown pair');
    if (current()) await ctx.prepareChannels(owner);
    if (!current()) throw new ConnectionCancelled();
    const session = ctx.channels.get(pairId);
    if (!session) throw new Error('Pair relay does not match');
    ctx.batch(() => {
      // the one before goes on being served, without a new beginning
      const before = ctx.state.selectedPair;
      if (before && there(before)) others.add(before);
      ctx.leave();
      ctx.session = session;
      wasThere = itLeft = failed = false;
      arrivals = 0;
      awaySince = missedSince = null;
      forgive();
      ctx.publish({ selectedPair: pairId });
      want('selected', true);
      // the open socket's hello came before this computer was paired, or before the relay said anything of it: a new one says
      if (answered() && !(listed(pairId) && ctx.state.presence[pairId])) relay.restart('another computer');
      settle();
    });
  }

  /** A person asks for this computer: tried at once, and the answer is theirs; whatever it is, the phone goes on trying. */
  async function connect(pairId: string) {
    // the person moved on to a computer: why another left the list is not said over its chats
    if (isRemovedLine(ctx.state.error)) ctx.publish({ error: null });
    await select(pairId);
    const owner = ctx.state.generation;
    const waiting = wait(
      () => owner === ctx.state.generation,
      () => (there(pairId) ? true : null),
      () => (answered() ? new Unreachable('Computer is offline') : null),
    );
    if (front) link.event({ type: 'foreground', awayMs: 0 });
    // asked for behind the lock screen (an approval answered from its notification): it cannot wait for the app to come back
    else want('selected', true, true);
    await waiting;
  }

  return {
    link,
    there,
    select,
    /** How often a computer was chosen: a choice made meanwhile is told by it. */
    choices: () => choice,
    want,
    listen,
    up,
    relink,
    connect,
    /** Settings' Reconnect: a person who reads "Connected" and doubts it gets a fresh socket, not the old one's word for it. */
    reconnect(pairId: string) {
      if (there(pairId)) relay.restart('asked by hand');
      return connect(pairId);
    },
    /** Runs `task` on the open relay connection, opened for it when there is none. */
    async withLink<T>(why: string, task: () => Promise<T>): Promise<T> {
      const reason = `${why}:${++serial}`;
      const owner = ctx.generation;
      want(reason, true);
      try {
        await up(() => owner === ctx.generation);
        return await task();
      } finally {
        want(reason, false);
      }
    },
    /** The computer skipped events while it thought this phone away; `lost`: something it sent never came. */
    missed(lost = false) {
      const covered = missedSince?.epoch === link.snapshot().epoch ? missedSince.at + MISSED_COVERED_MS - now() : 0;
      if (covered <= 0) return relink();
      // what was lost may be younger than the answers to that reading: one more when its time is over, however much is lost until then
      if (lost)
        owed ??= setTimer(() => {
          forgive();
          if (there(ctx.state.selectedPair)) relink();
        }, covered);
    },
    /** A pair joined just now on the open socket: the relay's answer says whether its computer is there. */
    joined(pairId: string, answer: unknown) {
      joinedHere.add(pairId);
      const presence = (answer as { presence?: unknown } | null)?.presence;
      sawPresence(ctx.connectPresence.event(ctx.state.presence, pairId, presence, undefined, Date.now()));
    },
    listed,
    /** What the chosen computer owes has changed: the words about it are looked at again. */
    look() {
      if (ctx.state.selectedPair) view.refresh();
    },
    /** It is there and answers nothing, or it said a word again: what nobody could confirm meanwhile is asked for once more. */
    silent(on: boolean) {
      silentSince = on ? now() : null;
      const pair = ctx.state.selectedPair;
      if (!pair) return;
      view.refresh();
      if (!on && there(pair)) ctx.flushWhenRestored(pair);
    },
    /** The relay's word about one computer. */
    presence(pair: string, state: unknown, at: unknown) {
      sawPresence(ctx.connectPresence.event(ctx.state.presence, pair, state, at, Date.now()));
      settle();
    },
    /** The relay keeps frames this phone left unread: a fresh socket brings them. */
    refill: () => relay.restart('inbox overflow'),
    /** Something the phone sent or asked is, or is no longer, waiting for an answer. */
    waiting(on: boolean, queuedBytes: number) {
      inFlight = on;
      stopRest();
      if (!on && !front) stopRest = setTimer(release, REST_MS);
      link.event({ type: 'waiting', on, queuedBytes });
    },
    acked: (bytes: number, ms: number) => link.event({ type: 'acked', bytes, ms }),
    heard: relay.heard,
    incoming: relay.incoming,
    closed(...close: Parameters<typeof relay.closed>) {
      if (wasUp) lost();
      relay.closed(...close);
    },
    returned(awayMs: number) {
      front = true;
      stopRest();
      release();
      link.event({ type: 'foreground', awayMs });
    },
    left() {
      front = false;
      // iOS stops the app within seconds: what is on its way is seen to its end first (the link closes itself when that takes too long)
      release();
      release = hold('send', { inFlight: () => inFlight, expired: () => undefined });
      link.event({ type: 'background' });
    },
    network(next: NetType) {
      net = next;
      link.event({ type: 'network', net: next });
      settle();
    },
    /** No computer is chosen any more. */
    unselect() {
      choice++;
      view.reset(ctx.state.selectedPair !== null && link.snapshot().state === 'down');
    },
    /** Every reason to be connected is gone with the sign-in or the pairs it was for. */
    end() {
      choice++;
      halted = barred = listening = false;
      for (const reason of [...wants]) want(reason, false);
      joinedHere.clear();
      others.clear();
      view.reset(false);
      for (const check of [...waiters]) check();
    },
  };
}
