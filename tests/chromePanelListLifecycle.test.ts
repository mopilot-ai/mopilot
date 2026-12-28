// Panel/phone chat-list caching is lazy and invalidated by chat mutations, including reads still pending at mutation time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createMemoryLink } from '../shared/remote/transport.mjs';
import { setup } from './support/controller/fixture.ts';
import { settle } from './support/remote-kit.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createChromePanel, projectsFileOf } = require('../electron/app/chromePanel.cjs');
const { PANEL } = require('../electron/remote/service.cjs');
const { createPhoneSources } = require('../electron/app/phoneListSources.cjs');
const { createRecentList } = require('../electron/app/chromePanelRecent.cjs');
const { chatSources } = require('../electron/app/ipc/chatList.cjs');
const { CodexApi } = require('../electron/harness/codexApi.cjs');

function fixture(t: any, read: () => Promise<any[]>) {
  const h = setup();
  t.after(() => fs.rmSync(h.chats.dir, { recursive: true, force: true }));
  return createChromePanel({
    live: { chats: h.chats, controller: h.c },
    claude: {},
    sources: { codex: read },
    home: h.chats.dir,
    projectsFile: projectsFileOf(h.chats.dir),
    prefs: () => ({}),
    usable: async () => true,
    starter: {},
    send: async () => {},
    open: () => {},
  });
}

