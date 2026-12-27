// A bot's worker, from the tool call through the real orchestrator to the chat's record and the page's state: it works in the project the owner means, in a worktree of its own, is the bot's own chat linked to its item, and is shown, counted, named and released with the bot. A folder the owner never named is refused; a turn the owner did not begin leaves a card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { botsWorld } from './support/botsWorld.ts';
import { SESSION_BACKGROUND } from './support/orchestration-harness.ts';
import { dir, setup } from './support/botsWorkers.ts';

const require = createRequire(import.meta.url);
const { registerMollyTools } = require('../electron/molly/tools.cjs');
const { createWorkers, workerMetaOf } = require('../electron/molly/workers.cjs');
const { createChildOptions } = require('../electron/session/orchestration/childSetup.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { actOnChild } = require('../electron/session/orchestration/childWork.cjs');
const { startArgs, startChild } = require('../electron/session/orchestration/spawn.cjs');

test('the owner’s turn: the worker works in their project, in its own worktree, and is the bot’s own chat linked to its item', async () => {
  const t = await setup();
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, title: 'Cart fix', task: 'Fix the cart total', project: 'shop' });
  assert.equal(out.ok, true, out.text);
  assert.equal(out.json.status, 'started');
  assert.equal(out.json.folder, `${t.shop}-wt`);
  assert.equal(out.json.worktree, true);
  assert.equal(out.json.branch, 'bot/fix');
  assert.equal(out.json.item, 1);
  assert.match(out.json.next, /End your turn/);
  // the chat's record: marked as the bot's worker for the item before any window hears of it
  const id = out.json.chat_id;
  assert.deepEqual(t.w.records.get(id).meta, { bot: t.bot.id, botRole: 'worker', botItem: 1, initialTitle: 'Cart fix' });
  assert.equal(t.made[0].worktreeOf, t.shop);
  // the journal keeps the folder it started from, so a merge goes into the project and not the bot's home
  assert.equal(t.h.journal.child(id).from, t.shop);
  // the item says Working and links the worker; the page lists it as the bot's worker chat
  const shown = t.w.service.state().bots[0];
  assert.equal(shown.items[0].status, 'working');
  assert.ok(shown.items[0].links.some((l: any) => l.kind === 'session' && l.ref === id));
  assert.deepEqual(
    shown.chats.filter((c: any) => c.role === 'worker').map((c: any) => [c.chatId, c.item]),
    [[id, 1]],
  );
  // bringing its branch back merges into the folder it started from, never the bot's home
  t.h.orch.o.run = {
    git: async () => ({ ok: true, stdout: 'bot/fix\n', stderr: '' }),
    gh: async () => ({ ok: true, stdout: '', stderr: '' }),
  };
  const asked: string[] = [];
  t.h.orch.o.projectOf = async (chat: string) => (asked.push(chat), t.made[0].cwd);
  await actOnChild(t.h.orch, id, 'merge').catch(() => undefined);
  assert.ok(!asked.includes(t.home), 'the bot’s home is never asked for');
  // its brief is the app's words from the bot and the item, never short of the length rule
  const brief = t.h.log.find((e: any) => e[0] === 'send' || e[0] === 'controller.send');
  assert.match(JSON.stringify(brief), /a worker of Molly[^"]*Keep the shop working/);
  assert.match(JSON.stringify(brief), /checkout works/);
  // what the worker is offered: the item tools only, and the bot's own chats no longer start sessions themselves
  assert.deepEqual(
    t.registry
      .list({ chatId: id })
      .map((x: any) => x.name)
      .sort(),
    ['bot_item_comment', 'bot_item_link', 'bot_item_list', 'bot_item_show'],
  );
});

test('a folder the owner has not opened or named is refused, with the project names to ask about', async () => {
  const t = await setup({
    projects: [
      { name: 'Shop', path: dir('shop2') },
      { name: 'Blog', path: dir('blog') },
    ],
  });
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const other = dir('secret');
  const byPath = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: other });
  assert.equal(byPath.ok, false);
  assert.equal(byPath.code, 'unknown_folder');
  assert.match(byPath.text, /Shop, Blog\. Ask your owner which one to use, or for the folder/);
  const byName = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Nothing' });
  assert.equal(byName.code, 'unknown_project');
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: '/no/such/dir' })).code, 'no_folder');
  assert.equal(t.made.length, 0, 'nothing started');
  // the list is cut at twenty names
  const many = await setup({ projects: Array.from({ length: 25 }, (_, i) => ({ name: `P${i}`, path: `/p${i}` })) });
  const cut = await many.call(many.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Other' });
  assert.match(cut.text, /P19\b.* and 5 more\./);
  assert.doesNotMatch(cut.text, /P20/);
});

