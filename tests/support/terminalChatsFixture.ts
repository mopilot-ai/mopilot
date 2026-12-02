// A terminal chats service over fakes (store in a temp folder, pty, clock, timers), shared by tests/terminalChats*.test.ts.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { TerminalChats } = require('../../electron/harness/terminal/chats.cjs');
const { TerminalStore } = require('../../electron/harness/terminal/store.cjs');

export const KEY = 'terminal:claude:s1';

export function timers() {
  const pending = new Map<number, () => void>();
  let id = 0;
  return {
    setTimeout: (fn: () => void) => (pending.set(++id, fn), id),
    clearTimeout: (n: number) => pending.delete(n),
    setInterval: (fn: () => void) => (pending.set(++id, fn), id),
    clearInterval: (n: number) => pending.delete(n),
    run: () => [...pending.entries()].forEach(([, fn]) => fn()),
    size: () => pending.size,
  };
}

export function fixture({
  users = [] as unknown[],
  platform = 'darwin',
  spawnThrows = false,
  env = undefined as undefined | ((agent: string) => Record<string, string>),
  resumable = undefined as undefined | ((agent: string, id: string) => boolean),
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'term-chats-'));
  const store = new TerminalStore(path.join(dir, 'terminal-chats'));
  const spawned: { id: string; opts: any; handlers: any }[] = [];
  const written: string[] = [];
  const killed: string[] = [];
  const pty = {
    spawn: (id: string, opts: any, handlers: any) => {
      if (spawnThrows) throw new Error('ENOENT spawn claude');
      spawned.push({ id, opts, handlers });
    },
    write: (_id: string, d: string) => written.push(d),
    resize: (id: string, c: number, r: number) => written.push(`resize ${id} ${c}x${r}`),
    kill: (id: string) => (killed.push(id), true),
  };
  const sent: { channel: string; payload: any }[] = [];
  const notes: any[] = [];
  const unread: string[] = [];
  let viewing = false;
  const t = timers();
  const deferred: (() => void)[] = [];
  let now = 1000;
  const chats = new TerminalChats({
    store,
    pty,
    scripts: () => ({ sh: '/h/hook.sh', ps1: 'C:\\h\\hook.ps1' }),
    users: () => users,
    shell: () => '/bin/zsh',
    env,
    resumable,
    broadcast: (channel: string, payload: any) => sent.push({ channel, payload }),
    notify: (kind: string, chatId: string, opts: any) => notes.push({ kind, chatId, ...opts }),
    viewing: () => viewing,
    markUnread: (id: string) => unread.push(id),
    platform,
    now: () => now,
    timers: t,
    defer: (fn: () => void) => deferred.push(fn),
  });
  return {
    dir,
    store,
    chats,
    spawned,
    written,
    killed,
    sent,
    notes,
    unread,
    timers: t,
    view: (on: boolean) => (viewing = on),
    /** the end of the tick: gathered output goes out */
    flushTick: () => deferred.splice(0).forEach((fn) => fn()),
    tick: (ms: number) => (now += ms),
    events: (...lines: unknown[]) => fs.appendFileSync(store.eventsFile(KEY), lines.map((l) => `${JSON.stringify(l)}\n`).join('')),
  };
}
