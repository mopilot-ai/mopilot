// A real Molly service on a real store over a temporary folder, with fake chats, a clock the test moves and sends it can refuse: what the background rhythms' tests run in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { refusedSend } from './refusedSend.ts';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../../electron/molly/store/index.cjs');
const { migrate } = require('../../electron/molly/store/migrations.cjs');
const { createMolly } = require('../../electron/molly/service.cjs');

export function world(o: { readPr?: (url: string, cwd: string) => Promise<any>; at?: number } = {}) {
  let seq = 0;
  let clock = o.at ?? new Date(2026, 11, 2, 10).getTime();
  const now = () => clock;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-rhythms-'));
  const records = new Map<string, any>();
  const working = new Set<string>();
  const sent: any[] = [];
  const marked: any[] = [];
  const opened: any[] = [];
  const errors: Error[] = [];
  let failSend = false;
  /** What happens to the chat's turn while a message is on its way to it. */
  let whileSending: ((chatId: string) => void) | null = null;
  let ending = false;
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex', nativeId: id }], updatedAt: now(), meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch }, updatedAt: now() });
      return true;
    },
  };
  const starter = {
    startCodex(_cwd: string, _wt: any, options: any) {
      const id = `codex-${++seq}`;
      opened.push(options);
      chats.patchMeta(id, { ...options.meta });
      return id;
    },
  };
  let readPr =
    o.readPr ??
    (async () => ({ state: 'OPEN', head: 'h1', pending: 1, checks: 1, checksPassed: false, mergeable: 'MERGEABLE', events: [] }));
  const service: any = createMolly({
    enabled: () => true,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: starter,
    controller: { state: { get: (id: string) => ({ turn: working.has(id) ? 'running' : 'idle', queue: [] }) } },
    send: async (chatId: string, item: any) => {
      whileSending?.(chatId);
      if (failSend) {
        // as in the app: a message the agent refuses ends the chat's turn before the sender hears why
        service.turnEnded(chatId, { completed: false });
        return refusedSend(item, 'send failed');
      }
      sent.push({ chatId, text: item.content?.[0]?.text ?? item.text ?? JSON.stringify(item) });
      return { action: 'started' };
    },
    prefs: () => ({ defaultHarness: 'codex', model: 'gpt', permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now,
    newId: () => `id-${++seq}`,
    readPr: (url: string, cwd: string) => readPr(url, cwd),
    markUnattended: (chatId: string, scheduled: any) => marked.push({ chatId, scheduled }),
    onError: (e: Error) => errors.push(e),
    ending: () => ending,
  });
  const bot = service.createBot({ name: 'Molly' });
  return {
    service,
    store,
    records,
    working,
    sent,
    marked,
    opened,
    errors,
    root,
    bot,
    tick: (ms: number) => (clock += ms),
    setRead: (fn: typeof readPr) => (readPr = fn),
    failSends: (v: boolean) => (failSend = v),
    whileSending: (fn: typeof whileSending) => (whileSending = fn),
    quit: () => (ending = true),
    /** The service a restart of the app would make over the same store. */
    restarted: () =>
      createMolly({
        enabled: () => true,
        openStore: () => store,
        dir: root,
        root,
        chats,
        chatStarter: starter,
        controller: { state: { get: () => ({ turn: 'idle', queue: [] }) } },
        send: async () => ({ action: 'started' }),
        prefs: () => ({}),
        broadcast: () => {},
        fsOps: fs,
        now,
      }),
    texts: () => sent.map((x) => JSON.stringify(x)),
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
