// Molly's IPC and wiring: the page's calls, the bridge's channels, the turn-context provider, and the flag that keeps all of it dark.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { botsRoot } = require('../electron/app/ipc/molly.cjs');
const { botContextFor, forgetBotSent } = require('../electron/molly/contract/context.cjs');
const { channelsOf } = require('../electron/bridge/spec.cjs');

import { world } from './support/molly-ipc-world.ts';

test('the bridge declares every channel main registers', async () => {
  const w = world({ enabled: false });
  const bridge = require('../electron/bridge/molly.cjs');
  const channels = channelsOf(bridge)
    .filter((c: any) => c.kind !== 'on')
    .map((c: any) => c.channel);
  for (const channel of channels) assert.equal(w.handlers.has(channel), true, channel);
  assert.deepEqual(await w.handlers.get('molly:state')!(), { value: { ok: false, error: { code: 'off', message: 'Bots are off.' } } });
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('the page calls create, change, open and use a bot through the handlers', async () => {
  const w = world();
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.equal(state.ok, true);
  assert.equal(state.bots[0].name, 'Molly');
  const created: any = (await w.handlers.get('molly:create')!({ name: 'Scout', purpose: 'Find bugs' })).value;
  assert.equal(created.name, 'Scout');
  const renamed: any = (await w.handlers.get('molly:update')!(created.id, { name: 'Scout 2', paused: true })).value;
  assert.equal(renamed.name, 'Scout 2');
  assert.equal(renamed.paused, true);
  const opened: any = (await w.handlers.get('molly:openChat')!(created.id, 'home')).value;
  assert.equal(opened.created, true);
  assert.equal(w.sent.length, 1);
  const meta = w.chats.records.get(opened.chatId)!.meta;
  assert.equal(meta.bot, created.id);
  const item: any = (await w.handlers.get('molly:itemAdd')!(created.id, { title: 'Fix it', doneMeans: 'green' })).value;
  assert.equal(item.title, 'Fix it');
  const asked: any = (
    await w.handlers.get('molly:itemUpdate')!(created.id, item.number, {
      status: 'needs_you',
      comment: 'Which?',
      ask: { text: 'Which?', options: ['A'], recommended: 0 },
    })
  ).value;
  assert.equal(asked.status, 'needs_you');
  assert.equal(
    (await w.handlers.get('molly:itemLink')!(created.id, item.number, 'pr', 'https://example.test/pr/1')).value.number,
    item.number,
  );
  assert.equal((await w.handlers.get('molly:itemClose')!(created.id, item.number, { note: 'done' })).value.status, 'done');
  assert.equal((await w.handlers.get('molly:memoryForget')!(created.id, 'nothing')).error.code, 'not_found');
  assert.equal((await w.handlers.get('molly:soulUpdate')!(created.id, '# Scout\n\nFinds bugs.')).value.includes('Finds bugs'), true);
  const suggestion: any = (await w.handlers.get('molly:suggestStart')!(created.id, 'nope')).error;
  assert.equal(suggestion.code, 'not_found');
  assert.equal((await w.handlers.get('molly:remove')!(created.id)).value.id, created.id);
  assert.ok(w.broadcasts.some((b) => b.channel === 'molly:changed'));
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('a bot chat gets its context, and only its chat does', async () => {
  const w = world();
  const state: any = (await w.handlers.get('molly:state')!()).value;
  const bot = state.bots[0];
  const opened: any = (await w.handlers.get('molly:openChat')!(bot.id, 'home')).value;
  const block = botContextFor(opened.chatId, { session: 's1' });
  assert.match(block!, /You are Molly/);
  assert.equal(botContextFor('other', { session: 's1' }), null);
  forgetBotSent(opened.chatId, 's1');
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('a wait can be added only after the Home Chat exists, and is listed in the page', async () => {
  const w = world();
  const state: any = (await w.handlers.get('molly:state')!()).value;
  const bot = state.bots[0];
  assert.equal((await w.handlers.get('molly:waitCancel')!(bot.id, 'nope')).error.code, 'not_found');
  await w.handlers.get('molly:openChat')!(bot.id, 'home');
  const item: any = (await w.handlers.get('molly:itemAdd')!(bot.id, { title: 'Watch it' })).value;
  const again: any = (await w.handlers.get('molly:state')!()).value;
  assert.equal(again.bots[0].items.length, 1);
  assert.equal(again.bots[0].chats.length, 1);
  assert.equal(again.bots[0].waits.length, 0);
  assert.equal(item.number, 1);
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('acknowledging a damaged store clears its stop marker and tells the page', async () => {
  const w = world();
  fs.mkdirSync(path.join(w.dir, 'molly'), { recursive: true });
  fs.writeFileSync(path.join(w.dir, 'molly', 'molly.db.stopped'), 'damaged', { mode: 0o600 });
  const before = w.broadcasts.length;
  assert.deepEqual(await w.handlers.get('molly:acknowledge')!(), { value: true });
  assert.equal(fs.existsSync(path.join(w.dir, 'molly', 'molly.db.stopped')), false);
  assert.ok(w.broadcasts.slice(before).some((b) => b.channel === 'molly:changed'));
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('bot chats start through the real ChatStarter on all three harness families', async () => {
  const w = world({ realStarter: true });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  const molly = state.bots[0];
  const codex: any = (await w.handlers.get('molly:openChat')!(molly.id, 'home')).value;
  assert.equal(w.chats.records.get(codex.chatId)!.meta.bot, molly.id);
  assert.deepEqual(
    w.started.map((s: any) => s[0]),
    ['codex'],
  );
  const claude: any = (await w.handlers.get('molly:create')!({ name: 'Claude Bot', harness: 'claude' })).value;
  await w.handlers.get('molly:openChat')!(claude.id, 'home');
  const acp: any = (await w.handlers.get('molly:create')!({ name: 'Kimi Bot', harness: 'acp:kimi' })).value;
  await w.handlers.get('molly:openChat')!(acp.id, 'home');
  assert.deepEqual(
    w.started.map((s: any) => s[0]),
    ['codex', 'claude', 'own', 'acp'],
  );
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('with no injected store, the page opens the real database and a chat starts with the bot model', async () => {
  const registered: any[] = [];
  const w = world({
    realStore: true,
    realStarter: true,
    readStateFn: () => undefined,
    capabilities: { register: (tool: any) => (registered.push(tool), () => undefined) },
  });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.equal(state.ok, true);
  assert.equal(state.bots[0].name, 'Molly');
  assert.ok(fs.existsSync(path.join(w.dir, 'molly', 'molly.db')));
  const molly = state.bots[0];
  await w.handlers.get('molly:openChat')!(molly.id, 'home');
  const withModel: any = (await w.handlers.get('molly:create')!({ name: 'Scout', model: 'gpt' })).value;
  await w.handlers.get('molly:openChat')!(withModel.id, 'home');
  assert.equal(w.started.find((s: any) => s[0] === 'codex')?.[1].model, undefined);
  assert.equal(w.started.filter((s: any) => s[0] === 'codex')[1][1].model, 'gpt');
  assert.equal(
    registered.some((t: any) => t.name === 'bot_item_list'),
    true,
  );
  assert.throws(() => registered.find((t: any) => t.name === 'bot_item_list').handler(undefined, { chatId: 'x' }));
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('home folders and the default root are resolved once', async () => {
  assert.equal(botsRoot('/home/person'), path.join('/home/person', '.mopilot', 'bots'));
  assert.equal(botsRoot(), path.join(os.homedir(), '.mopilot', 'bots'));
  const off = world({ enabled: false, omitRoot: true });
  assert.deepEqual(await off.handlers.get('molly:state')!(), { value: { ok: false, error: { code: 'off', message: 'Bots are off.' } } });
  fs.rmSync(off.dir, { recursive: true, force: true });
});

test('a database that cannot open is noted, and the page says it was damaged', async () => {
  const w = world({ realStore: true, realStarter: true });
  fs.mkdirSync(path.join(w.dir, 'molly', 'molly.db'), { recursive: true });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.equal(state.ok, false);
  assert.equal(state.error.code, 'damaged');
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('the IPC defaults read the flag and node:fs', async () => {
  const w = world({ defaults: true });
  assert.deepEqual(await w.handlers.get('molly:state')!(), { value: { ok: false, error: { code: 'off', message: 'Bots are off.' } } });
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('settings, Run now and Hand to bot go through the handlers; pull requests are read with gh and runs are marked unattended', async () => {
  const patched: any[] = [];
  const ran: any[] = [];
  const w = world({
    run: async (...args: any[]) => {
      ran.push(args);
      throw new Error('gh is not installed');
    },
    sessions: { patch: (id: string, patch: any) => patched.push([id, patch]) },
  });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  const molly = state.bots[0];
  const saved: any = (await w.handlers.get('molly:settings')!(molly.id, { lookAround: { on: true } })).value;
  assert.equal(saved.settings.lookAround.on, true);
  const run: any = (await w.handlers.get('molly:runNow')!(molly.id, 'look')).value;
  assert.equal(run.kind, 'look');
  assert.deepEqual(patched.at(-1), [run.chatId, { scheduled: { unattended: true, computer: false, onApproval: 'skip' } }]);
  w.chats.records.set('plain', { segments: [{ kind: 'codex' }], updatedAt: 1, meta: {} });
  const handed: any = (await w.handlers.get('molly:hand')!(molly.id, 'plain', { title: 'Plain chat' })).value;
  assert.equal(handed.item.title, 'Follow: Plain chat');
  const { chatId } = (await w.handlers.get('molly:openChat')!(molly.id, 'home')).value as any;
  w.service.watchPr(molly.id, chatId, { url: 'https://github.com/a/b/pull/1' });
  await w.service.checkPrs();
  assert.ok(ran.length > 0, 'the default reader asked gh');
  assert.equal(w.store.waits.open('pr')[0].spec.failures, 1);
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('without a sessions service a run still starts', async () => {
  const w = world();
  const molly: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  assert.equal(((await w.handlers.get('molly:runNow')!(molly.id, 'tidy')).value as any).kind, 'tidy');
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});
