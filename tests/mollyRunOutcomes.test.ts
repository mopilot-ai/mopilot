// What a person is told when something a bot does for them does not work out, on a real store: a handed chat the bot cannot be told of, a link to a chat, how a background run ended, and Try again on a paused bot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { world } from './support/molly-rhythms-world.ts';

const require = createRequire(import.meta.url);
const { RUN_GRACE_MS } = require('../electron/molly/rhythms.cjs');

test('a chat handed over while the bot cannot be told is followed, says why, and is told at a later look', async () => {
  const w = world();
  w.records.set('chat-1', { segments: [{ kind: 'codex' }], updatedAt: 5, meta: {} });
  await w.service.openChat(w.bot.id, 'home');
  w.failSends(true);
  const { item, wait, notTold } = await w.service.handChat(w.bot.id, 'chat-1', { title: 'Fix login', goal: 'merged' });
  assert.equal(notTold, 'The message could not be sent.');
  assert.equal(item.title, 'Follow: Fix login');
  assert.deepEqual(wait.spec, { seenAt: 5, untold: { goal: 'merged' } });
  await w.service.checkHanded();
  assert.match(w.errors.at(-1)!.message, /send failed/);
  assert.deepEqual(w.store.waits.get(wait.id).spec.untold, { goal: 'merged' }, 'still to be told');
  w.failSends(false);
  w.records.get('chat-1').updatedAt = 9;
  await w.service.checkHanded();
  assert.match(JSON.stringify(w.sent.at(-1)), /handed you a chat to follow: \\"Fix login\\".*item #1\. Their goal: merged\./);
  assert.deepEqual(w.store.waits.get(wait.id).spec, { seenAt: 9 });
  const told = w.sent.length;
  await w.service.checkHanded();
  assert.equal(w.sent.length, told, 'told once');
  w.done();
});

test('a chat whose Home Chat cannot be made is not handed over at all', async () => {
  const w = world();
  // the bot's agent cannot start a chat
  w.service.updateBot(w.bot.id, { harness: 'claude' });
  w.records.set('chat-1', { segments: [{ kind: 'codex' }], updatedAt: 5, meta: {} });
  await assert.rejects(w.service.handChat(w.bot.id, 'chat-1'));
  assert.deepEqual(w.store.items.list(w.bot.id), []);
  assert.deepEqual(w.store.waits.open('chat'), []);
  w.done();
});

test('a link to a chat that was handed over says gone only once that chat is deleted', async () => {
  const w = world();
  w.records.set('chat-1', { segments: [{ kind: 'codex' }], updatedAt: 5, meta: {} });
  await w.service.handChat(w.bot.id, 'chat-1');
  const links = () => w.service.state().bots[0].items[0].links;
  assert.equal(links()[0].gone, undefined);
  w.records.get('chat-1').meta.archived = 1;
  assert.equal(links()[0].gone, undefined, 'an archived chat still opens');
  w.records.delete('chat-1');
  assert.equal(links()[0].gone, true);
  w.service.closeItem(w.bot.id, 1);
  assert.equal(w.service.state().bots[0].closed[0].links[0].gone, true);
  w.done();
});

test('a background run ends as its turn did: done when it completed, else failed with the cause', async () => {
  const w = world();
  const tidied = () => w.store.setting.get(`tidy:left:${w.bot.id}`);
  const run = async (kind: 'look' | 'tidy', end: (chatId: string) => void) => {
    w.tick(1000);
    const started = await w.service.runNow(w.bot.id, kind);
    end(started.chatId);
    return w.store.runs.get(started.id);
  };
  const failing = (failure: object) => (chatId: string) => {
    w.service.turnFailed(chatId, failure);
    w.service.turnEnded(chatId, { completed: false });
  };
  assert.equal((await run('tidy', failing({ signal: 'usageLimitExceeded' }))).note, "The bot's agent is out of usage.");
  assert.equal(tidied(), null, 'a failed tidy-up is not a tidied memory');
  assert.equal((await run('look', failing({ message: 'boom' }))).note, 'Its turn failed.');
  const stopped = await run('look', (id) => w.service.turnEnded(id, { completed: false }));
  assert.deepEqual([stopped.status, stopped.note], ['failed', 'Its turn stopped before it finished.']);
  const skipped = await run('look', (id) => {
    w.service.runSkipped(id);
    w.service.turnEnded(id);
  });
  assert.equal(skipped.note, 'It needed your approval, which a background run cannot ask for.');
  const crashed = await run('look', (id) => w.service.turnCrashed(id));
  assert.deepEqual([crashed.status, crashed.note], ['failed', 'Its agent quit before it finished.']);
  const done = await run('tidy', (id) => w.service.turnEnded(id, { completed: true }));
  assert.equal(done.status, 'done');
  assert.notEqual(tidied(), null);
  // a run already ended, and a chat that is no run, are left alone
  w.service.turnFailed(done.chatId, { message: 'late' });
  w.service.runSkipped(done.chatId);
  w.service.turnCrashed('nobody');
  assert.equal(w.store.runs.get(done.id).status, 'done');
  // the cause is heard but the turn's end is not: the quiet chat is still a failed run
  const unheard = await run('look', (id) => w.service.turnFailed(id, { message: 'boom' }));
  w.tick(RUN_GRACE_MS + 1);
  await w.service.tickRuns();
  assert.equal(w.store.runs.get(unheard.id).status, 'failed');
  // a turn the quit stops says so
  const quit = await run('look', (id) => {
    w.quit();
    w.service.turnEnded(id, { completed: false });
  });
  assert.equal(quit.note, 'MoPilot closed before it finished.');
  w.done();
});

test('a run whose first message is still on its way ends as the send does: refused says why, accepted as its turn ended', async () => {
  const w = world();
  w.failSends(true);
  const refused = await w.service.runNow(w.bot.id, 'look');
  assert.deepEqual([refused.status, refused.note], ['failed', 'The message could not be sent.']);
  w.failSends(false);
  w.whileSending((id) => w.service.turnEnded(id, { completed: true }));
  const quick = await w.service.runNow(w.bot.id, 'tidy');
  assert.equal(quick.status, 'done');
  assert.notEqual(w.store.setting.get(`tidy:left:${w.bot.id}`), null);
  w.whileSending((id) => w.service.turnCrashed(id));
  const crashed = await w.service.runNow(w.bot.id, 'look');
  assert.deepEqual([crashed.status, crashed.note], ['failed', 'Its agent quit before it finished.']);
  w.done();
});

test('a run still open when the app starts again was cut off by closing it', async () => {
  const w = world();
  const run = await w.service.runNow(w.bot.id, 'tidy');
  await w.restarted().tickRuns();
  const ended = w.store.runs.get(run.id);
  assert.deepEqual([ended.status, ended.note], ['failed', 'MoPilot closed before it finished.']);
  assert.equal(w.store.setting.get(`tidy:left:${w.bot.id}`), null);
  w.done();
});

test('Try again on a paused bot keeps the undelivered reminder and says the bot is paused', async () => {
  const w = world();
  await w.service.openChat(w.bot.id, 'home');
  const wait = w.service.addWait(w.bot.id, { when: '1m', prompt: 'Check CI' });
  w.store.waits.saveSpec(wait.id, { undelivered: { cause: 'x', at: 1 } });
  w.service.updateBot(w.bot.id, { paused: true });
  assert.throws(() => w.service.retryWait(w.bot.id, wait.id), /Molly is paused\. Resume it, then try again\./);
  assert.equal(w.store.waits.get(wait.id).spec.undelivered.cause, 'x');
  w.done();
});
