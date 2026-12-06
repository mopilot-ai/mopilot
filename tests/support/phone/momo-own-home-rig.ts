// An isolated phone runtime and real in-process Hosts for MoMo home routing and ownership tests.
import { mock } from 'node:test';
import { A, world } from '../momoHomeRealWorld.ts';
import { act, createElement, createRoot, flush } from './component-kit';
import { fixtureView } from './momo-screens';

export const deviceSealed = {
  store: { s: { value: null as string | null } } as Any,
  crypto: null as Any,
  newId: () => 'device-token-0001',
};
mock.module('../../../mobile/src/platform/momoPhoneHome.ts', {
  namedExports: {
    openPhoneHomeSealed: async () => ({ store: deviceSealed.store, crypto: deviceSealed.crypto, newId: deviceSealed.newId }),
  },
});
const hookPath = '../../../mobile/src/screens/momoPhone/useMomoHome';
const memoryPath = '../../../mobile/src/momoPhone/phoneHome/memory';
const { useMomoHome, forgetMomoHomeAnswers } = await import(hookPath);
const cachePath = '../../../mobile/src/screens/momoPhone/HomeCacheProvider';
const { HomeCacheContext } = await import(cachePath);
export const { openPhoneHomeMemory } = await import(memoryPath);

export type Any = any;
export const crypto = {
  key: async () => new Uint8Array(32).fill(5),
  randomBytes: (n: number) => new Uint8Array(n).fill(1),
  seal: (_k: Uint8Array, _n: Uint8Array, plain: Uint8Array, aad: string) =>
    Uint8Array.from([...new TextEncoder().encode(`${aad}|`), ...plain]),
  open: (_k: Uint8Array, _n: Uint8Array, box: Uint8Array, aad: string) =>
    new TextDecoder().decode(box).startsWith(`${aad}|`) ? box.slice(aad.length + 1) : null,
};
const sealedStore = () => {
  const s = { value: null as string | null };
  return { s, read: async () => s.value, write: async (v: string) => void (s.value = v), clear: async () => void (s.value = null) };
};

deviceSealed.store = sealedStore();
deviceSealed.crypto = crypto;

/** A runtime whose Mac says what `mac.hello` says (a throw is a Mac that does not answer) and whose Hosts are the world's real ones. */
export async function rig(
  t: Any,
  o: {
    hosts?: boolean;
    openFails?: boolean;
    user?: boolean;
    device?: boolean;
    noDirect?: boolean;
    pair?: string | null;
    cache?: boolean;
    silentMs?: number;
    enrolledHome?: boolean;
    accountInvited?: boolean;
    target?: { pairId: string; homeId: string };
  } = {},
) {
  forgetMomoHomeAnswers();
  const w = await world(t, { second: true });
  await w.a.home.start(A);
  const sendCalls: { machineId: string; params: object }[] = [];
  const mac = { hello: (): unknown => ({ capabilities: { momo: true, momoHome: true } }), viewCalls: 0, viewFails: false };
  const hostCalls: string[] = [];
  const listeners = new Set<() => void>();
  const records =
    o.hosts === false ? [] : w.machines.map((m: Any) => ({ machineId: m.id, name: m.name, hostKey: m.hostId, pairId: `p-${m.id}` }));
  const direct = {
    phones: {
      records: () => records,
      reachable: (id: string) => !w.down.has(id),
      agents: () => null,
      session: async (id: string) => ({
        request: async (method: string, params: object = {}) => {
          hostCalls.push(`${id}:${method}`);
          if (w.down.has(id)) throw new Error('The host is away');
          // This rig runs the Host's home handlers in process, without starting an agent.
          if (method === 'host.momoChat') return { chatId: 'claude:direct', epoch: 1 };
          if (method === 'chat.send') {
            sendCalls.push({ machineId: id, params });
            return { sent: true };
          }
          return w.overrides.get(id)?.(method, params) ?? w.asHost(id, method, params);
        },
      }),
    },
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  };
  const view = structuredClone(fixtureView().view);
  view.home.machineName = 'From the Mac';
  if (o.enrolledHome) view.home.homeMachineId = A.homeId;
  const events = new Set<(e: Any) => void>();
  const runtime: Any = {
    snapshot: () => ({ user: o.user === false ? null : { id: 'a1' }, selectedPair: o.pair === undefined ? 'p1' : o.pair }),
    subscribe: () => () => undefined,
    onEvent: (fn: (e: Any) => void) => (events.add(fn), () => void events.delete(fn)),
    ...(o.noDirect ? {} : { direct }),
    request: async (method: string) => {
      if (method === 'machine.hello') return mac.hello();
      if (method === 'momo.home.view') {
        mac.viewCalls++;
        if (mac.viewFails) throw new Error('view failed');
        return { view };
      }
      throw new Error(`no ${method}`);
    },
  };
  const store = sealedStore();
  let ids = 0;
  const storage = { unavailable: o.openFails };
  const open = async () => {
    if (storage.unavailable) throw new Error('keychain locked');
    return { store, crypto, newId: () => `token-${++ids}` };
  };
  const out: { last: Any } = { last: null };
  /** What the phone kept for MoMo's home: a fake home cache the screens save to. */
  const saved: { at: Any; copy: Any }[] = [];
  const cache: Any = {
    load: async () => ({ status: 'none' }),
    save: async (at: Any, copy: Any) => void saved.push({ at, copy }),
  };
  const access = {
    get: async () => cache,
    mark: async () => undefined,
    stamps: async () => ({ view: () => true, stamp: () => true }),
    forgetScope: async () => undefined,
  };
  const Probe = ({ online }: { online: boolean }) => {
    out.last = useMomoHome(runtime, online, o.device ? undefined : open, o.silentMs ?? 30, o.accountInvited, o.target);
    return null;
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = async (online = true) => {
    await act(async () =>
      root.render(
        o.cache
          ? createElement(HomeCacheContext.Provider, { value: access }, createElement(Probe, { online }))
          : createElement(Probe, { online }),
      ),
    );
    for (let i = 0; i < 6; i++) await flush();
  };
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const invited = async () => (await openPhoneHomeMemory({ store, crypto, user: 'a1' })).invited.read();
  const known = async () => (await openPhoneHomeMemory({ store, crypto, user: 'a1' })).known();
  return { w, mac, out, show, hostCalls, sendCalls, storage, store, invited, runtime, listeners, saved, view, known, events, records };
}
