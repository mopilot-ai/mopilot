// The edges of what Bots hold: a pass cut short, a bot or chat gone mid-pass, words for a refused switch, memory and agent-problem notes, and the app's own wiring of a stop, a turn's end and the kept copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { botsWorld as world } from './support/botsWorld.ts';
import { world as ipcWorld } from './support/molly-ipc-world.ts';

const require = createRequire(import.meta.url);
const { createDueWaits } = require('../electron/molly/dueWaits.cjs');
const { createHanded } = require('../electron/molly/handed.cjs');
const { withHarnessChoice } = require('../electron/molly/harnessChoice.cjs');
const { noteAgentProblem, clearAgentProblem, agentProblemOf } = require('../electron/molly/undelivered.cjs');
const PR = 'https://github.com/acme/app/pull/12';
const { labsRows } = require('../shared/labs.mjs');

const failure = (code: string, message: string) => Object.assign(new Error(message), { code });

test('a due wait whose bot is gone ends, and one met after Bots went off is left alone', async () => {
  const settled: any[] = [];
  const s: any = {
    waits: { due: () => [{ id: 'w', botId: 'gone', spec: {} }], settle: (...a: any[]) => settled.push(a) },
    bots: { get: () => null },
  };
  const due = createDueWaits({ enabled: () => true, sync: () => s, botChats: {}, rhythms: {}, broadcast: () => undefined, now: () => 1 });
  await due.tick();
  assert.deepEqual(settled, [['w', 'canceled', 'bot deleted']]);
});

test('a followed chat whose Home Chat cannot be made is noted and tried again, and a pass stopped by off tells nothing', async () => {
  const errors: Error[] = [];
  let on = true;
  const open = [{ id: 'w', botId: 'b', itemNumber: 1, chatId: 'gone', ref: 'x', prompt: 'p', spec: { seenAt: 0 } }];
  const s: any = {
    waits: { open: () => open, settle: () => undefined },
    bots: { get: () => ({ id: 'b', paused: false }) },
    items: { get: () => ({ number: 1, status: 'working' }) },
  };
  const handed = createHanded({
    need: () => s,
    sync: () => s,
    enabled: () => on,
    botChats: {
      isUsable: () => false,
      ensureHome: async () => {
        throw new Error('no home');
      },
    },
    recordOf: () => null,
    broadcast: () => undefined,
    onError: (e: Error) => errors.push(e),
  });
  await handed.check();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, 'no home');
  // off before the first wait: the pass tells nothing and reads nothing
  on = true;
  const second = createHanded({
    need: () => s,
    sync: () => s,
    enabled: () => {
      const was = on;
      on = false;
      return was;
    },
    botChats: {},
    recordOf: () => assert.fail('nothing is read after off'),
    broadcast: () => undefined,
    onError: (e: Error) => errors.push(e),
  });
  await second.check();
  assert.equal(errors.length, 1);
});

test('a harness change keeps the model the owner named, and only a different agent clears the old model', () => {
  assert.deepEqual(withHarnessChoice({ harness: 'codex' }, { harness: 'codex' }, failure), { harness: 'codex' });
  assert.deepEqual(withHarnessChoice({ harness: 'claude', model: 'm' }, { harness: 'codex' }, failure), { harness: 'claude', model: 'm' });
  assert.deepEqual(withHarnessChoice({ harness: 'claude' }, { harness: 'codex' }, failure), { harness: 'claude', model: null });
  assert.deepEqual(withHarnessChoice({ name: 'x' }, { harness: 'codex' }, failure), { name: 'x' });
  assert.throws(() => withHarnessChoice({ harness: 'terminal' }, { harness: 'codex' }, failure), /can chat/);
});

test('an agent problem is noted only for signed out or out of usage, and cleared once, so an ordinary failure leaves what was there', () => {
  const settings = new Map<string, string>();
  const s: any = { setting: { get: (k: string) => settings.get(k) ?? null, set: (k: string, v: string) => settings.set(k, v) } };
  clearAgentProblem(s, 'b');
  assert.equal(settings.size, 0, 'nothing to clear writes nothing');
  noteAgentProblem(s, 'b', new Error('The network dropped'));
  assert.equal(agentProblemOf(s, 'b'), null, 'an ordinary failure says nothing about the agent');
  noteAgentProblem(s, 'b', new Error('Not logged in. Please run /login'));
  assert.equal(agentProblemOf(s, 'b'), 'signed-out');
  noteAgentProblem(s, 'b', new Error('The network dropped'));
  assert.equal(agentProblemOf(s, 'b'), 'signed-out', 'the next ordinary failure does not clear it');
  clearAgentProblem(s, 'b');
  assert.equal(agentProblemOf(s, 'b'), null);
});

