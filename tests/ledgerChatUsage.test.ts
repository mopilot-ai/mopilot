// The ledger's usage by chat (electron/ledger/chatUsage.cjs, electron/app/ledgerChats.cjs): read from the raw day files only when asked, a day again only when its file changed, MoMo's and the bots' chats left out, deleted and unloaded chats described.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { RequestLedger, dayOf } = require('../electron/ledger/store.cjs');
// the bridge is loaded so its one call is counted
require('../electron/bridge/ledger.cjs');
const { describeChats, NAMED } = require('../electron/app/ledgerChats.cjs');
const { ownChats, keepOwnChat } = require('../electron/ledger/chatUsage.cjs');
const { ChatDeletion } = require('../electron/session/chatDeletion.cjs');
const { ChatsStore } = require('../electron/platform/chats.cjs');
const { resetMomoChats } = require('../electron/momo/chatsReset.cjs');
const { register } = require('../electron/app/ipc/ledger.cjs');

const NOW = new Date(2026, 10, 22, 12).getTime();
const day = (back: number) => dayOf(NOW - back * 86_400_000);
const line = (chat: string | undefined, o: any = {}) =>
  JSON.stringify({
    v: 1,
    t: new Date(NOW).toISOString(),
    chat,
    harness: 'codex',
    req: 'gpt-5.5',
    pay: 'key',
    in: 10,
    out: 1,
    outcome: 'ok',
    ...o,
  });

function ledger() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-usage-'));
  const reads: string[] = [];
  let fail: string | null = null;
  const fsp = {
    ...fs.promises,
    readFile: (file: string, enc: any) => (reads.push(path.basename(file)), fs.promises.readFile(file, enc)),
    stat: async (file: string) => {
      if (fail) throw Object.assign(new Error(fail), { code: fail });
      return fs.promises.stat(file);
    },
  };
  const store = new RequestLedger({ dir, now: () => NOW, fsp });
  const write = (d: string, lines: string[]) => fs.appendFileSync(store.file(d), `${lines.join('\n')}\n`);
  return { dir, store, reads, write, failWith: (code: string | null) => void (fail = code) };
}

test('days are added up by chat only when asked, and a day is read again only when its file changed', async () => {
  const l = ledger();
  l.write(day(0), [line('a'), line('b'), line(undefined), line('a', { kind: 'computerAccess' })]);
  l.write(day(1), [line('a')]);
  l.write(day(20), [line('old')]);
  await l.store.summary({ from: day(6), to: day(0) });
  assert.equal(l.store.chatUsage, null, 'the summary adds up nothing by chat');
  l.reads.length = 0;
  const range = { from: day(6), to: day(0) };
  const rows = await l.store.chats(range);
  assert.deepEqual(
    rows.map((r: any) => [r.chat, r.requests, r.in]),
    [
      ['a', 2, 20],
      ['b', 1, 10],
    ],
  );
  assert.equal(l.reads.length, 2);
  await l.store.chats(range);
  assert.equal(l.reads.length, 2, 'unchanged files are not read again');
  l.write(day(0), [line('b')]);
  assert.equal((await l.store.chats(range)).find((r: any) => r.chat === 'b').requests, 2);
  assert.equal(l.reads.length, 3);
  assert.equal((await l.store.chats()).length, 3, 'an open range');
  fs.rmSync(l.store.file(day(1)));
  assert.equal((await l.store.chats(range)).find((r: any) => r.chat === 'a').requests, 1);
  assert.equal(l.store.chatUsage.days.has(day(1)), false);
  l.failWith('ENOENT');
  assert.deepEqual(await l.store.chats(range), []);
  l.failWith('EACCES');
  await assert.rejects(l.store.chats(range), /EACCES/);
  fs.rmSync(l.dir, { recursive: true, force: true });
});

const row = (chat: string, tokens = 1) => ({ chat, in: tokens, out: 0, cacheRead: 0, cacheWrite: 0 });
const seg = (kind: string, nativeId: string) => ({ kind, nativeId });

