// An in-memory widget store and a widgets controller over it whose account, computers, replies and switches a test drives.
import './register.ts';
// loaded by computed addresses and typed loosely: the root type check must not follow the phone modules into Expo's global types
const { createWidgets } = await import(new URL('../../../mobile/src/widgets/controller.ts', import.meta.url).href);
const contract = await import(new URL('../../../mobile/src/widgets/contract.ts', import.meta.url).href);
const { ownerKey } = await import(new URL('../../../mobile/src/share/contract.ts', import.meta.url).href);

export { contract, ownerKey };
export const NOW = 1_800_000_000_000;
export const SECONDS = NOW / 1000;
export const OWNER: string = ownerKey('user-1');
export const tick = () => new Promise((resolve) => setImmediate(resolve));

export function memoryFiles() {
  const files = new Map<string, string>();
  const log: string[] = [];
  const store = {
    list: async (folder: string) => [...files].filter(([name]) => name.startsWith(`${folder}/`)).map(([name, text]) => ({ name, text })),
    read: async (name: string) => files.get(name) ?? null,
    write: async (name: string, text: string) => void files.set(name, text),
    remove: async (name: string) => void files.delete(name),
    wipe: async () => {
      log.push('wipe');
      files.clear();
    },
    reload: async () => void log.push('reload'),
  };
  return { files, log, store };
}

export function widgetRig(options: { titles?: boolean | null; key?: boolean; soonMs?: number; clock?: boolean } = {}) {
  const memory = memoryFiles();
  const listeners = new Set<() => void>();
  const events = new Set<(event: unknown) => void>();
  const fired: Record<string, (...args: any[]) => void> = {};
  const offs: string[] = [];
  const hear = (name: string) => (listener: (...args: any[]) => void) => {
    fired[name] = listener;
    return () => void offs.push(name);
  };
  const state: any = {
    phase: 'online',
    user: { id: 'user-1' },
    selectedPair: 'pair-1',
    generation: 1,
    pairs: [{ pairId: 'pair-1' }, { pairId: 'pair-2' }],
  };
  const choice = { titles: options.titles === undefined ? true : options.titles, key: options.key !== false };
  const calls: string[] = [];
  const replies: Record<string, (params: any) => unknown> = {
    'chats.recent': () => ({
      chats: [
        { id: 'claude:abc', title: ' Fix login ', state: 'waiting', at: NOW - 60_000 },
        { id: 'thread-2', title: 'Ship it', state: 'waiting', at: NOW - 30_000 },
        { id: 'acp:x:3', title: 'Done one', state: 'idle', at: NOW },
      ],
    }),
    'push.settings.get': () => ({ titlesInPush: true }),
    'usage.get': () => ({
      scope: 'local',
      accounts: [
        {
          harness: 'claude',
          account: 'a',
          label: 'Work',
          active: true,
          state: 'available',
          windows: [{ label: 'Weekly', usedPercent: 40, resetsAt: SECONDS + 100, resetsText: null, at: NOW, stale: false }],
        },
      ],
    }),
  };
  const runtime = {
    snapshot: () => ({ ...state }),
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    onEvent(fn: (event: unknown) => void) {
      events.add(fn);
      return () => void events.delete(fn);
    },
    request: async (method: string, params: unknown) => {
      calls.push(method);
      return replies[method](params);
    },
  };
  const widgets = createWidgets({
    runtime,
    store: memory.store,
    titles: () => choice.titles,
    onTitles: hear('titles'),
    onComputerTitles: hear('computer'),
    sealer: async (pairId: string) => (choice.key ? (ref: string, title: string) => `sealed(${pairId},${ref},${title.length})` : null),
    foreground: hear('front'),
    leaving: hear('leaving'),
    ...(options.clock === false ? {} : { now: () => NOW }),
    ...(options.soonMs === undefined ? {} : { soonMs: options.soonMs }),
  });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
    await widgets.settled();
    for (let i = 0; i < 5; i++) await tick();
  };
  const snapshot = (pairId: string) => contract.parseSnapshot(memory.files.get(contract.computerFile(pairId)) ?? null);
  const push = (ref: string, extra: Record<string, unknown> = {}) =>
    memory.files.set(`pushes/${ref}.json`, contract.pushText({ owner: OWNER, ref, needs: true, at: SECONDS - 10, ...extra }));
  return {
    ...memory,
    widgets,
    state,
    choice,
    calls,
    replies,
    listeners,
    events,
    fired,
    offs,
    settle,
    snapshot,
    push,
    gate: () => contract.parseGate(memory.files.get('gate.json') ?? null),
    change: async (next: Record<string, unknown>) => {
      Object.assign(state, next);
      for (const fn of [...listeners]) fn();
      await settle();
    },
  };
}