test('a pull-request wait whose bot row is gone ends, and the runs stop when Bots go off between two bots', async () => {
  const w = world({ readPr: async () => assert.fail('a gone bot’s wait reads nothing') });
  const a = w.service.createBot({ name: 'Molly' });
  const b = w.service.createBot({ name: 'Scout' });
  const { chatId } = await w.service.openChat(a.id, 'home');
  const wait = w.service.watchPr(a.id, chatId, { url: PR });
  w.store.db.exec('PRAGMA foreign_keys = OFF');
  w.store.db.prepare('DELETE FROM bots WHERE id = ?').run(b.id);
  w.store.db.prepare('UPDATE waits SET bot_id = ? WHERE id = ?').run('ghost', wait.id);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(wait.id).status, 'canceled');
  w.done();
});

test('runs stop when Bots go off after the first bot’s look-around started', async () => {
  const w = world();
  const a = w.service.createBot({ name: 'Molly' });
  const b = w.service.createBot({ name: 'Scout' });
  for (const bot of [a, b]) w.service.setSettings(bot.id, { lookAround: { on: true } });
  w.state.onSend = () => (w.state.on = false);
  await w.service.tickRuns();
  assert.equal(w.store.runs.last(a.id, 'look')?.status, 'running');
  assert.equal(w.store.runs.last(b.id, 'look'), null, 'the second never started');
  w.done();
});

test('a memory line is remembered in a file that holds only a header, and a turn ending in no bot’s chat changes nothing', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const file = path.join(w.root, bot.slug, 'MEMORY.md');
  fs.writeFileSync(file, '# Memory\n');
  assert.equal(w.service.rememberMemory(bot.id, 'Uses pnpm').added, true);
  assert.match(fs.readFileSync(file, 'utf8'), /# Memory\n.*Uses pnpm/);
  w.service.turnEnded('nobody');
  // a bot’s first turn end knows no earlier copy of its soul: nothing changed
  const home = (await w.service.openChat(bot.id, 'home')).chatId;
  w.service.turnEnded(home);
  // a soul file taken away reads as empty, without failing the turn
  fs.rmSync(path.join(w.root, bot.slug, 'SOUL.md'));
  w.service.turnEnded(home);
  w.done();
});

test('Labs lists a feature only while the one it needs is on', () => {
  assert.deepEqual(
    labsRows({}).map((r: any) => r.key),
    ['molly'],
  );
  assert.deepEqual(
    labsRows({ molly: true }).map((r: any) => r.key),
    ['molly'],
  );
});

