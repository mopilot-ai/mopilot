// An in-memory share inbox and a queue over it whose computer, account and requests a test drives.
import './register.ts';
// the share queue is loaded by computed addresses and typed loosely: the root type check must not follow it into Expo's global types
type ShareAccount = any;
type ShareEntry = any;
type ShareStore = any;
const { createShareQueue } = await import(new URL('../../../mobile/src/share/queue.ts', import.meta.url).href);
const { ownerKey } = await import(new URL('../../../mobile/src/share/contract.ts', import.meta.url).href);

export const NOW = 1_800_000_000_000;
export const ITEM = 'aaaaaaaa-0000-4000-8000-000000000001';
export const OTHER = 'aaaaaaaa-0000-4000-8000-000000000002';

export const itemJson = (id: string, change: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    id,
    at: NOW / 1000,
    owner: ownerKey('user-1'),
    pairId: 'pair-1',
    chatId: 'claude:abc',
    text: 'Look at this',
    files: [],
    ...change,
  });

export function memoryStore() {
  const folders = new Map<string, { item: string | null; state: string | null; files: Record<string, string> }>();
  let targets: string | null = null;
  const store: ShareStore = {
    items: async () => [...folders].map(([folder, f]) => ({ folder, item: f.item, state: f.state })),
    readFile: async (folder, file) => {
      const data = folders.get(folder)?.files[file];
      if (data === undefined) throw new Error('missing file');
      return data;
    },
    writeState: async (folder, text) => {
      const held = folders.get(folder);
      if (held) held.state = text;
    },
    remove: async (folder) => void folders.delete(folder),
    readTargets: async () => targets,
    writeTargets: async (text) => void (targets = text),
    wipe: async () => {
      folders.clear();
      targets = null;
    },
  };
  return {
    store,
    folders,
    targets: () => targets,
    add(id: string, change: Record<string, unknown> = {}, files: Record<string, string> = {}, state: string | null = null) {
      folders.set(id, { item: itemJson(id, change), state, files });
    },
  };
}

export function queueRig() {
  const memory = memoryStore();
  const account: ShareAccount = { userId: 'user-1', online: 'pair-1', pairs: ['pair-1', 'pair-2'] };
  const sent: any[] = [];
  const uploads: any[] = [];
  const seen: ShareEntry[][] = [];
  const hooks = {
    idempotent: async (_pair: string): Promise<boolean | null> => true,
    upload: async (_file: any, progress: (a: number, b: number) => void, _signal: AbortSignal, _resume: any): Promise<string> => {
      progress(1, 2);
      progress(2, 2);
      return `att${uploads.length}`;
    },
    send: async (_params: any) => {},
    lost: (error: unknown) => error instanceof Error && error.message === 'Connection closed',
    now: () => NOW,
  };
  const queue = createShareQueue({
    store: memory.store,
    now: () => hooks.now(),
    account: () => ({ ...account }),
    idempotent: (pair) => hooks.idempotent(pair),
    upload: async (file, progress, signal, resume) => {
      uploads.push(file);
      return hooks.upload(file, progress, signal, resume);
    },
    send: async (params) => {
      await hooks.send(params);
      sent.push(params);
    },
    lost: (error) => hooks.lost(error),
    onChange: (entries) => seen.push(entries),
  });
  return { ...memory, account, queue, hooks, sent, uploads, seen };
}

export const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
};

/** Another item id: an id once sent or discarded is never an item again. */
export const another = (n: number) => `aaaaaaaa-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;

export const tick = () => new Promise((resolve) => setImmediate(resolve));