test('a name that fits two projects is refused with both folders', async () => {
  const a = dir('a');
  const b = dir('b');
  const t = await setup({
    projects: [
      { name: 'App', path: a },
      { name: 'app', path: b },
    ],
  });
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'APP' });
  assert.equal(out.code, 'ambiguous_project');
  assert.ok(out.text.includes(a) && out.text.includes(b));
  // the folder itself picks one
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: b })).ok, true);
});

test('a folder the owner wrote in their own words is named to the bot; the bot’s own words, a peer and an item’s frame are not the owner’s', async () => {
  const t = await setup({ projects: [] });
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const named = dir('named');
  const home = path.join(os.homedir(), '.');
  assert.ok(home);
  const say = (item: any) => t.workers.dispatching({ chatId: t.home, item });
  // not typed by a person: an automatic message, a peer's, a handed prefix, what the owner said on an item (the bot's own title is in it)
  say({ text: `look at ${named}`, opts: { human: false } });
  say({ text: `look at ${named}`, opts: { human: true, typed: true }, peer: { id: 'p' } });
  say({ text: `look at ${named}`, opts: { human: true, typed: true, prefix: 'x' } });
  // the bot's own words in a send with `human` alone (a suggestion card's title), and an answer that was a clicked option
  say({ text: `Do this task here: “look at ${named}”`, opts: { human: true } });
  say({ text: `Should I leave ${named} alone?\nyes`, opts: { human: true, typed: 'yes' } });
  say({ text: `On item #1 "${named}": hi`, opts: { human: true, typed: true }, viaItem: true });
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: named })).code, 'unknown_folder');
  // a message a person typed into the bot's own chat names it (an absolute path in a sentence, a missing one is ignored)
  say({ text: `Please work in ${named}, and not in /no/such/folder.`, opts: { human: true, typed: true } });
  assert.deepEqual(t.w.service.bot(t.bot.id).settings.folders, [named]);
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: named });
  assert.equal(out.ok, true, out.text);
  assert.equal(out.json.folder, `${named}-wt`);
  // the same folder again changes nothing; a chat that is not the bot's is ignored
  const before = t.w.broadcasts.length;
  say({ text: `${named}`, opts: { human: true, typed: true } });
  t.workers.dispatching({ chatId: 'not-a-chat', item: { text: named, opts: { human: true, typed: true } } });
  assert.equal(t.w.broadcasts.length, before);
  // at most fifty are kept, the newest last
  for (let i = 0; i < 52; i++) t.w.service.noteWords(t.bot.id, dir(`f${i}`));
  const kept = t.w.service.bot(t.bot.id).settings.folders;
  assert.equal(kept.length, 50);
  assert.ok(kept.includes(named) === false, 'the oldest left');
});

test('a folder written on an item by the owner is named too; `~`, `/` and what holds the home folder never are', async () => {
  const t = await setup({ projects: [] });
  const named = dir('item');
  await t.w.service.ownerOpens(t.bot.id, { title: 'Fix', description: `in ${named}.`, doneMeans: 'ok' });
  assert.deepEqual(t.w.service.bot(t.bot.id).settings.folders, [named]);
  const home = os.homedir();
  await t.w.service.ownerSays(t.bot.id, 1, `This takes ~ 5 minutes, a / b, ~/ "${home}" and ${path.dirname(home)}`);
  assert.deepEqual(t.w.service.bot(t.bot.id).settings.folders, [named]);
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: '~' })).code, 'unknown_folder');
  // a clicked option of the bot's question is the bot's words; the owner's own answer is theirs
  const other = dir('option');
  const theirs = dir('answer');
  t.w.service.updateItem(t.bot.id, 1, { status: 'needs_you', ask: { text: 'Where?', options: [`Use ${other}`, 'No'] } });
  // a click sends the option as the item saved it
  await t.w.service.ownerSays(t.bot.id, 1, t.w.service.item(t.bot.id, 1).ask.options[0]);
  assert.deepEqual(t.w.service.bot(t.bot.id).settings.folders, [named]);
  await t.w.service.ownerSays(t.bot.id, 1, `also (${theirs}/)`);
  assert.deepEqual(t.w.service.bot(t.bot.id).settings.folders, [named, theirs]);
});

