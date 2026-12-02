// The rig of the phone-composed home's tests: the phone's own home over the world's real in-process Hosts (their handlers), with sealed memory in memory. The phone sources load by variable path so the node typecheck does not pull the phone's React types in.
import { world } from '../momoHomeRealWorld.ts';
import { waitFor } from '../waitFor.ts';

const composePath = '../../../mobile/src/momoPhone/phoneHome/compose';
const memoryPath = '../../../mobile/src/momoPhone/phoneHome/memory';
const transportPath = '../../../mobile/src/momoPhone/transport';
export const { createPhoneHome } = await import(composePath);
export const { openPhoneHomeMemory } = await import(memoryPath);
export const { VIEW_METHOD, INTENT_METHOD, CHANGED_EVENT } = await import(transportPath);

const key = new Uint8Array(32).fill(5);
export const crypto = {
  key: async () => key,
  randomBytes: (n: number) => new Uint8Array(n).fill(1),
  seal: (_k: Uint8Array, _n: Uint8Array, plain: Uint8Array, aad: string) =>
    Uint8Array.from([...new TextEncoder().encode(`${aad}|`), ...plain]),
  open: (_k: Uint8Array, _n: Uint8Array, box: Uint8Array, aad: string) =>
    new TextDecoder().decode(box).startsWith(`${aad}|`) ? box.slice(aad.length + 1) : null,
};
export const sealedStore = () => {
  const s = { value: null as string | null };
  return { s, read: async () => s.value, write: async (v: string) => void (s.value = v), clear: async () => void (s.value = null) };
};

/** The phone over the world's Hosts: each machine is one session whose requests reach that Host's real handlers. */
export async function phoneOn(
  w: Awaited<ReturnType<typeof world>>,
  store = sealedStore(),
  up: (id: string) => boolean = () => true,
  enrolled?: string[],
  sessionOver: object = {},
  /** Holds a Host request until the promise it returns settles: a machine that is slow to answer, with no wall-clock sleep. */
  hold?: (method: string) => Promise<unknown> | undefined,
) {
  const memory = await openPhoneHomeMemory({ store, crypto, user: 'u1' });
  const sent: { id: string; method: string }[] = [];
  /** Requests that have gone out and not answered, and the grants that were answered (every machine is told the account may see MoMo, then the home is looked at again). */
  let pending = 0;
  let granted = 0;
  const records = w.machines
    .filter((m: any) => !enrolled || enrolled.includes(m.id))
    .map((m: any) => ({ machineId: m.id, name: m.name, hostKey: m.hostId }));
  const sessions = {
    records: () => records,
    reachable: (id: string) => (up(id) ? true : false),
    agents: () => null,
    ...sessionOver,
    session: async (id: string) => {
      if (!up(id)) throw new Error('Could not reach the machine.');
      return {
        request: async (method: string, params: object = {}) => {
          sent.push({ id, method });
          pending++;
          try {
            await hold?.(method);
            const over = w.overrides.get(id)?.(method, params);
            return over !== undefined ? over : await w.asHost(id, method, params);
          } finally {
            pending--;
            if (method === 'host.momoGrant') granted++;
          }
        },
      };
    },
  };
  const home = createPhoneHome({
    sessions,
    account: () => 'a1',
    onChange: () => () => undefined,
    memory,
    newId: () => 'phone-turn-1',
    now: () => w.clock.at,
    every: () => () => undefined,
  });
  // the hook starts it in an effect
  home.start();
  /**
   * Resolves once the phone has gone quiet by what it has asked, not by a time: every reachable machine has answered the grant (whose answer is
   * followed by a fresh look), no request is out, and nothing new was sent across consecutive event-loop turns (between requests the home runs
   * on microtasks only, which one turn drains), so a slow machine cannot make the phone look settled while a look is still to come.
   */
  const idle = () => {
    let calm = 0;
    let at = -1;
    const machines = records.filter((r: { machineId: string }) => up(r.machineId)).length;
    return waitFor(() => {
      calm = pending === 0 && granted >= machines && sent.length === at ? calm + 1 : 0;
      at = sent.length;
      return calm >= 3;
    }, 'the phone to have nothing left to ask');
  };
  return { home, memory, sent, store, idle };
}

/** The codes of the problems the phone's own view carries. */
export const problemsOf = async (p: any) =>
  (((await p.home.channel.request(VIEW_METHOD, {})) as any).view.problems as any[]).map((x) => x.code);