/** Main's services over `records` (id to its meta and segments) and what each agent still has. */
function services(records: Record<string, { meta?: any; segments?: any[] }>, has: any = {}) {
  const map = new Map(Object.entries(records).map(([id, r]) => [id, { meta: {}, segments: [seg('codex', id)], ...r }]));
  const reads: string[] = [];
  const thread = async (id: string) => {
    reads.push(id);
    const t = has.codex?.[id];
    if (t instanceof Error) throw t;
    if (!t) throw new Error(`no rollout found for thread id ${id}`);
    return { thread: t };
  };
  return {
    reads,
    chats: {
      records: map,
      record: (id: string) => map.get(id) ?? { meta: {}, segments: [seg('codex', id)] },
      isDeleted: (id: string) => id === 'gone',
    },
    codex: { meta: new Map(), threadRead: thread },
    claudeTurns: { api: { userTitle: async (id: string) => has.claudeName?.[id] ?? null, info: async (id: string) => has.claude?.[id] } },
    acpHost: { titleOf: async (key: string) => has.acpName?.[key] ?? null, history: async (key: string) => has.acp?.[key] ?? [] },
    terminalChats: { cwdOf: (key: string) => has.terminal?.[key] ?? null },
    chatProjects: { chatProject: async (id: string) => has.folder?.[id] ?? null },
  };
}

test('MoMo’s and bots’ chats are left out, also once their records are gone', async () => {
  const live = services({ momo: { meta: { momo: 'main' } }, bot: { meta: { bot: 'b1' } } });
  const rows = ['momo', 'bot', 'reset', 'loaded'].map((c) => row(c));
  const answer = await describeChats(rows as any, live, ['loaded'], new Set(['reset']));
  assert.deepEqual(
    answer.rows.map((r: any) => r.chat),
    ['loaded'],
  );
});

test('a chat the window does not hold is named whichever agent it runs on, and is deleted only when its agent no longer has it', async () => {
  const live = services(
    {
      archived: { segments: [seg('claude', 'u1')] },
      cli: { segments: [seg('claude', 'u2')], meta: { projectId: 'p1' } },
      bare: { segments: [seg('claude', 'u3')] },
      linked: { segments: [seg('codex', 'linked')], meta: { initialTitle: 'Linked task' } },
      agent: { segments: [seg('acp:x', 's1')] },
      quiet: { segments: [seg('acp:x', 's2')] },
      term: { segments: [seg('terminal:t', 'k')] },
      sub: {},
      signedOut: { segments: [seg('claude', 'u9')] },
      removed: { segments: [seg('claude', 'u0')] },
      emptied: { segments: [seg('acp:x', 's0')] },
      closed: { segments: [seg('terminal:t', 'z')] },
      odd: { segments: [seg('future', 'n'), seg('codex', 'lostThread')] },
    },
    {
      claudeName: { u1: 'Named by me' },
      claude: { u2: { summary: 'From the CLI' }, u3: { firstPrompt: '' } },
      codex: { linked: {}, sub: { parentThreadId: 'root' }, plain: { preview: 'first words' } },
      acp: { 'acp:x:s2': [{ t: 'session' }] },
      acpName: { 'acp:x:s1': { name: 'Agent chat' } },
      terminal: { 'terminal:t:k': '/src/t' },
      folder: { archived: '/src/app', plain: '/src/plain' },
    },
  );
  const info = live.claudeTurns.api.info;
  live.claudeTurns.api.info = async (id: string) => {
    if (id === 'u9') throw new Error('signed out');
    return info(id);
  };
  const ids = [
    'archived',
    'cli',
    'bare',
    'linked',
    'agent',
    'quiet',
    'term',
    'sub',
    'signedOut',
    'odd',
    'plain',
    'never',
    'removed',
    'emptied',
    'closed',
  ];
  const answer = await describeChats(
    ids.map((c) => row(c)),
    live,
    'junk',
  );
  assert.deepEqual(answer.chats, {
    archived: { title: 'Named by me', folder: '/src/app' },
    cli: { preview: 'From the CLI', projectId: 'p1' },
    bare: {},
    linked: { title: 'Linked task' },
    agent: { title: 'Agent chat' },
    quiet: {},
    term: {},
    sub: { deleted: true },
    signedOut: {},
    odd: { deleted: true },
    plain: { preview: 'first words', folder: '/src/plain' },
    never: { deleted: true },
    removed: { deleted: true },
    emptied: { deleted: true },
    closed: { deleted: true },
  });
});

test('a deleted chat keeps its project, and only the chats that used the most are read for a name', async () => {
  const live = services({ gone: { meta: { folder: '/src/app', projectId: 'p1' } }, tree: { meta: { worktreeOf: '/src/tree' } } });
  const rows = [row('gone', 100), row('tree', 1), ...Array.from({ length: NAMED }, (_, i) => row(`c${String(i).padStart(2, '0')}`, 50))];
  const answer = await describeChats(rows, live, []);
  assert.deepEqual(answer.chats.gone, { deleted: true, folder: '/src/app', projectId: 'p1' });
  assert.deepEqual(answer.chats.tree, { folder: '/src/tree' });
  assert.ok(!live.reads.includes('tree') && !live.reads.includes('c15'));
  assert.equal(new Set(live.reads).size, NAMED - 1);
});