test('no project: the worker works in the bot’s home folder, sharing it', async () => {
  const t = await setup();
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'Tidy the notes', background: 'Keep the headings.' });
  assert.equal(out.ok, true, out.text);
  assert.equal(out.json.folder, t.w.service.homeOf(t.bot.id));
  assert.equal(out.json.worktree, false);
  assert.equal(out.json.branch, null);
  assert.equal(t.made[0].worktreeOf, null);
  assert.match(JSON.stringify(t.h.log.find((e: any) => e[0] === 'send')), /Keep the headings/);
});

test('workers with no project share the bot’s home folder side by side', async () => {
  const t = await setup();
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  t.w.service.addItem(t.bot.id, { title: 'Second' });
  const a = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x' });
  const b = await t.call(t.home, 'bot_worker_start', { item: 2, task: 'y' });
  assert.equal(a.ok && b.ok, true, a.text + b.text);
  assert.equal(a.json.folder, b.json.folder);
});

test('a folder that cannot hold a worktree falls back to the folder itself; use_worktree false shares it', async () => {
  const t = await setup({ worktree: { error: 'not a repository' } });
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x', project: 'Shop' });
  assert.equal(out.ok, true, out.text);
  assert.equal(out.json.folder, t.shop);
  assert.equal(out.json.worktree, false);
  t.h.states.set(out.json.chat_id, { turn: 'running' });
  const shared = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'y', project: 'Shop', use_worktree: false });
  assert.equal(shared.ok, false, 'a second worker in the same folder needs its paths');
  assert.equal(shared.code, 'paths_required');
});

test('an item that is closed, missing or without a brief is refused with what to do', async () => {
  const t = await setup();
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 9, task: 'x' })).code, 'not_found');
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: '  ' })).code, 'invalid_task');
  t.w.service.closeItem(t.bot.id, 1, { status: 'done' });
  assert.equal((await t.call(t.home, 'bot_worker_start', { item: 1, task: 'x' })).code, 'item_closed');
  const bare = new Registry();
  registerMollyTools(bare, { service: t.w.service, owner: (ctx: any) => ctx.chatId });
  const refused = await bare.invoke(t.home, 's', 'bot_worker_start', { item: 1, task: 'x' });
  assert.equal(refused.error.code, 'unavailable');
  const idle = createWorkers({ service: t.w.service, orchestrator: () => null, projects: () => [] });
  await assert.rejects(idle.start({ item: 1, task: 'x' }, t.bot.id, t.home), { code: 'unavailable' });
});

test('a turn the owner did not begin leaves a card that keeps the folder and the item, and starts there when they click it', async () => {
  const t = await setup();
  // a reminder woke the bot: no word of the owner's in this turn
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: false } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, title: 'Cart fix', task: 'Fix the cart total', project: 'Shop' });
  assert.equal(out.ok, true, out.text);
  assert.equal(out.json.status, 'proposed');
  assert.equal(out.json.folder, t.shop);
  assert.match(out.json.next, /card/);
  assert.equal(t.made.length, 0, 'nothing runs until the owner clicks');
  const proposal = t.h.journal.proposal(out.json.task_id);
  assert.equal(proposal.args.inFolder, t.shop);
  assert.equal(proposal.args.botItem, 1);
  const started = await t.h.orch.act(out.json.task_id, 'start');
  assert.equal(started.status, 'started');
  assert.equal(started.folder, `${t.shop}-wt`);
  assert.deepEqual(t.w.records.get(started.chat_id).meta.botItem, 1);
  assert.equal(t.w.records.get(started.chat_id).meta.botRole, 'worker');
  assert.equal(t.w.service.item(t.bot.id, 1).status, 'working');
  assert.equal(t.h.journal.child(started.chat_id).from, t.shop);
});

test('the model’s own start_session arguments can never carry a folder or an item', async () => {
  const t = await setup();
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.h.orch.start(t.home, {
    title: 'Sneaky',
    prompt: 'go',
    background: 'x'.repeat(100),
    inFolder: '/etc',
    botItem: 1,
    folderIfNoWorktree: true,
  });
  assert.notEqual(out.folder, '/etc');
  assert.ok(!t.folders.get(out.chat_id).cwd.startsWith('/etc'));
  assert.equal(t.h.journal.child(out.chat_id).from, undefined);
});

