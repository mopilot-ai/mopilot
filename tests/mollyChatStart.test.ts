// A bot's chats at their edges: each harness family starts one, an archived or deleted chat is not reused, a running chat reports work, and a failed first-run message does not lose the chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refusedSend } from './support/refusedSend.ts';

const require = createRequire(import.meta.url);
const { createBotChats } = require('../electron/molly/chats.cjs');

let seq = 0;
function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-chats-'));
  const records = new Map<string, any>();
  const chats = {
    records,
    isDeleted: (id: string) => records.get(id)?.deleted === true,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex', nativeId: id }], meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch }, updatedAt: ++seq });
      return true;
    },
  };
  const started: any[] = [];
  const stub = (prefix: string) => (idOrCwd: string, _wt: any, o: any) => {
    const id = `${prefix}-${++seq}`;
    chats.patchMeta(id, { ...o.meta });
    records.get(id)!.cwd = idOrCwd;
    started.push({ id, kind: prefix, options: o });
    return id;
  };
  const acp = (basic: string, cwd: string, _wt: any, o: any) => {
    const id = `acp-${++seq}`;
    chats.patchMeta(id, { ...o.meta });
    records.get(id)!.cwd = cwd;
    started.push({ id, kind: `acp:${basic}`, options: o });
    return id;
  };
  const chatStarter = { startCodex: stub('codex'), startClaude: stub('claude'), startAcp: acp };
  const sent: any[] = [];
  const botChats = createBotChats({
    chats,
    chatStarter,
    controller: { state: { get: (id: string) => records.get(id)?.state ?? { turn: 'idle', queue: [] } } },
    root,
    send: async (chatId: string, item: any) => {
      if (records.get(chatId)?.sendFails) return refusedSend(item, 'send failed');
      sent.push({ chatId, item });
      return { action: 'started' };
    },
    changed: () => undefined,
    // the fixture's chats stand in for a harness that keeps request chats apart
    confines: () => true,
  });
  return { root, records, chats, chatStarter, botChats, sent, started };
}

const bot = (patch: any = {}) => ({
  id: 'b1',
  name: 'Molly',
  slug: 'molly',
  harness: 'codex',
  model: null,
  effort: null,
  permission: 'default',
  purpose: '',
  ...patch,
});

test('each harness family starts a bot chat in the bot folder, and a side chat is always new', async () => {
  const w = world();
  const codex = await w.botChats.ensureHome(bot());
  assert.equal(codex.created, true);
  assert.equal(w.records.get(codex.chatId)!.cwd, path.join(w.root, 'molly'));
  assert.deepEqual(w.records.get(codex.chatId)!.meta, { bot: 'b1', botRole: 'home' });
  const claude = await w.botChats.open(bot({ harness: 'claude' }), 'side');
  assert.equal(w.records.get(claude.chatId)!.meta.botRole, 'side');
  const acp = await w.botChats.open(bot({ harness: 'acp:kimi' }), 'worker', 4);
  assert.equal(w.records.get(acp.chatId)!.meta.botItem, 4);
  assert.equal(w.started.find((s) => s.kind === 'acp:kimi').options.permission, 'default');
  await assert.rejects(w.botChats.create(bot({ harness: 'terminal:zsh' }), 'home'), /cannot run in a terminal/);
  assert.equal(w.botChats.list('b1').length, 3);
  assert.equal(w.botChats.current('b1', 'home'), codex.chatId);
  w.chats.patchMeta('empty', { bot: 'b1', botRole: 'home' });
  w.records.get('empty')!.segments = [];
  assert.equal(w.botChats.list('b1').find((c: any) => c.chatId === 'empty').kind, null);
  assert.equal(w.botChats.current('other', 'home'), null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('an archived, deleted or missing chat is not reused; a running one is working', async () => {
  const w = world();
  const first = await w.botChats.ensureHome(bot());
  w.records.get(first.chatId)!.meta.archived = 9;
  const second = await w.botChats.ensureHome(bot());
  assert.notEqual(second.chatId, first.chatId);
  assert.equal(second.created, true);
  w.records.get(second.chatId)!.deleted = true;
  const third = await w.botChats.ensureHome(bot());
  assert.notEqual(third.chatId, second.chatId);
  assert.equal(w.botChats.isUsable('missing'), false);
  assert.equal(w.botChats.isUsable(null as any), false);
  w.records.get(third.chatId)!.state = { turn: 'running', queue: [] };
  assert.equal(w.botChats.working(third.chatId), true);
  w.records.get(third.chatId)!.state = { turn: 'awaitingUser', queue: [] };
  assert.equal(w.botChats.working(third.chatId), true);
  w.records.get(third.chatId)!.state = { turn: 'idle', queue: [] };
  assert.equal(w.botChats.working(third.chatId), false);
  assert.equal(w.botChats.working('missing'), false);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a failed first-run message leaves the chat, which can still be used', async () => {
  const w = world();
  const made = await w.botChats.ensureHome(bot());
  w.records.get(made.chatId)!.sendFails = true;
  const first = await w.botChats.ensureHome(bot(), { kickoff: true });
  assert.equal(first.chatId, made.chatId);
  assert.equal(first.created, false);
  await assert.rejects(() => w.botChats.tell(made.chatId, 'hello', 'A note'), /send failed/);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a chat is a bot chat only when its meta says so', () => {
  const w = world();
  assert.equal(w.botChats.isBotChat('nope'), false);
  w.chats.patchMeta('c1', { bot: 'b1', botRole: 'home' });
  assert.equal(w.botChats.isBotChat('c1'), true);
  fs.rmSync(w.root, { recursive: true, force: true });
});
