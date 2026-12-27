// The Host's way in through the relay (#2709): for each app that enrolled it (`host.relayEnroll`, over the paired connection), an
// outbound WebSocket to that relay with the credential the app issued, and the encrypted session of shared/host/relaySession.mjs
// on it. Every stream the app opens is piped into this Host's own unix socket, so a connection through the relay is served exactly
// like one through an SSH tunnel (pairing auth, epochs, the ledger, the stream). Enrollments live in `<config dir>/relay.json`
// (0600; the credential and the pair root); a relay that closes with 4403 (the app removed this machine) deletes its enrollment.
// A controller or a phone removed here keeps its link as a tombstone (relayTombstone.mjs) until the other end removes the pair, or for TOMBSTONE_MS.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCrypto } from '../../shared/remote/crypto.mjs';
import { fromBase64, toBase64 } from '../../shared/remote/envelope.mjs';
import { createNodePrimitives } from '../../shared/remote/nodePrimitives.mjs';
import { createRelaySession, pipeSocket } from '../../shared/host/relaySession.mjs';
import { SWEEP_MS, expired, refuseStream, staleTombstones } from './relayTombstone.mjs';
import { homeLinkRoot } from './momoTasks/linkRoot.mjs';
import {
  controllerOwned,
  enrollmentsKnown,
  fileOf,
  readEnrollments,
  retireTogether,
  watchEnrollments,
  writeEnrollments,
} from './relayEnrollments.mjs';
import { hostLinkOn } from './hostLinkFlag.mjs';

export { keepEnrollment } from './relayEnrollments.mjs';

/** @typedef {import('./relayEnrollments.mjs').Enrollment} Enrollment */
/** What a tombstone's audit line says beside its outcome: whose link it was, when it was a phone's. @param {Enrollment | undefined} e */
const ofPhone = (e) => (e?.client === undefined ? undefined : { of: /** @type {const} */ ('phone') });

const require = createRequire(import.meta.url);
const { RelayClient } = require('../../electron/remote/relayClient.cjs');

/** The relay id of the app's side of every enrollment's pair (shared/remote/crypto.mjs deriveRoot binds both ids). */
export const APP_ID = 'app';

/** The MoMo homes this machine serves through the relay (#5474): for each allowed home key, its link id and the pair root (0600). @param {string} configDir */
const homeFileOf = (configDir) => path.join(configDir, 'home-links.json');

/** @typedef {{ fingerprint: string, linkId: string, home: string, root: string }} HomeLane */

/** @param {string} configDir @param {(m: string) => void} report @returns {HomeLane[]} */
function readHomeLanes(configDir, report) {
  try {
    const all = JSON.parse(fs.readFileSync(homeFileOf(configDir), 'utf8'));
    return Array.isArray(all?.links) ? all.links : [];
  } catch (e) {
    if (/** @type {any} */ (e).code !== 'ENOENT') report(`relay: the MoMo links in ${homeFileOf(configDir)} cannot be read`);
    return [];
  }
}