test('what cannot be read is left out', async () => {
  const live = services({});
  live.chatProjects.chatProject = async () => {
    throw new Error('unreadable');
  };
  assert.deepEqual((await describeChats([row('x')], live, [])).chats, { x: {} });
  assert.deepEqual(await describeChats([row('x')], undefined, 'junk'), { rows: [row('x')], chats: { x: {} } });
});

test('a deletion keeps the chat’s folder first, leaves a temporary chat in memory, and goes on when it can’t', async () => {
  const committed: any[] = [];
  const records = new Map([
    ['saved', {}],
    ['temp', {}],
  ]);
  const store: any = {
    records,
    saved: (id: string) => id === 'saved',
    record: (id: string) => ({ id, meta: { pinned: true }, segments: [] }),
    commit: (r: any) => committed.push(r),
  };
  const folderOf = async (id: string) => {
    if (id === 'bad') throw new Error('unreadable');
    return id === 'bare' ? null : '/src/app';
  };
  const deletion = new ChatDeletion({ store, remove: {}, broadcast: () => {}, folderOf });
  for (const id of ['saved', 'temp', 'none', 'bare', 'bad']) await deletion.keepFolder(id);
  assert.deepEqual(
    committed.map((r) => [r.id, r.meta]),
    [
      ['saved', { pinned: true, folder: '/src/app' }],
      ['none', { pinned: true, folder: '/src/app' }],
    ],
  );
});

test('the folder is read while the native session is still there', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-del-'));
  const store = new ChatsStore(dir);
  store.ensure('t1');
  const order: string[] = [];
  const deletion = new ChatDeletion({
    store,
    remove: { codex: async () => void order.push('delete') },
    broadcast: () => {},
    folderOf: async () => (order.push('folder'), '/src/app'),
  });
  await deletion.delete('t1');
  assert.deepEqual(order, ['folder', 'delete']);
  assert.equal(store.records.get('t1').meta.folder, '/src/app');
  store.flush();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Reset MoMo keeps its chats out of usage by chat after their records are gone', async () => {
  const l = ledger();
  keepOwnChat(undefined, 'a');
  keepOwnChat(path.join(l.dir, 'absent'), 'a');
  assert.deepEqual(ownChats(l.dir), []);
  keepOwnChat(l.dir, 'a');
  keepOwnChat(l.dir, 'a');
  keepOwnChat(l.dir, 'b');
  assert.deepEqual(ownChats(l.dir), ['a', 'b']);
  fs.writeFileSync(path.join(l.dir, 'own-chats.json'), '{}');
  assert.deepEqual(ownChats(l.dir), []);
  fs.writeFileSync(path.join(l.dir, 'own-chats.json'), 'junk');
  assert.deepEqual(ownChats(l.dir), []);
  fs.rmSync(path.join(l.dir, 'own-chats.json'));
  fs.mkdirSync(path.join(l.dir, 'own-chats.json'));
  keepOwnChat(l.dir, 'c');
  fs.rmSync(path.join(l.dir, 'own-chats.json'), { recursive: true });
  const live = { chatDeletion: { isDeleted: () => true }, ledger: { store: l.store }, chats: { forgetDeleted: () => true } };
  await resetMomoChats({ live, ids: () => ['m'], clear: () => {}, dir: path.join(l.dir, 'momo'), mainChat: { savedId: null } });
  assert.deepEqual(l.store.ownChats(), ['m']);
  assert.deepEqual(new RequestLedger({ dir: '', now: () => NOW }).ownChats(), []);
  fs.rmSync(l.dir, { recursive: true, force: true });
});

test('the window asks for usage by chat over a checked range', async () => {
  const handlers = new Map<string, any>();
  const ranges: any[] = [];
  let opened: any = { store: { ownChats: () => [], chats: async (r: any) => (ranges.push(r), [{ chat: 'x' }]) } };
  register({ handle: (name: string, fn: any) => handlers.set(name, fn) } as any, {} as any, () => opened);
  const ask = () => handlers.get('ledger:chats')({}, { from: '2026-11-01', to: 'junk' }, ['x']);
  assert.deepEqual(await ask(), { rows: [{ chat: 'x' }], chats: {} });
  opened.store.ownChats = () => ['x'];
  assert.deepEqual(await ask(), { rows: [], chats: {} });
  opened.store.ownChats = () => [];
  ranges.length = 1;
  assert.deepEqual(ranges, [{ from: '2026-11-01', to: undefined }]);
  opened = null;
  assert.deepEqual(await ask(), { rows: [], chats: {} });
});
