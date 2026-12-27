// What a phone's list row says beside its chat's state (electron/remote/rowFacts.cjs): the waiting card in one line, the start of a turn this app began, and neither where it is not known
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rig, settle } from './support/remote-kit.ts';

const require = createRequire(import.meta.url);
const { RowFacts, askLine } = require('../electron/remote/rowFacts.cjs');
const phone = { kind: 'phone', pairId: 'p1', follows: new Set() };
const list = async (r: any) => (await r.service.call(phone, 'chats.recent', { limit: 50, offset: 0 })).chats[0];
const command = (detail: string) => ({ id: 'a', title: 'Run this command?', detail, version: 'v' });

test('a command card reads as its command, any other card as its title, in one line that is never longer than two rows', () => {
  assert.equal(askLine(command('git status --short\nTo see what changed')), 'Run git status --short?');
  assert.equal(
    askLine(command('Permanent command prefix: ["git"]\n\n  git push --force-with-lease  ')),
    'Run git push --force-with-lease?',
    'what a lasting permission would cover is not what runs now',
  );
  assert.equal(askLine(command('')), 'Run this command?', 'a command the card does not name');
  assert.equal(askLine({ title: 'Which folder should I keep?\nPick one', choices: [] }), 'Which folder should I keep?');
  assert.equal(
    askLine({
      title: 'A question for you',
      questions: [{ question: 'Keep `main` or **drop** it?\nIt is old.' }, { question: 'And then?' }],
    }),
    'Keep main or drop it?',
    'a question card says the question, without the marks a list row does not draw',
  );
  assert.equal(askLine({ title: 'Edit __init__.py?', questions: [] }), 'Edit __init__.py?', "the app's own title keeps every character");
  assert.equal(askLine({ title: ' ' }), null);
  assert.equal(askLine(undefined), null);
  const long = askLine(command(`echo ${'😀'.repeat(200)}`))!;
  assert.ok(long.length <= 160 && long.endsWith('…'));
  assert.doesNotMatch(long, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'no half of an emoji is left');
});

test('the start of a turn is when this app began it: naming it moves nothing, a turn it did not see begin has none', () => {
  const facts = new RowFacts({ cardsOf: async () => [], late: () => undefined });
  assert.equal(facts.since('c'), undefined);
  facts.note('c', { turn: 'running', activeTurn: { id: 'pending-1' } }, 1000);
  facts.note('c', { turn: 'running', activeTurn: { id: 'pending-1' } }, 1500);
  facts.note('c', { activeTurn: { id: 't1' } }, 2000);
  facts.note('c', { turn: 'awaitingUser', approvals: [{}] }, 3000);
  facts.note('c', { turn: 'running', approvals: [] }, 4000);
  facts.note('c', { activeTurn: { id: 't1', userEngaged: true } }, 4500);
  facts.note('c', { progressAt: 5000 }, 5000);
  assert.equal(facts.since('c'), 1000, 'still the same turn');
  facts.note('c', { turn: 'running', activeTurn: { id: 'pending-2' } }, 6000);
  assert.equal(facts.since('c'), 6000, 'the next message is a new turn');
  facts.note('c', { activeTurn: { id: 't2' } }, 6100);
  facts.note('c', { activeTurn: { id: 't3' } }, 7000);
  assert.equal(facts.since('c'), undefined, 'a turn the agent began by itself');
  for (const over of [{ turn: 'idle' }, { turn: 'crashed' }, { activeTurn: null }]) {
    facts.note('c', { turn: 'running', activeTurn: { id: 'pending-3' } }, 8000);
    facts.note('c', over, 9000);
    assert.equal(facts.since('c'), undefined, JSON.stringify(over));
  }
});

test('the list carries what a waiting chat asks and since when a running one works, and nothing of either for the rest', async () => {
  let turn = 'awaitingUser';
  const r = rig({ ops: { turn: () => turn } });
  assert.equal((await list(r)).ask, 'Run ls?');
  assert.equal((await list(r)).since, undefined);
  r.service.onSessionPatch({ chatId: 'c1', rev: 1, patch: { turn: 'running', activeTurn: { id: 'pending-9' }, approvals: [] } });
  turn = 'running';
  const running = await list(r);
  assert.deepEqual([running.state, running.since, 'ask' in running], ['running', 1000, false]);
  r.service.onSessionPatch({ chatId: 'c1', rev: 2, patch: { turn: 'idle', activeTurn: null } });
  turn = 'idle';
  const idle = await list(r);
  assert.deepEqual([idle.state, 'ask' in idle, 'since' in idle], ['idle', false, false]);
});

test('a card that is slow to read holds the list no longer than Git’s numbers do; its words are told and in the next list, read once', async () => {
  let reads = 0;
  let answer: (cards: any[]) => void = () => undefined;
  const r = rig({ ops: { turn: () => 'awaitingUser', cardsOf: () => (reads++, new Promise<any[]>((resolve) => (answer = resolve))) } });
  let told = 0;
  r.service.listChanged = { changed: () => void told++ };
  const t0 = Date.now();
  const [first, second] = await Promise.all([list(r), list(r)]);
  assert.ok(Date.now() - t0 < 1000, `answered in ${Date.now() - t0} ms`);
  assert.deepEqual(['ask' in first, 'ask' in second], [false, false]);
  assert.equal(reads, 1, 'two lists share one read');
  answer([{ title: 'Which folder should I keep?' }]);
  await settle();
  assert.ok(told >= 1, 'phones read the list again');
  assert.equal((await list(r)).ask, 'Which folder should I keep?');
  assert.equal(reads, 1, 'kept until the cards change');
});

test('a waiting chat whose cards have no words keeps its plain row, and is not read again', async () => {
  let reads = 0;
  const facts = new RowFacts({ cardsOf: async () => (reads++, [{ title: ' ' }]), late: () => undefined });
  assert.deepEqual([...(await facts.asksWithin(['c'], 1000))], []);
  assert.deepEqual([...(await facts.asksWithin(['c'], 1000))], []);
  assert.equal(reads, 1);
});

test('words of a card that was taken down while it was read are never shown, and a read that fails leaves the row its plain words', async () => {
  const answers: ((cards: any[]) => void)[] = [];
  let fail = false;
  const cardsOf = () =>
    fail ? Promise.reject(new Error('the transcript is gone')) : new Promise<any[]>((resolve) => void answers.push(resolve));
  let told = 0;
  const facts = new RowFacts({ cardsOf, late: () => void told++ });
  const first = facts.asksWithin(['c'], 5);
  assert.deepEqual([...(await first)], []);
  facts.note('c', { approvals: [{}] }, 1);
  const second = facts.asksWithin(['c'], 1000);
  await settle();
  answers[0]([{ title: 'The old question?' }]);
  await settle();
  answers[1]([{ title: 'The new question?' }]);
  assert.deepEqual([...(await second)], [['c', 'The new question?']]);
  await settle();
  assert.deepEqual([...(await facts.asksWithin(['c'], 5))], [['c', 'The new question?']]);
  fail = true;
  facts.note('c', { questions: [] }, 2);
  told = 0;
  assert.deepEqual([...(await facts.asksWithin(['c'], 1000))], []);
  await settle();
  assert.equal(told, 0, 'nothing new to say');
});
