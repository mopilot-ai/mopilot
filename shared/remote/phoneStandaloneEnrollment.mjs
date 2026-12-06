// Owns one terminal pairing attempt until the phone proves and durably adopts the target Host.
import { phoneHostPublicKey } from './phoneHost.mjs';
import { toBase64 } from './envelope.mjs';
import { makeHostPairOffer } from './standaloneHostPair.mjs';

/**
 * @typedef {ReturnType<typeof import('./phoneHost.mjs').createPhoneHost>} Session
 * @typedef {Parameters<typeof import('./phoneHosts.mjs').createPhoneHosts>[0]} Ports
 * @typedef {ReturnType<Ports['lane']>} Lane
 */

/** @param {Pick<Ports, 'prim' | 'vault' | 'relayUrl' | 'deviceName'> & { lane: () => Lane, records: () => Record<string, any>, pairingSessions: Map<string, Session>, makeSession: (id: string, record: object, ed: Awaited<ReturnType<Ports['vault']['getIdentity']>>['ed']) => Session, adopt: (id: string, record: object, session: Session) => void }} o */
export function createStandaloneEnrollment(o) {
  return async (/** @type {AbortSignal} */ signal) => {
    const identity = await o.vault.getIdentity();
    // A legacy desktop may remove its phone's client key and all its links. Terminal enrollments do not share it.
    const ed = o.prim.edKeypair();
    const offer = makeHostPairOffer({
      prim: o.prim,
      publicKey: phoneHostPublicKey(ed.pk),
      name: o.deviceName(),
      relayUrl: o.relayUrl,
    });
    let ended = false;
    const live = () => !ended && !signal.aborted && Date.now() < offer.expiresAt;
    const check = () => {
      if (!live()) throw new Error('This pairing ended. Make a new pairing code.');
    };
    check();
    const lane = o.lane();
    if (!lane.connected()) await lane.connect();
    check();
    let committed = false;
    let finalizing = false;
    let probe = /** @type {Session | undefined} */ (undefined);
    const revoke = (/** @type {Lane} */ via, /** @type {string} */ host) =>
      via.request({ t: 'host.revoke', host }).catch(() => console.warn('Could not revoke a direct Host pairing link.'));
    const finish = () => {
      clearTimeout(expiry);
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      if (ended || finalizing || committed) return;
      ended = true;
      finish();
      probe?.close();
      void revoke(lane, offer.relay.host);
    };
    const expiry = setTimeout(cancel, Math.max(0, offer.expiresAt - Date.now()));
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await lane.request({ t: 'host.register', ...offer.relay });
      check();
    } catch (error) {
      finish();
      await revoke(lane, offer.relay.host);
      throw error;
    }
    return {
      code: offer.input,
      async accept(/** @type {string} */ reply) {
        check();
        if (committed || probe) throw new Error('This pairing is already in use.');
        const record = offer.open(reply);
        const before = Object.values(o.records()).find((h) => h.hostKey === record.hostKey);
        const machineId = before?.machineId ?? record.machineId;
        const session = o.makeSession(machineId, record, ed);
        probe = session;
        o.pairingSessions.set(record.pairId, session);
        try {
          const active = o.lane();
          if (!active.connected()) await active.connect();
          // The target prints its reply after keeping the link, which can precede the relay's live socket.
          const until = Date.now() + 5_000;
          for (;;) {
            check();
            const listed = /** @type {{ hosts?: { host: string, pair: string, online: boolean }[] }} */ (
              await active.request({ t: 'host.list' })
            );
            if (listed?.hosts?.some((h) => h.host === record.hostId && h.pair === record.pairId && h.online)) break;
            if (Date.now() >= until) throw new Error('The target Host has not connected to the relay yet.');
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
          check();
          const hello = await session.connect();
          check();
          finalizing = true;
          const kept = { ...record, machineId, features: hello.features, authEd: { pk: toBase64(ed.pk), sk: toBase64(ed.sk) } };
          try {
            await o.vault.putHost(machineId, kept, identity.phoneId, before?.hostId ?? null);
          } catch (error) {
            ended = true;
            finish();
            await revoke(active, record.hostId);
            throw error;
          }
          committed = true;
          finish();
          o.pairingSessions.delete(record.pairId);
          o.adopt(machineId, kept, session);
          if (before) void revoke(active, before.hostId);
          return { machineId, name: kept.name };
        } finally {
          finalizing = false;
          o.pairingSessions.delete(record.pairId);
          if (!committed) session.close();
          probe = undefined;
          if (!live()) cancel();
        }
      },
    };
  };
}
