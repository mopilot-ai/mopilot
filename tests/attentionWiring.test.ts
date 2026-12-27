// How main feeds the attention feed and reads it: the notifier's hooks, session patches, Host rows, the chats it lists, the Dock count and the windows (electron/app/ipc/attention.cjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { AWAY_MS } from '../shared/attention.mjs';

const require = createRequire(import.meta.url);
const { register, listedChat } = require('../electron/app/ipc/attention.cjs');
const { noticeHooks } = require('../electron/app/noticeHooks.cjs');
const { tellSessionPatch } = require('../electron/app/harnessTaps.cjs');
const { Notifier } = require('../electron/platform/notify.cjs');
const { chatIndexHooks } = require('../electron/app/hostChatHooks.cjs');
const { ControllerNames } = require('../electron/session/controllerNames.cjs');
const { raiseNeed, settleNeed } = require('../electron/session/needsYou.cjs');

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-wiring-'));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

test('the notifier tells the feed of every notice once, and a watched chat counts as unwatched once the Mac sits idle', () => {
  const heard: string[] = [];
  const shown: string[] = [];
  let idle: number | null = null;
  const n = new Notifier({
    show: ({ id }: any) => (shown.push(id), { close() {} }),
    getMode: () => 'never',
    isFocused: () => true,
    onHeard: (kind: string, chatId: string) => heard.push(`${kind}:${chatId}`),
  });
  n.idleMs = () => idle;
  n.hold(true);
  n.notify('turn', 'a', {});
  n.hold(false);
  n.notify('nonsense', 'a', {});
  assert.deepEqual(heard, ['turn:a']);
  n.getMode = () => 'unfocused';
  assert.equal(n.notify('turn', 'a', { viewing: true }), null);
  idle = AWAY_MS - 1;
  assert.equal(n.away(), false);
  idle = AWAY_MS;
  assert.ok(n.notify('turn', 'b', { viewing: true }));
  assert.deepEqual(shown, ['chat:b']);
  n.onHeard = () => {
    throw new Error('feed');
  };
  assert.ok(n.notify('turn', 'c', {}));
});

test('main lists only chats with their own record that are not archived, MoMo’s or a bot’s', () => {
  const records = new Map<string, any>([
    ['a', { meta: {} }],
    ['old', { meta: { archived: 3 } }],
  ]);
  const live = { chats: { records }, controller: { chatTitle: (id: string) => (id === 'a' ? 'Alpha' : null) } };
  assert.deepEqual(listedChat(live, 'a'), { title: 'Alpha', unread: false });
  assert.equal(listedChat(live, 'old'), false);
  assert.equal(listedChat(live, 'gone'), null);
  assert.equal(listedChat({}, 'a'), null);
  assert.deepEqual(listedChat({ chats: { records } }, 'a'), { title: '', unread: false });
  assert.equal(listedChat({ chats: { records, isDeleted: () => true } }, 'a'), false);
  const views: Record<string, any> = { t: { title: null, label: 'Aider' }, u: { title: 'Mine', label: 'Aider' } };
  const withTerminals = { terminalChats: { view: (id: string) => views[id] ?? null } };
  assert.deepEqual(listedChat(withTerminals, 't'), { title: 'Aider' });
  assert.deepEqual(listedChat(withTerminals, 'u'), { title: 'Mine' });
  assert.equal(listedChat(withTerminals, 'gone'), null);
});

