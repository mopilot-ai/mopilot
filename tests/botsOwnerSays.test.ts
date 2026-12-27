// What the owner does on a bot's items reaches the bot: an answer, a comment, an item they open and a suggestion they start each go into its Home Chat as the owner's own message before the item changes; when its agent cannot take it, nothing looks done and the page says why.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botsWorld as world, callTool as call } from './support/botsWorld.ts';

const SIGNED_OUT = 'Not logged in. Please run /login';

async function withBot(w: any = world()) {
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const last = () => w.sent.at(-1);
  const item = (n: number) => w.service.item(bot.id, n);
  const comments = (n: number) =>
    w.service
      .itemEvents(bot.id, n)
      .filter((e: any) => e.kind === 'comment')
      .map((e: any) => [e.actor, e.data.text]);
  return { w, bot, chatId, last, item, comments };
}

test('words on an item that asks nothing are a comment, and an answer sets it back to work, each told to the bot', async () => {
  const { w, bot, chatId, last, item, comments } = await withBot();
  w.service.addItem(bot.id, { title: 'Fix it' });
  const said = await w.service.ownerSays(bot.id, 1, '  Mind the flaky one  ');
  assert.equal(said.status, 'working');
  assert.equal(last().chatId, chatId);
  assert.equal(last().item.text, 'On item #1 "Fix it": Mind the flaky one');
  assert.deepEqual(last().item.opts, { human: true });
  assert.deepEqual(comments(1), [['owner', 'Mind the flaky one']]);
  w.service.updateItem(bot.id, 1, { status: 'needs_you', ask: { text: 'Left or right?', options: ['Left', 'Right'] } });
  await w.service.ownerSays(bot.id, 1, 'Neither');
  assert.equal(last().item.text, 'On item #1 "Fix it" you asked: Left or right?\nMy answer: Neither');
  assert.equal(item(1).status, 'working');
  assert.equal(item(1).ask, null);
  // needs you with no question on it: the words still set it going again
  w.service.updateItem(bot.id, 1, { status: 'needs_you' });
  await w.service.ownerSays(bot.id, 1, 'Go on');
  assert.equal(last().item.text, 'On item #1 "Fix it": Go on');
  assert.equal(item(1).status, 'working');
  await assert.rejects(w.service.ownerSays(bot.id, 9, 'x'), { code: 'not_found' });
  await assert.rejects(w.service.ownerSays(bot.id, 1, '   '), { code: 'bad_comment' });
  w.done();
});

test('an answer the bot could not be given changes nothing: no comment, still waiting, and the cause in plain words', async () => {
  const { w, bot, item, comments } = await withBot();
  w.service.addItem(bot.id, { title: 'Fix it' });
  w.service.updateItem(bot.id, 1, { status: 'needs_you', ask: { text: 'Left?' } });
  const sent = w.sent.length;
  w.state.failSend = SIGNED_OUT;
  await assert.rejects(w.service.ownerSays(bot.id, 1, 'Yes'), { code: 'not_sent', message: "The bot's agent is signed out." });
  assert.equal(w.sent.length, sent);
  assert.equal(item(1).status, 'needs_you');
  assert.deepEqual(comments(1), []);
  assert.equal(w.service.state().bots[0].agentProblem, 'signed-out', 'the page says it on the bot too');
  w.state.failSend = false;
  await w.service.ownerSays(bot.id, 1, 'Yes');
  assert.equal(w.service.state().bots[0].agentProblem, null);
  w.done();
});

test('a bot quick enough to change the item while it is told keeps its change', async () => {
  const { w, bot, item, comments } = await withBot();
  w.service.addItem(bot.id, { title: 'Fix it' });
  w.service.updateItem(bot.id, 1, { status: 'needs_you', ask: { text: 'Left?' } });
  w.state.onSend = () => w.service.updateItem(bot.id, 1, { status: 'waiting', ask: null });
  await w.service.ownerSays(bot.id, 1, 'Yes');
  assert.equal(item(1).status, 'waiting');
  assert.deepEqual(comments(1), [['owner', 'Yes']]);
  // an item the owner opened that the bot already took further stays there
  w.state.onSend = () => w.service.updateItem(bot.id, 2, { status: 'waiting' });
  const opened = await w.service.ownerOpens(bot.id, { title: 'Watch CI' });
  assert.equal(opened.status, 'waiting');
  w.done();
});