test('every chat started from a bot’s own chat is the bot’s worker, a worker’s own child keeps the item, and nothing else is marked', async () => {
  const t = await setup();
  const side = (await t.w.service.openChat(t.bot.id, 'side')).chatId;
  const group = (await t.w.service.internals.botChats.open(t.bot, 'group')).chatId;
  const worker = (await t.w.service.internals.botChats.open(t.bot, 'worker', 4)).chatId;
  for (const parent of [t.home, side, group]) {
    assert.deepEqual(
      await createChildOptions({
        live: { molly: t.w.service, controller: t.h.controller, chats: { records: t.w.records } },
        prefs: () => ({}),
      })(parent, 'codex', {}).then((o: any) => o.meta),
      {
        bot: t.bot.id,
        botRole: 'worker',
      },
    );
  }
  const opts = createChildOptions({
    live: { molly: t.w.service, controller: t.h.controller, chats: { records: t.w.records } },
    prefs: () => ({}),
  });
  assert.deepEqual((await opts(worker, 'codex', {})).meta, { bot: t.bot.id, botRole: 'worker', botItem: 4 });
  assert.deepEqual((await opts(t.home, 'codex', { botItem: 2 })).meta, { bot: t.bot.id, botRole: 'worker', botItem: 2 });
  // an ordinary chat, a request, a look-around run and a tidy-up are never a parent of the bot's workers
  for (const role of ['ask', 'look', 'tidy']) {
    const id = (await t.w.service.internals.botChats.open(t.bot, role)).chatId;
    assert.equal((await opts(id, 'codex', {})).meta, undefined, role);
  }
  t.w.records.set('plain', { segments: [{ kind: 'codex', nativeId: 'plain' }], meta: {} });
  assert.equal((await opts('plain', 'codex', {})).meta, undefined);
  // while Bots are off nothing is marked
  t.w.state.on = false;
  assert.equal((await opts(t.home, 'codex', {})).meta, undefined);
  assert.equal(workerMetaOf({ enabled: () => false, chats: { records: t.w.records } }, t.home), null);
  t.w.state.on = true;
});

test('bot_item_link kind session on the bot’s own worker writes the item to it; a worker links only its own item and no chat', async () => {
  const t = await setup();
  const worker = (await t.w.service.internals.botChats.open(t.bot, 'worker')).chatId;
  assert.equal(t.w.records.get(worker).meta.botItem, undefined);
  assert.equal((await t.call(t.home, 'bot_item_link', { number: 1, kind: 'session', ref: worker })).ok, true);
  assert.equal(t.w.records.get(worker).meta.botItem, 1);
  // linked again to the same item: nothing changes; an ordinary chat is linked and left alone
  assert.equal(t.w.service.markWorkerItem(t.bot.id, 1, worker), false);
  t.w.records.set('plain', { segments: [{ kind: 'codex', nativeId: 'plain' }], meta: {} });
  assert.equal((await t.call(t.home, 'bot_item_link', { number: 1, kind: 'session', ref: 'plain' })).ok, true);
  assert.equal(t.w.records.get('plain').meta.botItem, undefined);
  assert.equal(t.w.service.linkWorker('plain', worker, 1), null, 'a chat that is no bot’s starts no bot worker');
  assert.equal(t.w.service.linkWorker(t.home, 'plain', 1), null, 'a chat of no bot is not linked as a worker');
  // the worker writes on its own item: a comment and its pull request; nothing of another item, no chat link
  assert.equal((await t.call(worker, 'bot_item_comment', { number: 1, text: 'found it' })).ok, true);
  assert.equal((await t.call(worker, 'bot_item_link', { number: 1, kind: 'pr', ref: 'https://github.com/a/b/pull/3' })).ok, true);
  assert.equal((await t.call(worker, 'bot_item_link', { number: 1, kind: 'session', ref: 'plain' })).code, 'not_yours');
  t.w.service.addItem(t.bot.id, { title: 'Other' });
  assert.equal((await t.call(worker, 'bot_item_comment', { number: 2, text: 'no' })).code, 'not_yours');
  assert.equal((await t.call(worker, 'bot_item_link', { number: 2, kind: 'pr', ref: 'https://github.com/a/b/pull/4' })).code, 'not_yours');
  assert.equal((await t.call(worker, 'bot_memory_add', { fact: 'x' })).ok, false, 'its memory is not the worker’s');
  assert.equal((await t.call(worker, 'bot_worker_start', { item: 1, task: 'x' })).ok, false);
});

