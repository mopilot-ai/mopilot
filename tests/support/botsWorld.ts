// A bots service over an in-memory store with fake chats, for tests of what Bots keeps, loses or must never do.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refusedSend } from './refusedSend.ts';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../../electron/molly/store/index.cjs');
const { migrate } = require('../../electron/molly/store/migrations.cjs');
const { createMolly } = require('../../electron/molly/service.cjs');
const { registerMollyTools } = require('../../electron/molly/tools.cjs');
const { Registry } = require('../../electron/capabilities/contract/registry.cjs');

// ids never repeat, also in a world that opens another's store again
let seq = 0;

/** `again`: another world whose app closed; this one is the app opened again over its store, chats and folders. */
export function botsWorld(
  o: { moveHome?: any; at?: number; readPr?: any; stopChat?: any; agentName?: any; again?: any; pickAgent?: any; agentRuns?: any } = {},
) {
  let clock = o.at ?? o.again?.now() ?? new Date(2026, 11, 2, 10).getTime();
  const now = () => clock;
  const made = () => {
    const db = new DatabaseSync(':memory:');
    migrate(db);
    return createStore({ db, now, newId: () => `id-${++seq}` });
  };
  const store = o.again?.store ?? made();
  const root: string = o.again?.root ?? fs.mkdtempSync(path.join(os.tmpdir(), 'bots-hold-'));
  const records: Map<string, any> = o.again?.records ?? new Map<string, any>();
  const deleted: Set<string> = o.again?.deleted ?? new Set<string>();
  const sent: any[] = [];
  const errors: Error[] = [];
  const broadcasts: string[] = [];
  const state = {
    on: true,
    /** the harness refuses what is sent: true, or its words */
    failSend: false as boolean | string,
    /** the app is quitting */
    ending: false,
    working: new Set<string>(),
    awaiting: new Set<string>(),
    /** chats whose queue a pause holds */
    paused: new Set<string>(),
    /** chats with a card up: a permission request, or a question */
    cards: new Map<string, 'approval' | 'question'>(),
    /** chats the app does not follow now: their live state must not be read, which would make one */
    unfollowed: new Set<string>(),
    onSend: null as null | ((chatId: string) => void),
  };
  /** what waits in each chat's queue: a refused message stays there until it is taken back */
  const queues = new Map<string, any[]>();
  const chats = {
    records,
    isDeleted: (id: string) => deleted.has(id),
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex', nativeId: id }], updatedAt: now(), meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch }, updatedAt: now() });
      return true;
    },
  };
  const started = (id: string, options: any, kind: string) => {
    chats.patchMeta(id, options.meta);
    records.get(id).segments = [{ kind, nativeId: id }];
    return id;
  };
  const service = createMolly({
    enabled: () => state.on,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: {
      startCodex: (_cwd: string, _wt: any, options: any) => started(`chat-${++seq}`, options, 'codex'),
      startClaude: (_cwd: string, _wt: any, options: any) => started(`chat-${++seq}`, options, 'claude'),
      startAcp: (_basic: string, _cwd: string, _wt: any, options: any) => started(`chat-${++seq}`, options, `acp:${_basic}`),
    },
    controller: {
      state: {
        has: (id: string) => !state.unfollowed.has(id),
        get: (id: string) => {
          if (state.unfollowed.has(id)) throw new Error(`the live state of ${id} was made by reading it`);
          const card = state.cards.get(id);
          return {
            turn: state.working.has(id) ? 'running' : state.awaiting.has(id) ? 'awaitingUser' : 'idle',
            queue: queues.get(id) ?? [],
            approvals: card === 'approval' ? [{ id: 'a1', method: 'session/request_permission', params: {} }] : [],
            questions: card === 'question' ? [{ id: 'q1', status: 'pending' }] : [],
          };
        },
      },
      pauseHolds: (id: string) => state.paused.has(id),
      removeQueued: (id: string, qid: string) =>
        void queues.set(
          id,
          (queues.get(id) ?? []).filter((q) => q.id !== qid),
        ),
    },
    send: async (chatId: string, item: any) => {
      state.onSend?.(chatId);
      if (state.failSend) {
        queues.set(chatId, [item, ...(queues.get(chatId) ?? [])]);
        return refusedSend(item, typeof state.failSend === 'string' ? state.failSend : undefined);
      }
      sent.push({ chatId, text: JSON.stringify(item), item });
      return { action: 'started' };
    },
    prefs: () => ({ defaultHarness: 'codex', model: null, permission: 'default' }),
    broadcast: (channel: string) => void broadcasts.push(channel),
    fsOps: fs,
    now,
    newId: () => `id-${++seq}`,
    confinesRequests: () => true,
    moveHome: o.moveHome,
    stopChat: o.stopChat,
    agentName: o.agentName,
    pickAgent: o.pickAgent,
    agentRuns: o.agentRuns,
    ending: () => state.ending,
    ...(o.readPr ? { readPr: o.readPr } : {}),
    onError: (e: Error) => errors.push(e),
  });
  const registry = new Registry();
  registerMollyTools(registry, { service, owner: (ctx: any) => ctx.chatId });
  return {
    service,
    store,
    registry,
    records,
    deleted,
    sent,
    errors,
    broadcasts,
    root,
    state,
    queues,
    /** a chat's turn starts or ends, as the app's chat state publishes it */
    turn(id: string, running: boolean) {
      if (running) state.working.add(id);
      else state.working.delete(id);
      service.turnChanged(id);
    },
    tick: (ms: number) => (clock += ms),
    now,
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

export const callTool = async (w: any, chatId: string, name: string, args: any = {}) => {
  const r = await w.registry.invoke(chatId, 's', name, args);
  const blocks = (r.content ?? []).map((c: any) => c.text ?? '');
  return { ok: r.ok, text: [...blocks, r.error?.message ?? ''].join(''), blocks, error: r.error };
};
