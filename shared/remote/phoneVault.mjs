// Atomic encrypted phone state: a cached decrypted blob for reads, and the per-pair ratchets held in memory with a reserved send block.
import { RemoteCryptoError, createCrypto } from './crypto.mjs';
import { fromBase64, fromHex, toBase64, toHex } from './envelope.mjs';
import { aad, copy, createRowFormat, entryOf, higher, own, ratchetAad, ratchetTag, snapshot } from './phoneVaultRow.mjs';

/** How many send counters one durable write reserves. A crash skips at most this many (the receiver walks gaps, far below its bound) and never reuses one. */
export const TX_RESERVE = 64;

/**
 * The row is `{ nonce, box, ratchet? }`: the sealed blob of everything but the ratchets, and the sealed ratchets of every pair (own AAD, so one cannot
 * stand in for the other). The transaction acquires a cross-process write lock before invoking its callback and commits the row only when the callback
 * succeeds. A key that exists may be read ahead of the lock and kept (the adapter keeps it, so the key store is asked once: a keychain read inside the lock is slow on a device); a missing
 * key is asked for again while the lock is held, and is only made and written there; a missing key with an existing row fails closed.
 *
 * Reads decrypt the blob once and serve it from memory while the stored blob is the one that was decrypted; they never write. The ratchet state is owned
 * by the vault object that loaded it: the send side is used only up to a counter that is already durable (a block is reserved ahead, and a restart
 * resumes from the reserved end), and the receive side is saved by `flushRx` before a frame is acknowledged. A write that finds another writer's ratchet
 * in the row fails closed.
 * @param {{ prim: import('./crypto.mjs').Primitives, transaction: (fn: (row: {read: () => Promise<string | null>, write: (value: string) => Promise<void>}) => Promise<any>) => Promise<any>, read?: () => Promise<string | null>, key: {get: () => Promise<string | null>, set: (value: string) => Promise<void>}, note?: (name: string, fields: Record<string, number | boolean>) => void, now?: () => number, txReserve?: number }} o
 */
