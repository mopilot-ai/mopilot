// Mounts the real phone stack with a scripted Mac for new-session journey tests.
import { act, createElement, createRoot, flush } from './component-kit';
import { scripted } from './m3';
const appPath = '../../../mobile/src/MobileApp';
const { MobileApp } = await import(appPath);

export const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u', name: 'Dana' },
  pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
  selectedPair: 'p',
  error: null,
};
const mounted: any[] = [];
export async function mount(handler: (m: string, p: any) => unknown = () => undefined, props: any = {}, snap: any = online) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const s = scripted(
    (m, p) => handler(m, p) ?? (m === 'chats.recent' ? { chats: [{ id: 'c1', title: 'A chat', state: 'idle' }] } : undefined),
    snap,
  );
  s.runtime.start = async () => {};
  const listeners = new Set<() => void>();
  s.runtime.subscribe = (f: () => void) => (listeners.add(f), () => listeners.delete(f));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(MobileApp, { runtime: s.runtime, ...props })));
  await flush();
  const change = async (patch: object) => {
    s.state.snap = { ...s.state.snap, ...patch };
    await act(async () => listeners.forEach((f) => f()));
    await flush();
  };
  return { host, s, change };
}