/** @param {string} configDir @param {HomeLane[]} all */
function writeHomeLanes(configDir, all) {
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const tmp = `${homeFileOf(configDir)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, links: all }), { mode: 0o600 });
  fs.renameSync(tmp, homeFileOf(configDir));
}

/**
 * @param {object} o
 * @param {string} o.configDir
 * @param {string} o.socketPath this Host's own socket, which every stream is piped into
 * @param {import('../../shared/remote/crypto.mjs').Primitives} [o.prim]
 * @param {(url: string, headers: Record<string, string>) => any} [o.createSocket] a WebSocket-shaped socket (Node's own by default)
 * @param {(socketPath: string) => import('node:net').Socket} [o.connectLocal]
 * @param {(message: string) => void} [o.report]
 * @param {() => number} [o.now] @param {(fn: () => void, ms: number) => () => void} [o.every] a repeating timer that does not keep the process up; returns the way to stop it
 * @param {() => boolean} [o.homeLinkOn] whether MoMo's homes are served on this Host now (`momo.hostLink`)
 * @param {(fingerprint: string) => boolean} [o.clientKnown] whether a client an enrollment names is still registered here
 * @param {typeof watchEnrollments} [o.watch] hears the enrollments file change
 */
export function createRelayLinks({
  configDir,
  socketPath,
  prim = createNodePrimitives(),
  createSocket = (url, headers) => new /** @type {any} */ (globalThis.WebSocket)(url, { headers }),
  connectLocal = (p) => net.connect(p),
  report = () => undefined,
  now = Date.now,
  every = (fn, ms) => {
    const t = setInterval(fn, ms);
    t.unref();
    return () => clearInterval(t);
  },
  homeLinkOn = hostLinkOn,
  clientKnown = () => true,
  watch = watchEnrollments,
}) {
  const c = createCrypto(prim);
  /** @type {Map<string, { enrollment: Enrollment, relay: any, session: ReturnType<typeof createRelaySession> }>} */
  const links = new Map();
  /** The open session of each MoMo home's lane, on the relay socket its frames came on. @type {Map<string, { relay: any, session: ReturnType<typeof createRelaySession> }>} */
  const homeSessions = new Map();
  /** The home lanes as last read or written: a frame is matched against memory, not the disk. @type {HomeLane[] | null} */
  let homeLanes = null;
  const lanes = () => (homeLanes ??= readHomeLanes(configDir, report));
  const keepLanes = (/** @type {HomeLane[]} */ all) => {
    writeHomeLanes(configDir, all);
    homeLanes = all;
  };
  let closed = false;

  /**
   * A frame on a pair that is not the enrollment's own: a MoMo home's lane, if this machine allowed that home. Its streams are piped into the same socket as an app's, so the home's key and the `home` allow-list decide what it may do.
   * @param {any} relay @param {any} f
   */
  function homeFrame(relay, f) {
    // a lane kept while `momo.hostLink` was on is not served once it is off
    if (!homeLinkOn()) return;
    const lane = lanes().find((l) => l.linkId === f?.pair);
    if (!lane) return;
    let open = homeSessions.get(lane.linkId);
    if (!open || open.relay !== relay) {
      open?.session.close('The home connected again.');
      const session = createRelaySession({
        prim,
        root: fromBase64(lane.root),
        pair: lane.linkId,
        role: 'host',
        send: (frame) => relay.state === 'open' && relay.sendFrame(frame) === 'sent',
        onStream: (stream) => pipeSocket(stream, connectLocal(socketPath)),
      });
      open = { relay, session };
      homeSessions.set(lane.linkId, open);
    }
    open.session.handleFrame(f);
  }
  /** @param {string} linkId @param {string} why */
  function closeHome(linkId, why) {
    homeSessions.get(linkId)?.session.close(why);
    homeSessions.delete(linkId);
  }

  const read = () => readEnrollments(configDir, report);
  const write = (/** @type {Enrollment[]} */ all) => writeEnrollments(configDir, all);

  /** @param {Enrollment} enrollment */
  function open(enrollment) {
    const relay = new RelayClient({
      url: () => enrollment.relayUrl,
      getToken: async () => `mh1.${enrollment.hostId}.${enrollment.secret}`,
      fixedCredential: true,
      createSocket,
    });
    const session = createRelaySession({
      prim,
      root: fromBase64(enrollment.root),
      pair: enrollment.pairId,
      role: 'host',
      send: (f) => relay.state === 'open' && relay.sendFrame(f) === 'sent',
      onStream: (stream) => {
        if (enrollment.retiredAt === undefined) return pipeSocket(stream, connectLocal(socketPath));
        // a tombstone never reaches the Host's socket: each stream only hears that this client was removed, while it is in its time
        if (!expired(enrollment, now())) return refuseStream(stream);
        stream.reset();
        forgetLocal(enrollment.hostId, 'expired');
      },
    });
    /** Whether a relay message names another pair than this enrollment's (a MoMo home's lane); one that names none is the enrollment's. @param {any} m */
    const other = (m) => typeof m?.pair === 'string' && m.pair !== enrollment.pairId;
    relay.on('frame', (/** @type {any} */ f) => (other(f) ? homeFrame(relay, f) : session.handleFrame(f)));
    relay.on('event', (/** @type {any} */ e) => {
      // a home's lane came, went or was removed: only its session ends, never the app's enrollment
      if (other(e)) return void ((e.ev === 'peer' || e.ev === 'pair.removed') && closeHome(e.pair, 'The home went away.'));
      // the app went, or came back on a new socket (its session is gone with the old one)
      if (e?.ev === 'peer') session.close(e.online ? 'The app reconnected.' : 'The app went away.');
      if (e?.ev === 'pair.removed') forgetLocal(enrollment.hostId, 'pair_removed');
    });
    relay.on('error', (/** @type {any} */ e) => {
      if (e?.code !== 'peer_offline') return;
      if (other(e)) closeHome(e.pair, 'The home went away.');
      else session.close('The app went away.');
    });
    relay.on('state', (/** @type {string} */ s) => {
      if (s !== 'open') session.close('The relay connection ended.');
      if (s !== 'open') for (const [id, h] of [...homeSessions]) if (h.relay === relay) closeHome(id, 'The relay connection ended.');
      // the app removed this machine: its credential is gone for good
      if (s === 'revoked') forgetLocal(enrollment.hostId, 'revoked');
    });
    const link = { enrollment, relay, session };
    // opened while a reset had not finished: refused for now, and served again if the file puts it back
    if (enrollment.pending) fromFile.add(link);
    links.set(enrollment.hostId, link);
    relay.start();
  }

  /** @type {(e: { kind: 'link.retired' | 'link.forgotten', outcome: string, of?: 'phone' }) => void} */
  let tell = () => undefined;
  /** @param {string} hostId @param {string} [outcome] why it goes, for a tombstone's audit line */
  function forgetLocal(hostId, outcome = 'forgotten') {
    const link = links.get(hostId);
    links.delete(hostId);
    link?.session.close('This machine was removed from the app.');
    link?.relay.stop();
    const all = read();
    // a file that cannot be read is left as it is: writing what was read (nothing) would drop every other link
    if (enrollmentsKnown(configDir)) write(all.filter((e) => e.hostId !== hostId));
    const gone = link?.enrollment ?? all.find((e) => e.hostId === hostId);
    if (gone?.retiredAt !== undefined) tell({ kind: 'link.forgotten', outcome, ...ofPhone(gone) });
    return !!link;
  }

  /** Forgets every tombstone past its time, and the oldest past the most kept. */
  function sweep() {
    for (const t of staleTombstones(read(), now())) forgetLocal(t.hostId, t.outcome);
  }
  /** @type {(() => void) | null} */
  let stopSweep = null;

  /** Whether an enrollment names a client that is no longer registered here; a client table that cannot be read says nothing. @param {string | undefined} client */
  function removed(client) {
    if (client === undefined) return false;
    try {
      return !clientKnown(client);
    } catch (error) {
      report(`relay: whether a phone is still paired cannot be read: ${error}`);
      return false;
    }
  }

  /** The open links a change to the file made tombstones: what the file says of them is followed both ways. @type {WeakSet<object>} */
  const fromFile = new WeakSet();

  /** An open link refuses from now on in this process. @param {{ enrollment: Enrollment, session: ReturnType<typeof createRelaySession> }} link @param {number} retiredAt */
  function refuseFrom(link, retiredAt) {
    link.enrollment.retiredAt = retiredAt;
    // the other end hears its open streams end, and its next one is refused as a tombstone on the same session: closing the session here would tell it nothing
    link.session.resetStreams('This client was removed.');
  }

  /** Makes a kept enrollment a tombstone, on disk and on its open link. @param {Enrollment[]} all @param {Enrollment} kept */
  function entomb(all, kept) {
    const retiredAt = now();
    write(all.map((e) => (e === kept ? { ...e, retiredAt } : e)));
    const link = links.get(kept.hostId);
    if (link) refuseFrom(link, retiredAt);
    tell({ kind: 'link.retired', outcome: 'kept', ...ofPhone(kept) });
    sweep();
  }

  /** An open link refuses from now on in this process, nothing written. @param {{ enrollment: Enrollment, session: ReturnType<typeof createRelaySession> }} link */
  function entombLive(link) {
    if (link.enrollment.retiredAt !== undefined) return;
    refuseFrom(link, now());
    tell({ kind: 'link.retired', outcome: 'unsaved', ...ofPhone(link.enrollment) });
  }

  /** The open links take up what the file says: one made a tombstone there refuses at once (`mopilot-host reset-approval` beside this Host, or this process's own batch), and one that file put back is served again. A file that cannot be read says nothing. */
  function follow() {
    if (!enrollmentsKnown(configDir)) return;
    const kept = new Map(read().map((e) => [e.hostId, e]));
    for (const [hostId, link] of links) {
      const e = kept.get(hostId);
      if (!e) continue;
      if (e.retiredAt !== undefined && !e.pending && link.enrollment.retiredAt === undefined) {
        fromFile.add(link);
        refuseFrom(link, e.retiredAt);
        tell({ kind: 'link.retired', outcome: 'kept', ...ofPhone(e) });
      } else if (e.retiredAt === undefined && fromFile.delete(link)) delete link.enrollment.retiredAt;
    }
  }
  /** @type {(() => void) | null} */
  let stopWatch = null;

  /** Every link a removed client brought (a phone's, which names it) becomes a tombstone; one that cannot be written still refuses in this process. @param {string} client */
  function retireClient(client) {
    try {
      if (!enrollmentsKnown(configDir)) throw new Error(`The relay links in ${fileOf(configDir)} cannot be read.`);
      for (const { hostId } of read().filter((e) => e.client === client && e.retiredAt === undefined)) {
        const all = read();
        const kept = all.find((e) => e.hostId === hostId);
        if (kept) entomb(all, kept);
      }
    } catch (error) {
      report(`relay: could not retire a removed phone's link: ${error}`);
    }
    // what could not be written, or was never on disk, must not stay live
    for (const link of links.values()) if (link.enrollment.client === client) entombLive(link);
  }

  return {
    /** Opens a link for every enrollment kept (a tombstone past its time is forgotten instead), and looks for old tombstones now and then. */
    start() {
      sweep();
      // a client removed while its link could not be retired (or by a Host from before #5750) is retired now
      for (const client of new Set(read().flatMap((e) => (e.retiredAt === undefined && removed(e.client) ? [e.client] : []))))
        retireClient(/** @type {string} */ (client));
      for (const e of read()) if (!links.has(e.hostId)) open(e);
      stopSweep ??= every(() => (follow(), sweep()), SWEEP_MS);
      stopWatch ??= watch(configDir, follow, report);
      // a change made while the links were opening and the watch not yet there
      follow();
    },
    /**
     * `host.relayEnroll`: keeps the app's credential and the pair root both ends derive from fresh X25519 keys of each (the
     * exchange rides the paired, authenticated Host connection), and opens the link. Enrolling the same Host id again replaces it.
     * `createOnly` (pairing by code, where the other Mac chose the host id): an id that is already enrolled is another client's link and is refused, never replaced.
     * @param {{ relayUrl: string, hostId: string, secret: string, pairId: string, appPub: string, appEphPub: string, client?: string }} p @param {{ createOnly?: boolean }} [o]
     */
    enroll(p, { createOnly = false } = {}) {
      if (closed) throw new Error('The Host is stopping.');
      // a client removed while its enrollment was on the way gets no link
      if (removed(p.client)) throw new Error('That client is not paired with this Host.');
      if (createOnly && !enrollmentsKnown(configDir)) throw new Error('The relay links kept on this Host cannot be read.');
      if (createOnly && (links.has(p.hostId) || read().some((e) => e.hostId === p.hostId)))
        throw new Error('That relay link is already there.');
      const sk = prim.randomBytes(32);
      const ephSk = prim.randomBytes(32);
      const root = c.deriveRoot(sk, fromBase64(p.appPub), ephSk, fromBase64(p.appEphPub), APP_ID, p.hostId, p.pairId);
      const enrollment = {
        relayUrl: p.relayUrl,
        hostId: p.hostId,
        secret: p.secret,
        pairId: p.pairId,
        root: toBase64(root),
        ...(p.client && { client: p.client }),
        ...(createOnly && !p.client && { kind: /** @type {const} */ ('controller') }),
      };
      if (links.has(p.hostId)) forgetLocal(p.hostId);
      write([...read().filter((e) => e.hostId !== p.hostId), enrollment]);
      open(enrollment);
      return { hostPub: toBase64(prim.x25519Base(sk)), hostEphPub: toBase64(prim.x25519Base(ephSk)) };
    },
    /** `host.relayForget`: drops one enrollment (the app removed the machine while it could still reach it). @param {{ hostId: string }} p */
    forget: (p) => ({ removed: forgetLocal(p.hostId) }),
    /**
     * Its controller was removed here: the link becomes a tombstone (kept on disk, so a restart keeps it), and the streams open on it end at both ends, so the other Mac's open connection closes and its next one hears the refusal. One already retired keeps its time. A link that is not a controller's (the Mac app's own, a phone's) is refused and left as it is.
     * @param {{ hostId: string }} p @returns {{ retired: boolean, refused?: 'not_controller' }}
     */
    retire({ hostId }) {
      // a file that cannot be read hides what is kept: nothing is made a tombstone or overwritten, and the reset stops on the throw
      if (!enrollmentsKnown(configDir)) throw new Error(`The relay links in ${fileOf(configDir)} cannot be read.`);
      const all = read();
      const kept = all.find((e) => e.hostId === hostId);
      // not on disk (never kept there): nothing can be kept as a tombstone, so a controller's link still open goes
      if (!kept) {
        const live = links.get(hostId);
        if (live && controllerOwned(live.enrollment)) forgetLocal(hostId);
        return { retired: false };
      }
      if (!controllerOwned(kept)) return { retired: false, refused: 'not_controller' };
      if (kept.retiredAt === undefined) entomb(all, kept);
      return { retired: true };
    },
    /**
     * A reset's controllers' links become tombstones together, then `commit` removes their records (./relayEnrollments.mjs `retireTogether`): the open links change only once both are done, so a reset that did not finish tells no Mac it was removed (#5752).
     * @template T @param {string[]} hostIds @param {() => T} commit @param {() => string[]} stillNamed @returns {T}
     */
    retireTogether(hostIds, commit, stillNamed) {
      let done;
      try {
        done = retireTogether(configDir, hostIds, now(), commit, stillNamed, report);
      } finally {
        // the open links take up what the file says now, whether the reset finished or not
        follow();
      }
      // a controller's link that was never on disk cannot be kept as a tombstone: it goes
      const kept = new Set(read().map((e) => e.hostId));
      for (const hostId of hostIds) {
        const live = links.get(hostId);
        if (live && !kept.has(hostId) && controllerOwned(live.enrollment)) forgetLocal(hostId);
      }
      sweep();
      return done;
    },
    /**
     * The fallback when `retire` could not write (a file that cannot be read): the controller's open link refuses from now on in this process, nothing written, and that is told (`unsaved`).
     * @param {{ hostId: string }} p
     */
    retireLive({ hostId }) {
      const link = links.get(hostId);
      if (!link || !controllerOwned(link.enrollment)) return { retired: false };
      entombLive(link);
      return { retired: true };
    },
    /** A client was removed here (`pairing.onForgotten`): the relay links it brought become tombstones, so a removed phone hears it and gives its own pair back (#5750). */
    retireClient,
    /**
     * The owner's device allowed a MoMo home here with a relay link (`host.clientAdd`, kind `home`): its lane is served from now on, under the root bound to this Host's own id.
     * @param {string} fingerprint the home key's @param {import('./momoTasks/linkRoot.mjs').HomeLink} link @param {string} hostId this Host's `host.challenge` id
     */
    keepHomeLink(fingerprint, link, hostId) {
      const root = toBase64(homeLinkRoot(link, hostId));
      const all = lanes().filter((l) => l.fingerprint !== fingerprint && l.linkId !== link.linkId);
      keepLanes([...all, { fingerprint, linkId: link.linkId, home: link.home, root }]);
      closeHome(link.linkId, 'The home was allowed again.');
    },
    /** That home key was removed: its lane is no longer served, and an open session on it ends now. @param {string} fingerprint */
    forgetHomeLink(fingerprint) {
      const all = lanes();
      const gone = all.filter((l) => l.fingerprint === fingerprint);
      if (gone.length === 0) return false;
      keepLanes(all.filter((l) => l.fingerprint !== fingerprint));
      for (const l of gone) closeHome(l.linkId, 'MoMo is no longer allowed here.');
      return true;
    },
    /** This Host's own relay credential for one of its relay ids, which MoMo's home dials another machine with (./momoTasks/relayDialler.mjs); never a tombstone's. @param {string} hostId */
    credentialOf(hostId) {
      const e = read().find((x) => x.hostId === hostId && x.retiredAt === undefined);
      return e ? { relayUrl: e.relayUrl, secret: e.secret } : null;
    },
    /** Hear each tombstone made or forgotten (the Host's audit record). @param {typeof tell} fn */
    onTombstone(fn) {
      tell = fn;
    },
    /** `host.relayStatus`: each enrollment's relay and connection state, never its secret. */
    status: () => ({
      links: [...links.values()].map(({ enrollment, relay, session }) => ({
        hostId: enrollment.hostId,
        relayUrl: enrollment.relayUrl,
        relay: relay.state,
        ...(enrollment.client && { client: enrollment.client }),
        ...(enrollment.retiredAt !== undefined && { retired: true }),
        session: session.state,
      })),
    }),
    /** The phone enrollments (those that name a client): where a push goes. Never the Mac app's, which has no push token. @returns {{ hostId: string, pairId: string, root: Uint8Array }[]} */
    pushTargets: () =>
      [...links.values()]
        .filter((l) => l.enrollment.client && l.enrollment.retiredAt === undefined)
        .map((l) => ({ hostId: l.enrollment.hostId, pairId: l.enrollment.pairId, root: fromBase64(l.enrollment.root) })),
    /** One push request on that enrollment's own relay link (P4); resolves with the relay's status. @param {string} hostId @param {{ pair: string, kind: string, ref: string, sealed?: string, card?: string, sealedBody?: string, sealedStamp?: string }} req */
    push(hostId, req) {
      const link = links.get(hostId);
      return link ? link.relay.pushRequest(req) : Promise.reject(new Error('That enrollment is gone'));
    },
    close() {
      closed = true;
      stopSweep?.();
      stopWatch?.();
      for (const id of [...homeSessions.keys()]) closeHome(id, 'The Host is stopping.');
      for (const { relay, session } of links.values()) {
        session.close('The Host is stopping.');
        relay.stop();
      }
      links.clear();
    },
  };
}