test('main wires the feed to the live sessions, the Dock icon’s count and the windows', async () => {
  const handlers = new Map<string, any>();
  const events = new Map<string, () => void>();
  const badges: number[] = [];
  const sent: any[] = [];
  const session = { turn: 'awaitingUser', approvals: [{ id: 1, method: 'x' }], questions: [] };
  let watched = false;
  let away = false;
  const live: any = {
    chats: { records: new Map([['a', { meta: {} }]]) },
    controller: {
      state: { has: (id: string) => id === 'a', get: () => session },
      chatTitle: () => 'Alpha',
      viewing: () => watched,
      rts: new Map<string, any>(),
    },
    notifier: { away: () => away },
  };
  const userData = tmp();
  register(
    { handle: (ch: string, f: any) => handlers.set(ch, f) },
    {
      app: { getPath: () => userData, setBadgeCount: (n: number) => badges.push(n), on: (e: string, f: () => void) => events.set(e, f) },
      live,
      broadcastAll: (c: string, items: any) => sent.push([c, items.length]),
    },
  );
  live.attention.onSessionPatch({ chatId: 'a', patch: { approvals: session.approvals } });
  assert.deepEqual(badges, [1]);
  assert.deepEqual(sent, [['attention:changed', 1]]);
  assert.equal(handlers.get('attention:list')({}).length, 1);
  session.approvals = [];
  session.turn = 'idle';
  live.attention.onSessionPatch({ chatId: 'a', patch: { approvals: [] } });
  assert.deepEqual(badges, [1, 0]);
  live.attention.heard('turn', 'a', {});
  live.attention.onSessionPatch({ chatId: 'other', patch: { turn: 'idle' } });
  // watched but away stays listed; watched and present clears on coming back to the window
  watched = away = true;
  events.get('browser-window-focus')!();
  assert.equal(handlers.get('attention:list')({}).length, 1);
  away = false;
  events.get('browser-window-focus')!();
  assert.equal(handlers.get('attention:list')({}).length, 0);
  watched = false;
  live.attention.heard('turn', 'a', {});
  handlers.get('attention:dismiss')({}, 'a');
  assert.equal(handlers.get('attention:list')({}).length, 0);
  live.attention.heard('turn', 'a', {});
  handlers.get('attention:dismiss')({}, 42);
  assert.equal(handlers.get('attention:list')({}).length, 0);
  // a sign-in handed to the person outlives its turn: the Dock counts the chat as waiting until it is done
  raiseNeed(live, 'a', 'mac-signin:t1', { site: 'github.com', credential: true });
  live.attention.heard('turn', 'a', {});
  assert.deepEqual(
    handlers
      .get('attention:list')({})
      .map((i: any) => [i.kind, i.detail]),
    [['handoff', 'Sign in to github.com']],
  );
  assert.equal(badges.at(-1), 1);
  settleNeed(live, 'a', 'mac-signin:t1');
  handlers.get('attention:dismiss')({}, 'a');
  assert.equal(badges.at(-1), 0);
  // a compaction main started on its own is no new work to the person: it leaves the outcome listed; theirs clears it
  live.attention.heard('turn', 'a', {});
  live.controller.rts.set('a', { silent: true });
  session.turn = 'running';
  live.attention.onSessionPatch({ chatId: 'a', patch: { turn: 'running' } });
  assert.equal(handlers.get('attention:list')({}).length, 1);
  live.controller.rts.set('a', { silent: false });
  session.turn = 'idle';
  live.attention.onSessionPatch({ chatId: 'a', patch: { turn: 'idle' } });
  session.turn = 'running';
  live.attention.onSessionPatch({ chatId: 'a', patch: { turn: 'running' } });
  assert.equal(handlers.get('attention:list')({}).length, 0);
  session.turn = 'idle';
  live.attention.onSessionPatch({ chatId: 'a', patch: { turn: 'idle' } });
  // a controller with no runtime for the chat, or none at all, counts as not quiet
  delete live.controller.rts;
  live.attention.heard('turn', 'a', {});
  session.turn = 'running';
  live.attention.onSessionPatch({ chatId: 'a', patch: { turn: 'running' } });
  assert.equal(handlers.get('attention:list')({}).length, 0);
  // a linked-session lookup that fails counts as not linked
  live.orchestration = { service: { journal: null } };
  live.attention.heard('turn', 'a', {});
  // the deletion service, made after this module registered, is hooked once all have
  const deletion: any = {};
  live.chatDeletion = deletion;
  await new Promise((resolve) => setImmediate(resolve));
  deletion.onDeleted({ chatId: 'a' });
  assert.equal(handlers.get('attention:list')({}).length, 0);
});

test('main hands the feed every machine’s rows, named for the machine, and a failed turn says it failed', () => {
  const rows: any[] = [];
  const index = [
    { machineId: 'm1', rows: [{ chatId: 'x', state: 'attention' }] },
    { machineId: 'm2', rows: [] },
  ];
  let allowed = true;
  const hooks = chatIndexHooks({
    deps: { broadcastAll: () => undefined, live: { attention: { hostRows: (r: unknown) => rows.push(r) } } },
    allowed: () => allowed,
    service: () => ({ chatIndex: () => index, row: (id: string) => (id === 'm1' ? { name: 'build-box' } : undefined) }),
  });
  hooks.onChange();
  allowed = false;
  hooks.onChange();
  assert.deepEqual(rows, [
    [
      { ...index[0], machine: 'build-box' },
      { ...index[1], machine: 'a machine' },
    ],
    [],
  ]);
  const said: any[] = [];
  const controller = {
    afterName: (_id: string, fn: () => void) => fn(),
    say: (...a: any[]) => said.push(a),
    chatTitle: () => 'Alpha',
    labelOf: () => 'Codex',
    kindOf: () => 'codex',
    endBody: () => 'body',
  };
  for (const outcome of ['completed', 'failed']) ControllerNames.prototype.sayTurnEnd.call(controller, 'a', '', outcome, null, null);
  assert.deepEqual(
    said.map((s) => s[2].failed),
    [false, true],
  );
});

test('the notifier’s hooks tell the feed of each notice, and nothing before the feed exists', () => {
  const heard: unknown[][] = [];
  const live: any = {};
  const hooks = noticeHooks(live);
  hooks.onHeard('turn', 'a', {});
  live.attention = { heard: (...a: unknown[]) => heard.push(a) };
  hooks.onHeard('turn', 'a', {});
  assert.deepEqual(heard, [['turn', 'a', {}]]);
  assert.equal(hooks.isLinkedChild('a'), false);
  const broken = noticeHooks({
    get orchestrator(): never {
      throw new Error('not up');
    },
  });
  assert.equal(broken.isLinkedChild('a'), false);
});

test('each session patch reaches the services that follow the sessions, the feed among them', () => {
  const heard: string[] = [];
  const hearer = (name: string) => ({ onSessionPatch: () => heard.push(name) });
  tellSessionPatch({ attention: hearer('attention'), chromePanel: {} }, hearer('taps'), {});
  tellSessionPatch({ computerUse: hearer('use'), chromePanel: { service: hearer('panel') } }, hearer('taps'), {});
  assert.deepEqual(heard, ['attention', 'taps', 'use', 'panel', 'taps']);
});
