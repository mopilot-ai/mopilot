// A Molly world whose bots talk over the real peer message service: bot records on a real store, chats with a permission each, a fake controller that records what peer messages deliver, and the groups built on both.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../../electron/molly/store/index.cjs');
const { migrate } = require('../../electron/molly/store/migrations.cjs');
const { createMolly } = require('../../electron/molly/service.cjs');
const { createBotGroups } = require('../../electron/molly/groups.cjs');
const { PeerMessageService } = require('../../electron/session/peerMessages.cjs');
const { chatPermission } = require('../../electron/session/peerHold.cjs');

export async function mollyPeerWorld(o: { molly: string; scout: string; peers?: boolean }) {
  let seq = 0;
  let clock = 1_000_000;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec('PRAGMA foreign_keys = ON');
  const store = createStore({ db, now: () => clock, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-peer-'));
  const records = new Map<string, any>();
  const sent: any[] = [];
  const inbox: any[] = [];
  const states = new Map<string, any>();
  const folders = new Map<string, string>();
  let strict = true;
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex' }], updatedAt: 1, meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch } });
      return true;
    },
  };
  const stateOf = (id: string) => states.get(id) ?? { turn: 'idle', queue: [] };
  const controller = {
    state: { get: stateOf },
    send: (chatId: string, item: any) => (inbox.push({ chatId, item }), { action: 'started', id: item.id }),
    sendNow: () => true,
    removeQueued: () => {},
    peerCapabilities: () => ({ steer: true }),
  };
  const prefs = () => ({ defaultHarness: 'codex', permission: 'default' });
  const peers = new PeerMessageService({
    file: path.join(root, 'peer-messages.json'),
    controller,
    exists: (id: string) => records.has(id),
    authorize: (source: string) => ({ sourceTurnId: stateOf(source).inputToken ?? null }),
    gate: () => null,
    permission: (id: string) => chatPermission({ config: records.get(id)?.meta?.config, prefs: prefs(), session: states.get(id) }),
    titles: async () => new Map(),
  });
  const service = createMolly({
    enabled: () => true,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: {
      startCodex(cwd: string, _wt: any, options: any) {
        const id = `chat-${++seq}`;
        folders.set(id, cwd);
        chats.patchMeta(id, { ...options.meta, config: { permission: options.permission } });
        return id;
      },
    },
    controller,
    send: async (chatId: string, item: any) => (sent.push({ chatId, item }), { action: 'started' }),
    prefs,
    broadcast: () => {},
    fsOps: fs,
    // the fixture's chats stand in for a harness that keeps request chats apart
    confinesRequests: () => true,
    now: () => clock,
    newId: () => `id-${++seq}`,
  });
  const groups = createBotGroups({
    ...service.internals,
    peers: () => (o.peers === false ? null : peers),
    broadcast: () => {},
    now: () => clock,
    onError: (e: Error) => {
      if (strict) throw e;
    },
  });
  const a = service.createBot({ name: 'Molly', permission: o.molly });
  const b = service.createBot({ name: 'Scout', permission: o.scout });
  const { chatId: homeA } = await service.internals.botChats.ensureHome(a);
  sent.length = 0;
  return {
    service,
    store,
    groups,
    peers,
    records,
    sent,
    a,
    b,
    homeA,
    cwd: (chatId: string) => folders.get(chatId)!,
    expectErrors: () => (strict = false),
    delivered: (chatId: string) => inbox.filter((x) => x.chatId === chatId).map((x) => x.item),
    setPermission: (chatId: string, permission: string) => (records.get(chatId).meta.config = { permission }),
    /** The receiving chat starts the turn a request makes: what it sends next continues that chain. */
    async takes(out: any) {
      states.set(out.chatId, { turn: 'running', queue: [], inputToken: `pending-${out.messageId}` });
    },
    tick: (ms: number) => (clock += ms),
    done: () => {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
