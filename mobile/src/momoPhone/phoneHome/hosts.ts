// What MoMo's home needs of its machines, from the phone's own Host sessions (shared/remote/phoneHosts.mjs): the machines the phone holds an enrollment with, one request on a machine's session, and the grant that tells a Host the signed-in account may see MoMo. The shared home (shared/momoHomeReal.mjs) runs on this the way it runs on the Mac's machines service.
import type { createRealHome } from '../../../../shared/momoHomeReal.mjs';
import { createEntitlementClient } from '../../../../shared/momoEntitlementClient.mjs';
import { say } from '../say';
import { HANDED_OFF_METHODS } from './handOff';
import { GRANT_EVERY_MS } from './grants';

type Hosts = Parameters<typeof createRealHome>[0]['hosts'];
type Machine = ReturnType<Hosts['machines']>[number];

type Session = { request: (method: string, params?: object) => Promise<unknown> };
/** The part of the phone's Host sessions this reads. */
export type PhoneSessions = {
  records(): { machineId: string; name: string; hostKey?: string; pairId?: string }[];
  reachable(machineId: string): boolean | null;
  agents(machineId: string): { id: string; label: string; state: 'ready' | 'signin' | 'missing' }[] | null;
  session(machineId: string): Promise<Session>;
};

/**
 * The agents of a machine as the shared home reads them. A machine whose agents the phone has not read yet reads as having one that works: the shared rules
 * would otherwise call the whole home signed out, a cause nobody read. The phone says nothing of which agents are signed in there (compose.ts takes the names out).
 */
const agentsOf = (list: ReturnType<PhoneSessions['agents']>) =>
  list === null
    ? [{ id: 'claude', name: 'Claude', installed: true, signedIn: true }]
    : list.map((a) => ({ id: a.id, name: a.label, installed: a.state !== 'missing', signedIn: a.state === 'ready' }));

/**
 * @param o.sessions the phone's Host sessions
 * @param o.account the signed-in account's id, or null when nobody is signed in (nothing is granted then)
 * @param o.onChange tells when a machine's answer changed (a machine came back, went away)
 * @param o.entitlement the account service's token for one Host (#5619); without it (or for a Host whose id the phone does not know) the grant goes alone and the Host says why
 */
export function phoneMomoHosts(o: {
  sessions: PhoneSessions;
  account: () => string | null;
  onChange: (fn: () => void) => () => void;
  entitlement?: (hostId: string) => Promise<{ entitlement: string; expiresAt: number }>;
  now?: () => number;
}): Hosts & { grant: (id: string) => Promise<void> } {
  /** The token held for each account and Host, kept and refreshed by the shared client the Mac uses too. */
  const clients = new Map<string, ReturnType<typeof createEntitlementClient>>();
  const grantParams = (account: string, hostId: string | undefined) => {
    const grant = { account, features: ['momo'] };
    const fetch = o.entitlement;
    if (!hostId || !fetch) return Promise.resolve(grant);
    const key = JSON.stringify([account, hostId]);
    let client = clients.get(key);
    if (!client) {
      let held: { entitlement: string; expiresAt: number } | null = null;
      client = createEntitlementClient({
        hostId,
        fetchEntitlement: fetch,
        now: o.now ?? Date.now,
        store: { get: () => held, set: (v) => void (held = v) },
      });
      clients.set(key, client);
    }
    return client.grantParams(grant);
  };
  const machines = (): Machine[] =>
    o.sessions.records().map((r) => ({
      id: r.machineId,
      hostId: r.hostKey,
      name: r.name,
      isThisDevice: false,
      // not heard yet counts as reachable: the look is what finds out, and it gives up on its own
      reachable: o.sessions.reachable(r.machineId) !== false,
      current: true,
      // the phone cannot tell whether a machine sleeps or runs for a cloud: no cost is claimed for it
      stays: 'on' as const,
      setUp: true,
      hasHost: true,
      agents: agentsOf(o.sessions.agents(r.machineId)),
    }));
  const enrollment = (id: string) => o.sessions.records().find((r) => r.machineId === id);
  const scope = (id: string) => JSON.stringify([o.account(), enrollment(id)?.hostKey, enrollment(id)?.pairId]);
  const now = o.now ?? Date.now;
  const proved = new Map<string, { scope: string; until: number }>();
  const granting = new Map<string, { scope: string; ready: Promise<void> }>();
  const request = async (id: string, expected: string, method: string, params: object) => {
    if (!o.account() || !enrollment(id) || scope(id) !== expected) throw new Error(say('openedElsewhere'));
    const session = await o.sessions.session(id);
    if (!enrollment(id) || scope(id) !== expected) throw new Error(say('openedElsewhere'));
    const result = await session.request(method, params);
    if (!enrollment(id) || scope(id) !== expected) throw new Error(say('openedElsewhere'));
    return result;
  };
  function prove(id: string, force: boolean): Promise<void> {
    const account = o.account();
    if (!account) return Promise.resolve();
    const owner = scope(id);
    const pending = granting.get(id);
    if (pending?.scope === owner) return pending.ready;
    const kept = proved.get(id);
    if (!force && kept?.scope === owner && kept.until > now()) return Promise.resolve();
    proved.delete(id);
    const ready = grantParams(account, enrollment(id)?.hostKey)
      .then((params) => request(id, owner, 'host.momoGrant', params))
      .then((answer) => {
        if (scope(id) !== owner) throw new Error(say('openedElsewhere'));
        if ((answer as { granted?: unknown } | null)?.granted !== true) throw new Error(say('momoIsnTReachable'));
        proved.set(id, { scope: owner, until: now() + GRANT_EVERY_MS });
      })
      .finally(() => {
        if (granting.get(id)?.ready === ready) granting.delete(id);
      });
    granting.set(id, { scope: owner, ready });
    return ready;
  }
  return {
    machines,
    async call(id, method, params = {}) {
      if (HANDED_OFF_METHODS.includes(method)) throw new Error(`${method} is not sent from a phone.`);
      const owner = scope(id);
      // A look reveals presence only. A grant for a different account on this Host is never authority to read its data.
      if (method !== 'host.momoHomeLook') await prove(id, false);
      return request(id, owner, method, params);
    },
    grant: (id: string, how?: { force?: boolean }) => prove(id, how?.force ?? true),
    onChange: o.onChange,
  };
}