test('a chat only its harness knows opens from the list that shows it, on the panel and a phone, and has its record from then on (#6607)', async (t) => {
  const h = setup();
  t.after(() => fs.rmSync(h.chats.dir, { recursive: true, force: true }));
  const history = async () => ({
    turns: [{ id: 't1', items: [{ id: 'a1', type: 'agentMessage', text: 'From the terminal' }] }],
    earlierContentOmitted: false,
  });
  const readHistory = Object.assign(history, { recent: history });
  const sent: any[] = [];
  const panel = createChromePanel({
    live: { chats: h.chats, controller: h.c, peerRuntime: { readHistory, readReference: history } },
    claude: {},
    sources: {
      codex: async (archived: boolean) => [
        { key: 'on-panel', title: 'On the panel', at: 3 },
        { key: 'on-phone', title: 'On a phone', at: 2 },
        { key: 'mentioned', title: 'Mentioned', at: 1 },
        ...(archived ? [{ key: 'put-away', title: 'Put away', at: 4, archived: true }] : []),
      ],
    },
    home: h.chats.dir,
    projectsFile: projectsFileOf(h.chats.dir),
    prefs: () => ({}),
    usable: async () => true,
    starter: {},
    send: async (chatId: string, item: any) => (sent.push([chatId, item]), { action: 'started', id: 'x' }),
    open: () => {},
  });
  const ask = (method: string, params: any = {}) => panel.service.call(PANEL, method, params);
  const saved = () => ['on-panel', 'on-phone', 'mentioned', 'put-away', 'nobody'].filter((id) => h.chats.saved(id));
  const textsOf = (rows: any[]) => rows.map((r) => r.text);
  // no list has shown it: an id is not enough
  await assert.rejects(ask('chat.read', { chatId: 'on-panel' }), /That chat isn't in MoPilot/);
  assert.deepEqual(
    (await ask('chats.recent')).chats.map((c: any) => c.id),
    ['on-panel', 'on-phone', 'mentioned'],
  );
  assert.deepEqual(saved(), [], 'a list writes nothing');
  assert.deepEqual(textsOf((await ask('chat.read', { chatId: 'on-panel' })).rows), ['From the terminal']);
  assert.deepEqual(saved(), ['on-panel'], 'as the app’s window makes one when it opens the chat');
  // the archive's own page, and a chat its message @ mentions
  await ask('chats.recent', { archived: true });
  assert.deepEqual(textsOf((await ask('chat.read', { chatId: 'put-away' })).rows), ['From the terminal']);
  await ask('chat.send', { chatId: 'on-panel', text: 'See [Mentioned](session://mentioned)' });
  assert.match(JSON.stringify(sent), /From the terminal/);
  // a phone, by the same list
  const link = createMemoryLink();
  link.addPair('p1');
  panel.service.attach(link.mac);
  t.after(() => panel.service.detach());
  const phone = link.phone('p1');
  const answers: any[] = [];
  phone.onMessage((m: any) => answers.push(m));
  await phone.send({ id: 'r1', t: 1, kind: 'request', method: 'chat.follow', params: { chatId: 'on-phone' } });
  await settle();
  const snapshot = answers.find((m) => m.inReplyTo === 'r1');
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
  assert.deepEqual(textsOf(snapshot.result.items), ['From the terminal']);
  assert.deepEqual(saved(), ['on-panel', 'on-phone', 'mentioned', 'put-away']);
  await assert.rejects(ask('chat.read', { chatId: 'nobody' }), /That chat isn't in MoPilot/);
});

test('constructing panel services never starts a harness or consumes its pagination', async (t) => {
  let reads = 0;
  const panel = fixture(t, async () => {
    reads++;
    return [];
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(reads, 0, 'no device asked for a list');
  await panel.service.call(PANEL, 'chats.recent', {});
  assert.equal(reads, 1, 'the first actual request owns discovery');
});

test('a chat mutation expires the fresh native list before the next read, without expiring a just-completed refresh', async (t) => {
  let rows: any[] = [];
  let reads = 0;
  const panel = fixture(t, async () => {
    reads++;
    return rows;
  });
  const recent = () => panel.service.call(PANEL, 'chats.recent', {});
  assert.deepEqual((await recent()).chats, []);
  rows = [{ key: 'new-chat', title: 'New chat', at: 1 }];
  panel.service.onChatsChanged();
  assert.deepEqual(
    (await recent()).chats.map((c: any) => c.id),
    ['new-chat'],
  );
  const before = reads;
  await recent();
  assert.equal(reads, before, 'the completion notification does not invalidate its own result');
});

for (const failure of [false, true]) {
  test(`an invalidated pending source cannot publish its obsolete ${failure ? 'failure' : 'success'}`, async () => {
    let generation = 0;
    const pending: { ok(rows: any[]): void; fail(error: Error): void }[] = [];
    let changes = 0;
    const source = createPhoneSources(
      { codex: () => new Promise((resolve, reject) => pending.push({ ok: resolve, fail: reject })) },
      {
        generation: () => generation,
        changed: () => {
          changes++;
        },
        coldMs: 1000,
      },
    );
    const old = source.codex(false).catch(() => undefined);
    await waitFor(() => pending.length === 1, 'old source started');
    generation++;
    const current = source.codex(false);
    await waitFor(() => pending.length === 2, 'new source bypasses retired pending read');
    const rows = [{ key: 'new', title: 'New', at: 2 }];
    pending[1].ok(rows);
    assert.deepEqual(await current, rows);
    if (failure) pending[0].fail(new Error('obsolete'));
    else pending[0].ok([{ key: 'old', title: 'Old', at: 1 }]);
    await old;
    assert.deepEqual(await source.codex(false), rows);
    assert.equal(changes, 1);
  });
}

for (const failure of [false, true]) {
  test(`mutation retires a pending ${failure ? 'rejection' : 'success'} before any replacement read starts`, async () => {
    let generation = 0;
    let reads = 0;
    let changes = 0;
    let settle: () => void = () => undefined;
    const rows = [{ key: 'new', title: 'New', at: 2 }];
    const source = createPhoneSources(
      {
        codex: async () => {
          if (reads++) return rows;
          return new Promise((resolve, reject) => {
            settle = () => (failure ? reject(new Error('obsolete')) : resolve([{ key: 'old', title: 'Old', at: 1 }]));
          });
        },
      },
      {
        generation: () => generation,
        changed: () => {
          changes++;
        },
      },
    );
    const old = source.codex(false).catch(() => undefined);
    await waitFor(() => reads === 1, 'old source');
    generation++;
    settle();
    await old;
    assert.equal(changes, 0, 'obsolete producer publishes no change');
    assert.deepEqual(await source.codex(false), rows);
    assert.equal(changes, 1);
  });
}

test('a failed refresh after a mutation never makes the retained result fresh in the new generation', async () => {
  let generation = 0;
  let reads = 0;
  const rows = [{ key: 'new', title: 'New', at: 2 }];
  const source = createPhoneSources(
    {
      codex: async () => {
        reads++;
        if (reads === 1) return [];
        if (reads === 2) throw new Error('transient');
        return rows;
      },
    },
    { generation: () => generation, now: () => 1000 },
  );
  assert.deepEqual(await source.codex(false), []);
  generation++;
  assert.deepEqual(await source.codex(false), [], 'failed refresh retains the previous list');
  assert.deepEqual(await source.codex(false), rows, 'next request retries without waiting fifteen seconds');
  assert.equal(reads, 3);
});

test('concurrent reads join an invalidated warm refresh instead of mistaking its old result for current data', async () => {
  let generation = 0;
  let reads = 0;
  let resolve: (rows: any[]) => void = () => undefined;
  const source = createPhoneSources(
    {
      codex: async () => {
        if (++reads === 1) return [];
        return new Promise<any[]>((done) => {
          resolve = done;
        });
      },
    },
    { generation: () => generation, now: () => 1000, warmMs: 5000 },
  );
  await source.codex(false);
  generation++;
  const first = source.codex(false);
  await waitFor(() => reads === 2, 'warm replacement');
  let done = false;
  const second = source.codex(false).then((rows: any[]) => {
    done = true;
    return rows;
  });
  await new Promise<void>((next) => setImmediate(next));
  assert.equal(done, false, 'the concurrent caller joins the bounded replacement read');
  const rows = [{ key: 'new', title: 'New', at: 2 }];
  resolve(rows);
  assert.deepEqual(await first, rows);
  assert.deepEqual(await second, rows);
  assert.equal(reads, 2);
});

test('the extracted recent-list entrypoint hides current and previous MoMo chats from every harness', async () => {
  const records = new Map<string, any>([
    ['visible', { segments: [], meta: {} }],
    ['hidden-codex', { segments: [], meta: { momo: 'main', pinned: true } }],
    ['hidden-claude', { segments: [], meta: { momo: 'previous', archived: 1 } }],
    ['hidden-acp', { segments: [], meta: { momo: 'main' } }],
  ]);
  const row = (key: string) => ({ key, title: key, at: 1 });
  const recent = createRecentList({
    sources: {
      codex: async () => [row('visible'), row('hidden-codex')],
      claude: async () => [row('hidden-claude')],
      acp: async () => [row('hidden-acp')],
    },
    live: { chats: { records } },
    home: '/home/test',
    projects: () => [],
    prefs: () => ({}),
    changed: () => undefined,
  });
  assert.deepEqual(
    (await recent.read(200, false)).map((chat: any) => chat.id),
    ['visible'],
  );
  assert.deepEqual(await recent.read(200, true), []);
});

test('a page that starts with the chats that wait has them however many are newer; a search and the archive keep the order of time', async () => {
  const chats = Array.from({ length: 60 }, (_, i) => ({ key: `c${i}`, title: `Chat ${i}`, at: 1_000 - i, archived: i % 20 === 0 }));
  // the last one waits, so does an older archived one, one runs, and one in the middle waits too; c30 was started by c57, and each of c57 and c58 by the other
  const turns: Record<string, string> = { c59: 'awaitingUser', c40: 'awaitingUser', c58: 'running', c30: 'awaitingUser' };
  // `in-no-list` waits too, and was started by c9: a harness whose list is not read yet has it, so nothing of it is shown
  const parents: Record<string, string> = { c30: 'c57', c57: 'c58', c58: 'c57', c5: 'c6', 'in-no-list': 'c9' };
  const recent = createRecentList({
    sources: { codex: async () => chats, claude: async () => [], acp: async () => [] },
    live: {
      chats: { records: new Map() },
      controller: {
        state: { all: () => [...Object.keys(turns), 'in-no-list'], get: (id: string) => ({ turn: turns[id] ?? 'awaitingUser' }) },
      },
      orchestrator: { journal: { child: (id: string) => parents[id] && { parentId: parents[id] } } },
    },
    home: '/home/test',
    projects: () => [],
    prefs: () => ({}),
    changed: () => undefined,
  });
  const page = async (...args: any[]) => (await (recent.read as any)(...args)).map((chat: any) => chat.id);
  assert.deepEqual(
    await page(6, false, 0, '', { waitingFirst: true }),
    ['c30', 'c57', 'c58', 'c59', 'c1', 'c2'],
    'with the chats that one of them was started from, which it is shown under',
  );
  assert.deepEqual(await page(3, false, 6, undefined, { waitingFirst: true }), ['c3', 'c4', 'c5'], 'the next page goes on after them');
  assert.deepEqual(
    [...(await page(100, false, 0, '', { waitingFirst: true }))].sort(),
    [...(await page(100, false))].sort(),
    'each chat once, and none is missing',
  );
  assert.deepEqual(await page(2, false), ['c1', 'c2'], 'the side panel and the menu bar keep the order of time');
  assert.deepEqual(await page(2, false, 0, 'chat 5', { waitingFirst: true }), ['c5', 'c50']);
  assert.deepEqual(await page(2, true, 0, '', { waitingFirst: true }), ['c0', 'c20']);
});

test('a page for a caller told nothing later waits for a slow harness, and names one whose chats it lacks (#6568)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let come: (list: any[]) => void = () => undefined;
  const slow = new Promise<any[]>((resolve) => (come = resolve));
  const down = () => Promise.reject(new Error('app server down'));
  const chat = (kind: string, meta: any = {}) => ({ segments: [{ kind }], meta });
  const listOf = (codex: () => Promise<any[]>, ...records: any[]) =>
    createRecentList({
      sources: { claude: () => slow, codex, acp: async () => [] },
      live: { chats: { records: new Map(records.map((r, i) => [`chat-${i}`, r])) } },
      home: '/home/test',
      projects: () => [],
      prefs: () => ({}),
      changed: () => undefined,
    });
  const tick = () => new Promise((r) => setImmediate(r));
  const missing = async (recent: any, archived = false) => {
    const unavailable: any[] = [];
    await recent.read(200, archived, 0, '', { waitMs: 60_000, unavailable });
    return unavailable;
  };
  const lost = [{ harness: 'codex', error: 'app server down' }];
  const unavailable: any[] = [];
  const page = listOf(down).read(200, false, 0, '', { waitMs: 60_000, unavailable });
  await tick();
  // longer than a phone waits for a first list
  t.mock.timers.tick(5_000);
  await tick();
  come([{ key: 'claude:1', title: 'One', at: 1 }]);
  assert.deepEqual(
    (await page).map((c: any) => c.id),
    ['claude:1'],
  );
  assert.deepEqual(unavailable, lost, 'also with no chat of it in MoPilot: the user may have some from its own app');
  // Codex isn't installed: nothing is missing, unless MoPilot has chats on it from before
  const gone = () => Promise.reject(Object.assign(new Error('app server down'), { notInstalled: true }));
  assert.deepEqual(await missing(listOf(gone)), []);
  assert.deepEqual(await missing(listOf(gone, chat('claude'), chat('a kind of a newer build'), { segments: [] })), []);
  assert.deepEqual(await missing(listOf(gone, chat('codex', { momo: 'main' }))), [], "MoMo's chats are in no list");
  assert.deepEqual(await missing(listOf(gone, chat('claude'), { segments: [{ kind: 'claude' }, { kind: 'codex' }] })), lost);
  const archive = listOf(gone, chat('codex', { archived: 5 }));
  assert.deepEqual([await missing(archive), await missing(archive, true)], [[], lost]);
});

test('Codex’s failed list says when it isn’t installed, and only then (#6568)', async () => {
  const failed = (notInstalled?: () => boolean) => {
    const threadList = async () => {
      throw new Error('spawn codex ENOENT');
    };
    return chatSources({ codex: { notInstalled, threadList } }, {})
      .codex(false)
      .catch((e: any) => [e.message, e.notInstalled]);
  };
  assert.deepEqual(await failed(() => true), ['spawn codex ENOENT', true]);
  for (const installed of [() => false, undefined]) assert.deepEqual(await failed(installed), ['spawn codex ENOENT', undefined]);
  // the adapter's own word: its last start found no binary it could run, as the interface has it
  const { notInstalled } = CodexApi.prototype;
  const after = (startError: string | null) => notInstalled.call({ server: { startError } });
  for (const error of ['spawn codex ENOENT', 'spawn /x/my codex EACCES', 'spawn EFTYPE']) assert.equal(after(error), true, error);
  for (const error of [null, 'spawn codex EMFILE', 'Codex app-server exited (1).\nENOENT']) assert.equal(after(error), false);
});