export function createPhoneVault(o) {
  const crypto = createCrypto(o.prim);
  const reserveSize = o.txReserve ?? TX_RESERVE;
  const now = o.now ?? Date.now;
  const { invalid, envelope, sealBox, openBox, ratchetsOf } = createRowFormat(o.prim);
  const changed = () => new Error('phone ratchet changed elsewhere');
  const empty = () => ({ identity: null, pending: null, pairs: {}, account: null });
  /** @type {{ tag: string, state: any } | null} */
  let cache = null;
  /** @type {null | { tag: string, live: Record<string, any>, want: Record<string, any>, hstate: Record<string, any>, version: number, saved: number, epoch: number, chain: Promise<any> }} */
  let rat = null;
  /** The send state last used for each pair, kept when the ratchets are dropped and loaded again. @type {Record<string, any>} */
  const floors = {};
  /** Counts the ratchet states this object has loaded: what was committed in one is not saved by a flush after another replaced it. */
  let epochs = 0;
  /** @type {Promise<void> | null} */
  let loading = null;

  async function keyFor(/** @type {boolean} */ exists) {
    let encoded = await o.key.get();
    if (!encoded) {
      if (exists) throw new Error('phone vault key unavailable');
      encoded = toBase64(o.prim.randomBytes(32));
      await o.key.set(encoded);
    }
    const key = fromBase64(encoded);
    if (key.length !== 32) throw new Error('invalid phone vault key');
    return key;
  }
  /** The decrypted blob of this row: the cached one when the stored blob is the one that was decrypted. Never to be changed by the caller. */
  function mainOf(/** @type {any} */ env, /** @type {Uint8Array} */ key) {
    const tag = String(env.nonce) + String(env.box);
    if (cache?.tag === tag) return cache.state;
    const state = openBox(key, env, aad);
    if (!state || typeof state !== 'object' || !state.pairs || typeof state.pairs !== 'object') throw invalid();
    cache = { tag, state };
    return state;
  }
  function build(/** @type {string} */ tag, /** @type {Record<string, any>} */ pairs) {
    const live = {},
      want = {},
      hstate = {};
    for (const [id, entry] of Object.entries(pairs)) {
      // a restart resumes at the reserved end: the counters in between may have been used
      live[id] = copy(entry);
      // and the row may be older than what this object already sent: its counters never go back
      if (floors[id] && floors[id].ctr > entry.tx.ctr) live[id].tx = copy(floors[id]);
      want[id] = copy(entry.tx);
      hstate[id] = copy(entry.tx);
    }
    return { tag, live, want, hstate, version: 0, saved: 0, epoch: ++epochs, chain: Promise.resolve() };
  }
  /** Another writer changed the ratchets, or this object's view was replaced: nothing is written, and the next call loads what is stored. */
  function guard(/** @type {any} */ env, /** @type {NonNullable<typeof rat>} */ r) {
    if (rat !== r || ratchetTag(env) !== r.tag) {
      if (rat === r) rat = null;
      throw changed();
    }
  }
  /** What a finished write made durable. */
  function confirm(/** @type {NonNullable<typeof rat>} */ r, /** @type {number} */ version, /** @type {Record<string, any>} */ tx) {
    r.saved = Math.max(r.saved, version);
    for (const [id, state] of Object.entries(tx)) if (r.hstate[id] && state.ctr > r.hstate[id].ctr) r.hstate[id] = state;
  }

  /** Loads the ratchets into memory, moving the ones an older app kept inside the blob into their own box in one write. */
  function ensureLoaded() {
    if (rat) return Promise.resolve();
    loading ??= load().finally(() => {
      loading = null;
    });
    return loading;
  }
  async function load() {
    await o.transaction(async (row) => {
      const raw = await row.read();
      const key = raw === null ? null : await keyFor(true);
      const env = envelope(raw);
      if (!env || !key) {
        rat = build('', {});
        return;
      }
      const main = copy(mainOf(env, key));
      const stored = ratchetsOf(env, key);
      let moved = false;
      for (const [id, pair] of Object.entries(main.pairs)) {
        const legacy = pair && (pair.tx || pair.rx) ? entryOf(pair) : null;
        const kept = own(stored.pairs, id) ? entryOf(stored.pairs[id]) : null;
        // both present (an older app ran in between): the counters never go back
        const entry = legacy && kept ? { tx: higher(kept.tx, legacy.tx), rx: higher(kept.rx, legacy.rx) } : (legacy ?? kept);
        if (!entry) continue; // a record with no ratchets cannot send or receive
        if (legacy) {
          delete pair.tx;
          delete pair.rx;
          moved = true;
        }
        stored.pairs[id] = entry;
      }
      for (const id of Object.keys(stored.pairs)) if (!own(main.pairs, id)) delete stored.pairs[id], (moved = true);
      const r = build(ratchetTag(env), stored.pairs);
      rat = r;
      if (!moved) return;
      const next = { ...env, ...sealBox(key, main, aad), ratchet: sealBox(key, snapshot(r), ratchetAad) };
      try {
        await row.write(JSON.stringify(next));
      } catch (error) {
        rat = null;
        throw error;
      }
      r.tag = ratchetTag(next);
      cache = { tag: next.nonce + next.box, state: main };
    });
  }

  const note = (/** @type {number} */ started, /** @type {number} */ bytes, /** @type {boolean} */ ratchet) =>
    o.note?.('vault-mutate', { ms: now() - started, bytes, ratchet });

  /** Reads through the cache; writes nothing. A blob an older app left with ratchets inside is migrated first. */
  async function view(/** @type {(state: any) => any} */ fn) {
    const raw = o.read ? await o.read() : await o.transaction((row) => row.read());
    const key = raw === null ? null : await keyFor(true);
    const env = envelope(raw);
    if (!env || !key) return copy(fn(empty()) ?? null);
    const state = mainOf(env, key);
    if (!rat && Object.values(state.pairs).some((pair) => pair && (pair.tx || pair.rx))) {
      await ensureLoaded();
      return view(fn);
    }
    return copy(fn(state) ?? null);
  }

  const mutate = async (/** @type {(state: any) => any} */ fn) => {
    await ensureLoaded();
    const started = now();
    let bytes = 0,
      moved = false;
    /** What this write changed in memory: counted durable only once the transaction has committed, and dropped if it does not. */
    /** @type {{ r: NonNullable<typeof rat>, version: number, tx: Record<string, any> }[]} */
    const applied = [];
    const result = await o
      .transaction(async (row) => {
        const raw = await row.read();
        const key = await keyFor(raw !== null);
        const env = envelope(raw);
        const r = rat;
        if (!r) throw changed();
        if (env) guard(env, r);
        const state = env ? copy(mainOf(env, key)) : empty();
        const out = await fn(state);
        // the ratchets of a pair that was added are taken out of its record; those of a pair that is gone go with it; a record never sets a ratchet
        const added = {};
        for (const [id, pair] of Object.entries(state.pairs)) {
          if (!pair || !(pair.tx || pair.rx)) continue;
          if (!own(r.live, id)) added[id] = entryOf(pair);
          delete pair.tx;
          delete pair.rx;
        }
        const gone = Object.keys(r.live).filter((id) => !own(state.pairs, id));
        moved = !!gone.length || !!Object.keys(added).length;
        const written = { ...(env ?? {}), ...sealBox(key, state, aad) };
        if (moved) {
          for (const id of gone) delete r.live[id], delete r.want[id], delete r.hstate[id], delete floors[id];
          for (const [id, entry] of Object.entries(added)) {
            delete floors[id];
            r.live[id] = entry;
            r.want[id] = copy(entry.tx);
            r.hstate[id] = copy(entry.tx);
          }
          written.ratchet = sealBox(key, snapshot(r), ratchetAad);
        }
        const text = JSON.stringify(written);
        if (moved) applied.push({ r, version: r.version, tx: { ...r.want } });
        await row.write(text);
        bytes = text.length;
        cache = { tag: written.nonce + written.box, state };
        if (moved) r.tag = ratchetTag(written);
        return out;
      })
      .catch((error) => {
        // the ratchets in memory were changed for a write that did not happen: what is stored is loaded again on the next call
        if (applied[0] && rat === applied[0].r) rat = null;
        throw error;
      });
    if (applied[0]) confirm(applied[0].r, applied[0].version, applied[0].tx);
    note(started, bytes, moved);
    return copy(result ?? null);
  };

  const reserve = async (/** @type {string} */ id) => {
    const r = /** @type {NonNullable<typeof rat>} */ (rat);
    const ahead = crypto
      .createSender({ pair: id, dir: 'p2m', ctr: r.live[id].tx.ctr, chain: fromHex(r.live[id].tx.chain) })
      .peek(reserveSize);
    const target = { ctr: ahead.ctr, chain: toHex(ahead.chain) };
    if (target.ctr > r.want[id].ctr) r.want[id] = target;
    await persist(r);
  };
  /** Writes the ratchets of one load (the reserved send ends and the received counters), and then counts them durable. */
  async function persist(/** @type {NonNullable<typeof rat>} */ r) {
    const started = now();
    let version = 0,
      tx = {},
      bytes = 0;
    await o.transaction(async (row) => {
      const raw = await row.read();
      if (raw === null) throw invalid();
      const key = await keyFor(true);
      const env = envelope(raw);
      guard(env, r);
      version = r.version;
      tx = { ...r.want };
      const text = JSON.stringify({ ...env, ratchet: sealBox(key, snapshot(r), ratchetAad) });
      await row.write(text);
      bytes = text.length;
      r.tag = ratchetTag(JSON.parse(text));
    });
    confirm(r, version, tx);
    note(started, bytes, true);
  }
  return {
    async getIdentity() {
      const identity =
        (await view((s) => s.identity)) ??
        (await mutate((s) => {
          if (!s.account?.deviceId) throw new Error('phone account required');
          if (!s.identity) {
            const sk = o.prim.randomBytes(32);
            const ed = o.prim.edKeypair();
            s.identity = {
              phoneId: s.account.deviceId,
              x: { sk: toBase64(sk), pk: toBase64(o.prim.x25519Base(sk)) },
              ed: { sk: toBase64(ed.sk), pk: toBase64(ed.pk) },
            };
          }
          return s.identity;
        }));
      return {
        phoneId: identity.phoneId,
        x: { sk: fromBase64(identity.x.sk), pk: fromBase64(identity.x.pk) },
        ed: { sk: fromBase64(identity.ed.sk), pk: fromBase64(identity.ed.pk) },
      };
    },
    getInstallId: async () =>
      (await view((s) => s.installId ?? null)) ??
      (await mutate((s) => {
        if (!s.installId) {
          const bytes = o.prim.randomBytes(16);
          bytes[6] = (bytes[6] & 15) | 64;
          bytes[8] = (bytes[8] & 63) | 128;
          const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
          s.installId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        }
        return s.installId;
      })),
    getPending: () => view((s) => s.pending),
    claimPending: (pending) =>
      mutate((s) => {
        if (s.pending) return false;
        if ((s.retiredPairs ?? []).includes(pending.pairId)) throw new Error('pair code was retired');
        s.pending = copy(pending);
        return true;
      }),
    markJoining: (owner) =>
      mutate((s) => {
        if (s.pending?.owner !== owner || s.pending.phase !== 'prepared') throw new Error('stale pairing');
        s.pending.phase = 'joining';
      }),
    clearPrepared: (owner) =>
      mutate((s) => {
        if (s.pending?.owner !== owner || s.pending.phase !== 'prepared') throw new Error('stale pairing');
        s.pending = null;
      }),
    /** The relay refused the join: this phone never joined, so there is nothing to clean up. */
    clearRefused: (owner) =>
      mutate((s) => {
        if (s.pending?.owner !== owner || s.pending.phase !== 'joining') throw new Error('stale pairing');
        s.pending = null;
      }),
    claimCleanup: (owner, pairId) =>
      mutate((s) => {
        if (!s.pending) return null;
        if (s.pending.owner !== owner || s.pending.pairId !== pairId) throw new Error('stale pairing cleanup');
        const retired = s.retiredPairs ?? [];
        if (!retired.includes(s.pending.pairId)) {
          if (retired.length >= 1024) throw new Error('pair retirement storage full');
          retired.push(s.pending.pairId);
        }
        s.retiredPairs = retired;
        const claim = toBase64(o.prim.randomBytes(24));
        s.pending = {
          ...s.pending,
          cleanupFrom: s.pending.phase === 'cleanup' ? s.pending.cleanupFrom : s.pending.phase,
          phase: 'cleanup',
          cleanupClaim: claim,
        };
        return s.pending;
      }),
    finishCleanup: (claim) =>
      mutate((s) => {
        if (s.pending?.phase !== 'cleanup' || s.pending.cleanupClaim !== claim) throw new Error('stale pairing cleanup');
        s.pending = null;
      }),
    savePair: (owner, pair) =>
      mutate((s) => {
        if (s.pending?.owner !== owner || s.pending.phase !== 'joining' || s.pending.pairId !== pair.pairId)
          throw new Error('stale pairing');
        s.pairs[pair.pairId] = copy(pair);
        s.pending = null;
      }),
    getPair: (id) => view((s) => (Object.prototype.hasOwnProperty.call(s.pairs, id) ? s.pairs[id] : null)),
    /** Forgets a paired computer and its ratchet state for good; false when it was not paired. */
    removePair: (id) =>
      mutate((s) => {
        if (!Object.prototype.hasOwnProperty.call(s.pairs, id)) return false;
        delete s.pairs[id];
        // the computer is not the one to resume any more, and what was typed for it goes with it
        if (s.lastPair === id) s.lastPair = null;
        if (s.outbox) s.outbox.items = s.outbox.items.filter((item) => item?.pairId !== id);
        return true;
      }),
    pairs: () => view((s) => Object.values(s.pairs)),
    updatePair: (id, fn) =>
      mutate(async (s) => {
        if (!Object.prototype.hasOwnProperty.call(s.pairs, id)) throw new Error('unknown pair');
        const result = await fn(copy(s.pairs[id]));
        s.pairs[id] = copy(result.pair);
        return result.value;
      }),
    /** The phone's own enrollments with Hosts, by the machine's id on the Mac (P3). */
    getHosts: () => view((s) => s.hosts ?? {}),
    putHost: (
      machineId,
      record,
      /** @type {string | null} */ phoneId = null,
      /** @type {string | null | undefined} */ expectedHostId = undefined,
    ) =>
      mutate((s) => {
        if (phoneId !== null && s.account?.deviceId !== phoneId) throw new Error('The phone account changed.');
        const hosts = s.hosts ?? {};
        if (
          expectedHostId !== undefined &&
          ((hosts[machineId]?.hostId ?? null) !== expectedHostId ||
            Object.entries(hosts).some(([id, h]) => id !== machineId && !!record.hostKey && h.hostKey === record.hostKey))
        )
          throw new Error('The machine changed while pairing. Make a new pairing code.');
        s.hosts = { ...(s.hosts ?? {}), [machineId]: copy(record) };
      }),
    /** The chats this phone started on each Host (by machine id), kept so it can open them again after a restart; the Mac does not list them. */
    getStarted: () => view((s) => s.started ?? {}),
    /** Keeps the chats started on one Host, replacing what was kept for it; an empty list forgets them. */
    setStarted: (machineId, chats) =>
      mutate((s) => {
        const { [machineId]: _gone, ...rest } = s.started ?? {};
        s.started = chats.length ? { ...rest, [machineId]: copy(chats) } : rest;
      }),
    /** Forgets one enrollment, and the chats started on it; false when there was none. */
    removeHost: (machineId, /** @type {string | undefined} */ expectedHostId = undefined) =>
      mutate((s) => {
        if (expectedHostId !== undefined && s.hosts?.[machineId]?.hostId !== expectedHostId) return false;
        if (s.started) delete s.started[machineId];
        if (!s.hosts || !Object.prototype.hasOwnProperty.call(s.hosts, machineId)) return false;
        delete s.hosts[machineId];
        return true;
      }),
    getAccount: () => view((s) => s.account),
    /** The computer connected to last, which the app connects to again when it starts; null when none, or the user left it. */
    getLastPair: () => view((s) => s.lastPair ?? null),
    setLastPair: (id) =>
      mutate((s) => {
        s.lastPair = id ?? null;
      }),
    /** The messages typed for a chat and not yet accepted by a computer, with the account they belong to; null when there are none. */
    getOutbox: () => view((s) => s.outbox ?? null),
    setOutbox: (outbox) =>
      mutate((s) => {
        s.outbox = outbox ? copy(outbox) : null;
      }),
    /**
     * Seals one message with the send chain of a pair. `fn` gets the chain's `{ ctr, chain }` and returns the chain after the message and the value to give
     * back; it runs only when the counter it will use is already durable (a block of them is reserved first), and it moves the chain in memory only.
     */
    async sealTx(id, fn) {
      for (;;) {
        await ensureLoaded();
        const r = /** @type {NonNullable<typeof rat>} */ (rat);
        if (!own(r.live, id)) throw new Error('unknown pair');
        if (r.live[id].tx.ctr + 1 > r.hstate[id].ctr) {
          await reserve(id);
          continue;
        }
        const { state, value } = fn(copy(r.live[id].tx));
        if (!(state.ctr > r.live[id].tx.ctr && state.ctr <= r.hstate[id].ctr)) throw new Error('counter beyond the reserved block');
        r.live[id].tx = copy(state);
        floors[id] = copy(state);
        return value;
      }
    },
    /** The receive chain of a pair as `{ ctr, chain }`, from memory. */
    async rxState(id) {
      await ensureLoaded();
      if (!rat || !own(rat.live, id)) throw new Error('unknown pair');
      return copy(rat.live[id].rx);
    },
    /** Moves the receive chain on in memory, from the counter `from`, and says in which epoch; it is durable (and a frame may be acknowledged) only after `flushRx` resolves in that same epoch. */
    commitRx(id, from, next) {
      if (!rat || !own(rat.live, id) || rat.live[id].rx.ctr !== from || !(next.ctr > from))
        throw new RemoteCryptoError('state', 'the saved counter moved');
      rat.live[id].rx = copy(next);
      rat.version++;
      return rat.epoch;
    },
    /** Which load of the ratchets is in memory (-1 when none): a frame committed in an epoch that is gone is not saved, and must not be acknowledged. */
    epoch: () => rat?.epoch ?? -1,
    /** Saves every receive counter committed so far, in one write that serves every caller waiting for it; resolves when they are durable. */
    flushRx() {
      const r = rat;
      if (!r) return Promise.resolve();
      const target = r.version;
      const done = r.chain.then(() => (r.saved >= target ? undefined : persist(r)));
      // only the order is kept here: a failure goes to the callers through `done`, and the next flush tries again
      r.chain = done.then(
        () => undefined,
        () => undefined,
      );
      return done;
    },
    claimRefresh: (expected) =>
      mutate((s) => {
        if (!s.account || s.account.refreshToken !== expected) throw new Error('account changed');
        // A claim is a durable operation, not a process lease. Every retry must recover the same server rotation.
        if (s.refreshClaim) {
          if (
            s.refreshClaim.protocol !== 1 ||
            s.refreshClaim.deviceId !== s.account.deviceId ||
            typeof s.refreshClaim.owner !== 'string' ||
            !/^[A-Za-z0-9_-]{32}$/.test(s.refreshClaim.owner)
          )
            throw new Error('refresh interrupted; sign in again');
          return s.refreshClaim.owner;
        }
        const owner = toBase64(o.prim.randomBytes(24)).replaceAll('+', '-').replaceAll('/', '_');
        s.refreshClaim = { owner, deviceId: s.account.deviceId, protocol: 1 };
        return owner;
      }),
    completeRefresh: (owner, expected, account) =>
      mutate((s) => {
        if (
          !s.account ||
          s.account.refreshToken !== expected ||
          s.refreshClaim?.owner !== owner ||
          s.refreshClaim.deviceId !== account.deviceId
        )
          throw new Error('account changed');
        s.account = copy(account);
        s.refreshClaim = null;
      }),
    setAccount: (account) =>
      mutate((s) => {
        if (s.account?.user?.id !== account?.user?.id || s.account?.deviceId !== account?.deviceId) {
          s.pairs = {};
          s.pending = null;
          s.identity = null;
          s.refreshClaim = null;
          // the messages typed under the other account, and its computers, are not this one's
          s.outbox = null;
          s.lastPair = null;
          s.hosts = {};
          s.started = {};
        }
        s.account = copy(account);
        s.refreshClaim = null;
      }),
  };
}