test('an item the owner opens starts once the bot was told; one it could not be told of stays planned and says why', async () => {
  const { w, bot, last, item } = await withBot();
  const one = await w.service.ownerOpens(bot.id, { title: 'Fix it', doneMeans: 'CI is green.' });
  assert.equal(one.status, 'working');
  assert.equal(last().item.text, 'I opened item #1 "Fix it". Done means: CI is green. Please start on it.');
  const bare = await w.service.ownerOpens(bot.id, { title: 'Look around' });
  assert.equal(bare.status, 'working');
  assert.equal(last().item.text, 'I opened item #2 "Look around". Please start on it.');
  w.state.failSend = true;
  const stuck = await w.service.ownerOpens(bot.id, { title: 'Later' });
  assert.equal(stuck.status, 'planned');
  assert.equal(stuck.notStarted, "The bot's agent would not start.");
  assert.equal(item(3).status, 'planned');
  assert.throws(() => w.service.ownerOpens(bot.id), /needs a title/);
  w.done();
});

test('the owner’s first words make the Home Chat when there is none, after the first-run message', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  await w.service.ownerOpens(bot.id, { title: 'Fix it' });
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[0].item.text, /Molly/);
  assert.equal(w.sent[0].item.opts.human, false, 'the first-run message is MoPilot’s');
  assert.match(w.sent[1].item.text, /^I opened item #1/);
  w.done();
});

test('starting a suggestion tells the bot; one longer than a title keeps its whole text on the item', async () => {
  const { w, bot, last } = await withBot();
  const short = w.service.suggest(bot.id, 'Fix the flaky test');
  const started = await w.service.startSuggestion(bot.id, short.id);
  assert.equal(started.status, 'working');
  assert.equal(started.description, null);
  assert.equal(last().item.text, 'Yes to your suggestion: Fix the flaky test\nIt is item #1 now. Please start on it.');
  const text = `${'word '.repeat(23)}wor😀 and what comes after it, so that it is much longer than a title may be`;
  const long = await w.service.startSuggestion(bot.id, w.service.suggest(bot.id, text).id);
  assert.ok(long.title.length <= 120);
  assert.match(long.title, /…$/);
  assert.doesNotMatch(long.title, /\p{Cs}/u, 'no half of an emoji');
  assert.equal(long.description, text);
  assert.ok(last().item.text.includes(text));
  w.state.failSend = SIGNED_OUT;
  const stuck = await w.service.startSuggestion(bot.id, w.service.suggest(bot.id, 'Another').id);
  assert.equal(stuck.status, 'planned');
  assert.equal(stuck.notStarted, "The bot's agent is signed out.");
  w.done();
});

test('an item a bot plans is not shown as under way until a worker is linked to it', async () => {
  const { w, bot, chatId, item } = await withBot();
  await call(w, chatId, 'bot_item_add', { title: 'Plan the page' });
  assert.equal(item(1).status, 'planned');
  await call(w, chatId, 'bot_item_link', { number: 1, kind: 'url', ref: 'https://example.com/a' });
  assert.equal(item(1).status, 'planned', 'a link to read is no work');
  const worker = (await w.service.internals.botChats.open(bot, 'worker', 1)).chatId;
  assert.equal((await call(w, chatId, 'bot_item_link', { number: 1, kind: 'session', ref: worker })).ok, true);
  assert.equal(item(1).status, 'working');
  // an item already past planning keeps its status
  w.service.updateItem(bot.id, 1, { status: 'waiting' });
  w.service.linkItem(bot.id, 1, 'session', chatId);
  assert.equal(item(1).status, 'waiting');
  w.done();
});

test('the reminders of a paused bot wait and go when it is resumed', async () => {
  const { w, bot, last } = await withBot();
  const wait = w.service.addWait(bot.id, { when: '10m', prompt: 'Check the build' });
  w.service.updateBot(bot.id, { paused: true });
  w.tick(11 * 60_000);
  const sent = w.sent.length;
  await w.service.tick();
  assert.equal(w.sent.length, sent, 'a paused bot is told nothing');
  assert.equal(w.store.waits.get(wait.id).status, 'open');
  assert.equal(w.store.waits.get(wait.id).attempts, 0, 'and no try is used up');
  w.service.updateBot(bot.id, { paused: false });
  await w.service.tick();
  assert.equal(w.store.waits.get(wait.id).status, 'fired');
  assert.match(last().text, /Check the build/);
  w.done();
});