test('the app’s wiring stops a working chat before delete, reads memory after a turn, and shows the kept copy', async () => {
  const stopped: string[] = [];
  const revealed: string[] = [];
  const w = ipcWorld({ reveal: (p: string) => revealed.push(p) });
  (w.live.controller as any).stopChat = async (id: string) => void stopped.push(id);
  const bot: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  const { chatId } = ((await w.handlers.get('molly:openChat')!(bot.id, 'home')) as any).value;
  (w.live.controller as any).state.get = () => ({ turn: 'running', queue: [] });
  // a turn that ended in a bot's chat reads its memory; one that fails is noted, never thrown
  (w.live.controller as any).onFinished({ chatId });
  await w.handlers.get('molly:remove')!(bot.id);
  assert.deepEqual(stopped, [chatId]);
  assert.equal(((await w.handlers.get('molly:revealCopy')!()) as any).error.message, 'There is no copy to show.');
  assert.deepEqual(revealed, [], 'the store’s own file is never shown as the copy');
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('the app’s wiring tells a room its member’s turn ended and notes a failing turn for the bot', async () => {
  const w = ipcWorld();
  const bot: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  const { chatId } = ((await w.handlers.get('molly:openChat')!(bot.id, 'home')) as any).value;
  const controller = w.live.controller as any;
  const read = async () => ((await w.handlers.get('molly:state')!()).value as any).bots[0].agentProblem;
  controller.onFailure(chatId, { signal: 'usageLimitExceeded', message: 'limit' });
  assert.equal(await read(), 'usage-limit', 'a failing turn of the bot’s chat shows on its page');
  assert.doesNotThrow(() => controller.onFinished({ chatId, completed: false }));
  assert.equal(await read(), 'usage-limit', 'a turn that did not complete clears nothing');
  w.store.db.close();
  assert.doesNotThrow(() => controller.onFailure(chatId, { signal: 'usageLimitExceeded' }));
  assert.doesNotThrow(() => controller.onFinished({ chatId, completed: true }));
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('a damaged store’s kept copy is what the file manager shows, in words with no path or raw text', async () => {
  const revealed: string[] = [];
  const w = ipcWorld({ realStore: true, reveal: (p: string) => revealed.push(p) });
  fs.mkdirSync(path.join(w.dir, 'molly'), { recursive: true });
  fs.writeFileSync(path.join(w.dir, 'molly', 'molly.db'), 'this is not a database, only words '.repeat(100));
  const state: any = ((await w.handlers.get('molly:state')!()) as any).value;
  assert.equal(state.ok, false);
  assert.equal(state.error.message, 'Your bots could not be read. A copy was kept.', 'no path, no raw text');
  await w.handlers.get('molly:revealCopy')!();
  assert.match(revealed[0], /molly\.db\.damaged-/);
  assert.equal(fs.existsSync(revealed[0]), true);
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('a turn that ends when the bots’ store cannot be read is noted and never thrown into the chat', async () => {
  const w = ipcWorld();
  const bot: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  const { chatId } = ((await w.handlers.get('molly:openChat')!(bot.id, 'home')) as any).value;
  w.store.db.close();
  assert.doesNotThrow(() => (w.live.controller as any).onFinished({ chatId }));
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});

test('turning Bots off after one pull request was told leaves the next unread', async () => {
  const w = world({
    readPr: async () => ({ state: 'OPEN', head: 'new', pending: 0, checks: 1, checksPassed: true, mergeable: 'MERGEABLE', events: [] }),
  });
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const one = w.service.watchPr(bot.id, chatId, { url: PR });
  const two = w.service.watchPr(bot.id, chatId, { url: 'https://github.com/acme/app/pull/13' });
  for (const wait of [one, two])
    w.store.waits.saveSpec(wait.id, { ...wait.spec, baseline: { head: 'old', pending: 0, conflict: false, feedback: [] } });
  w.state.onSend = () => (w.state.on = false);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(one.id).status, 'fired');
  assert.equal(w.store.waits.get(two.id).status, 'open', 'the second was left for when Bots are on');
  w.done();
});

test('once the Home Chat has switched to the bot’s new agent at its next message, the page is told and the note is dropped', async () => {
  const w = world({ moveHome: async () => undefined });
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  w.service.updateBot(bot.id, { harness: 'claude' });
  await w.service.followHarness(bot.id);
  assert.deepEqual(w.service.state().bots[0].homeMove, { pending: true, error: null });
  // a turn of the old session ending before the next message changes nothing
  const told = w.broadcasts.length;
  w.service.turnEnded(chatId);
  assert.equal(w.broadcasts.length, told);
  assert.deepEqual(w.service.state().bots[0].homeMove, { pending: true, error: null });
  // the next message moved the chat: its turn ending tells the page
  w.records.get(chatId).segments = [{ kind: 'claude', nativeId: 'n' }];
  w.service.turnEnded(chatId);
  assert.ok(w.broadcasts.length > told, 'pages read again');
  assert.equal(w.service.state().bots[0].homeMove, null);
  const after = w.broadcasts.length;
  w.service.turnEnded(chatId);
  assert.equal(w.broadcasts.length, after, 'and only once');
  // a bot that never changed its agent has no note to drop
  const other = w.service.createBot({ name: 'Scout' });
  const home = (await w.service.openChat(other.id, 'home')).chatId;
  w.service.turnEnded(home); // its memory is read for the first time
  const opened = w.broadcasts.length;
  w.service.turnEnded(home);
  assert.equal(w.broadcasts.length, opened);
  w.done();
});

test('the app’s wiring records a background run whose turn failed, was skipped or lost its agent', async () => {
  const w = ipcWorld();
  const bot: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  const controller = w.live.controller as any;
  const run = async () => ((await w.handlers.get('molly:runNow')!(bot.id, 'look')) as any).value;
  const note = (id: string) => w.store.runs.get(id).note;
  const failed = await run();
  controller.onFailure(failed.chatId, { signal: 'usageLimitExceeded' });
  controller.onFinished({ chatId: failed.chatId, completed: false });
  assert.equal(note(failed.id), "The bot's agent is out of usage.");
  const skipped = await run();
  controller.onSkipped(skipped.chatId);
  controller.onFinished({ chatId: skipped.chatId, completed: false });
  assert.match(note(skipped.id), /needed your approval/);
  const crashed = await run();
  controller.onCrash(crashed.chatId);
  assert.equal(note(crashed.id), 'Its agent quit before it finished.');
  w.store.db.close();
  assert.doesNotThrow(() => controller.onSkipped(crashed.chatId));
  assert.doesNotThrow(() => controller.onCrash(crashed.chatId));
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});