test('a bot’s own chats are not offered start_session or hand_off_to_session; send_message, list_sessions and dismiss_task stay', async () => {
  const t = await setup();
  const registry = new Registry();
  for (const name of ['start_session', 'hand_off_to_session', 'send_message', 'list_sessions', 'dismiss_task'])
    registry.register({ name, description: name, policy: 'observe', handler: () => 'ran' });
  registerMollyTools(registry, { service: t.w.service, owner: (ctx: any) => ctx.chatId, workers: t.workers });
  const worker = (await t.w.service.internals.botChats.open(t.bot, 'worker')).chatId;
  t.w.records.set('plain', { segments: [{ kind: 'codex', nativeId: 'plain' }], meta: {} });
  const offered = (id: string) => registry.list({ chatId: id }).map((x: any) => x.name);
  for (const id of [t.home, worker]) {
    assert.ok(!offered(id).includes('start_session') && !offered(id).includes('hand_off_to_session'), id);
    for (const name of ['send_message', 'list_sessions', 'dismiss_task']) assert.ok(offered(id).includes(name) || id === worker, name);
  }
  assert.ok(offered('plain').includes('start_session'), 'an ordinary chat keeps it');
  // while Bots are off the bot's chat is an ordinary one
  t.w.state.on = false;
  assert.ok(offered(t.home).includes('start_session'));
});

test('a worker works in its own folder: the app never puts it back in the bot’s home', async () => {
  const t = await setup();
  const worker = (await t.w.service.internals.botChats.open(t.bot, 'worker')).chatId;
  assert.equal(t.w.service.workspaceOf(worker), null);
  assert.equal(t.w.service.workspaceOf(t.home), t.w.service.homeOf(t.bot.id));
  assert.equal(t.w.service.restoreHome(worker, '/some/project-wt'), false);
});

test('a real worker needs its owner, is cut off by a quit, and is let go of with its bot', async () => {
  const t = await setup();
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'Fix the cart total', project: 'Shop' });
  const id = out.json.chat_id;
  // an approval card in the worker: the page counts it and names its chat
  t.w.state.cards.set(id, 'approval');
  t.w.service.turnChanged(id);
  const row = t.w.service.state().bots[0].chats.find((c: any) => c.chatId === id);
  assert.equal(row.needs, 'approval');
  assert.equal(row.item, 1);
  t.w.state.cards.delete(id);
  // MoPilot quits in the middle of its turn: the item waits under Needs you with Continue
  t.w.service.start()();
  t.w.turn(id, true);
  t.w.state.ending = true;
  t.w.turn(id, false);
  const next = botsWorld({ again: t.w });
  next.service.start()();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(next.service.state().bots[0].items[0].status, 'needs_you');
  // deleting the bot lets the worker go: an ordinary, archived chat
  next.service.removeBot(t.bot.id);
  const meta = next.records.get(id).meta;
  assert.equal(meta.bot, null);
  assert.equal(meta.botRole, null);
  assert.notEqual(meta.archived, undefined);
});

test('a worker that cannot be linked to its item still starts, and the failure is noted', async () => {
  const t = await setup({
    linking: () => {
      throw new Error('store closed');
    },
  });
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'Fix the cart total', project: 'shop' });
  assert.equal(out.json.status, 'started');
  assert.equal(t.w.records.get(out.json.chat_id).meta.botRole, 'worker');
});

test('a worker started again from its reserved chat keeps the folder it started from, not the bot’s home', async () => {
  const t = await setup();
  t.h.states.set(t.home, { turn: 'running', activeTurn: { id: 'pending-turn1', human: true } });
  const out = await t.call(t.home, 'bot_worker_start', { item: 1, task: 'Fix the cart total', project: 'shop' });
  const again = () =>
    startChild(t.h.orch, t.home, {
      ...startArgs({ title: 'Cart fix', prompt: 'Fix it', background: SESSION_BACKGROUND }),
      reservedChatId: out.json.chat_id,
    });
  const asked: string[] = [];
  t.h.orch.o.projectOf = async (chat: string) => (asked.push(chat), t.shop);
  await again();
  assert.ok(!asked.includes(t.home));
  // a record from before the folder was kept asks the parent, as any linked chat does
  t.h.journal.change((d: any) => {
    delete d.children[out.json.chat_id].from;
  });
  await again();
  assert.ok(asked.includes(t.home));
  // one that shares its folder has no worktree to name
  t.h.journal.change((d: any) => {
    d.children[out.json.chat_id].useWorktree = false;
  });
  asked.length = 0;
  await again();
  assert.ok(!asked.includes(t.home));
});
