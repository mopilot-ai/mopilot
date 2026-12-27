// The world Molly's IPC tests run in: the IPC module registered over a real store (or a damaged one), fake chats, a fake ChatStarter and controller, and the handlers keyed by channel, with every outside reader (gh, Slack, the account, the gateway) injectable.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../../electron/molly/store/index.cjs');
const { migrate } = require('../../electron/molly/store/migrations.cjs');
const { register } = require('../../electron/app/ipc/molly.cjs');

let seq = 0;
export function world({
  enabled = true as boolean | (() => boolean),
  realStarter = false,
  realStore = false,
  omitRoot = false,
  readStateFn = null as any,
  capabilities = null as any,
  defaults = false,
  sources = undefined as any,
  slackFetch = undefined as any,
  socket = undefined as any,
  timers = undefined as any,
  flags = undefined as any,
  webhook = undefined as any,
  gatewayView = undefined as any,
  run = undefined as any,
  sessions = undefined as any,
  orchestrator = undefined as any,
  reveal = undefined as any,
  /** makes the chats' controller (the app's own ChatController over these chats) instead of the fake that takes every message */
  controllerOf = undefined as any,
  now = undefined as any,
} = {}) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: now ?? (() => 1), newId: () => `id-${++seq}` });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-ipc-'));
  const records = new Map();
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex', nativeId: id }], updatedAt: 1, meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch }, updatedAt: 1 });
      return true;
    },
  };
  const starter = {
    startCodex(cwd: string, _wt: any, o: any) {
      const id = `codex-${++seq}`;
      chats.patchMeta(id, { ...o.meta });
      records.get(id)!.cwd = cwd;
      return id;
    },
    startClaude(cwd: string, _wt: any, o: any) {
      const id = `claude-${++seq}`;
      chats.patchMeta(id, { ...o.meta });
      records.get(id)!.cwd = cwd;
      return id;
    },
  };
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const broadcasts: any[] = [];
  const sent: any[] = [];
  const statePatches: any[] = [];
  const started: any[] = [];
  const live: any = {
    chats,
    gateway: gatewayView ? { view: () => gatewayView } : undefined,
    capabilities,
    sessions,
    orchestrator,
    codex: { startThread: async (o: any) => (started.push(['codex', o]), { thread: { id: `codex-real-${++seq}` } }) },
    claudeTurns: {
      registerSession: (...a: any[]) => started.push(['claude', ...a]),
      setOwn: (...a: any[]) => started.push(['own', ...a]),
    },
    acpTurns: { registerSession: (...a: any[]) => started.push(['acp', ...a]) },
    controller: controllerOf?.(chats) ?? {
      ref: (id: string) => ({ kind: records.get(id)?.segments.at(-1)?.kind ?? 'codex' }),
      state: { get: () => ({ turn: 'idle', queue: [] }), patch: (id: string, patch: any) => statePatches.push([id, patch]) },
      send: (_id: string, item: any) => (sent.push(item), { action: 'started', id: item.id }),
    },
  };
  const ipcMain = { handle: () => {} };
  const deps = {
    app: { getPath: () => dir },
    readState: readStateFn ?? (() => ({ prefs: { defaultHarness: 'codex', model: null, permission: 'default' } })),
    broadcastAll: (channel: string, payload?: any) => broadcasts.push({ channel, payload }),
    announceRunChat: () => {},
    live,
    shell: { showItemInFolder: reveal ?? (() => undefined) },
    // the Claude Code adapter takes the rule that keeps request chats apart
    claude: { alsoIsolate: () => undefined },
    run,
    handle: (channel: string, fn: (...args: any[]) => unknown) =>
      handlers.set(channel, async (...args: any[]) => {
        try {
          return { value: await fn(...args) };
        } catch (err: any) {
          return { error: { message: String(err?.message ?? err), code: err?.code ?? null } };
        }
      }),
  };
  const out = register(ipcMain, deps, {
    ...(defaults ? {} : { enabled: () => (typeof enabled === 'function' ? enabled() : enabled), fsOps: fs }),
    ...(realStarter ? {} : { createStarter: () => starter }),
    ...(realStore ? {} : { store }),
    ...(omitRoot ? {} : { root: path.join(dir, 'bots') }),
    ...(sources ? { sources } : {}),
    ...(slackFetch
      ? {
          fetch: slackFetch,
          WebSocket:
            socket ??
            class {
              addEventListener() {}
              send() {}
              close() {}
            },
          ...(timers ? { setTimer: (fn: () => void) => (timers.push(fn), { unref() {} }), clearTimer: () => {} } : {}),
          safeStorage: { encryptString: (t: string) => Buffer.from(t), decryptString: (b: Buffer) => b.toString() },
        }
      : {}),
    ...(flags ? { flag: (k: string) => flags.includes(k) } : {}),
    ...(webhook ? { webhook } : {}),
    ...(now ? { now } : {}),
    newId: () => `id-${++seq}`,
  });
  return { store, handlers, broadcasts, sent, started, statePatches, live, dir, ...out, chats };
}
