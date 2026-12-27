// What waits for a machine the phone reaches itself outlives the app: it is back in its order after iOS ended it, goes once under its own id, and leaves the phone with the machine or the account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreItems } from '../mobile/src/outbox.ts';
import { createDirectHosts } from '../mobile/src/remote/directHosts.ts';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { stored } from './support/phone/vaultRow.ts';
import { waitFor } from './support/waitFor.ts';

/** One run of the app over a vault: the machines it is enrolled with, whether they answer, and what they were sent. */
function run(vault: any, machines: string[], link: 'up' | 'down', answer: () => Promise<unknown> = async () => ({})) {
  const direct = createDirectHosts({
    prim: createNodePrimitives(),
    vault,
    relayUrl: 'wss://r/v1/ws',
    auth: { relayToken: async () => 'tok', relayExpiresAt: () => 0 },
    open: () => ({}),
    request: async () => ({}),
    deviceName: () => 'Phone',
  });
  const sent: any[] = [];
  const at = { link };
  direct.phones.records = () => machines.map((machineId) => ({ machineId })) as any;
  direct.phones.refresh = async () => false;
  direct.phones.enrolled = (id: string) => machines.includes(id);
  direct.phones.link = () => at.link;
  direct.phones.session = (async () => ({})) as any;
  direct.phones.watch = () => () => undefined;
  const take = (method: string) => async (machineId: string, m: any) => {
    sent.push({ method, machineId, ...m });
    return answer();
  };
  direct.chat.chats.send = take('send') as any;
  direct.chat.chats.start = take('start') as any;
  return { direct, chat: direct.chat, sent, at };
}
const say = (r: ReturnType<typeof run>, text: string, pairId = 'm1') =>
  r.chat.outbox.add({ pairId, chatId: `chat-of-${pairId}`, text, attachments: [] });
const texts = (r: ReturnType<typeof run>) => r.chat.items().map((i) => i.text);
const saved = async (open: ReturnType<typeof stored>) => ((await open().getHostOutbox())?.items ?? []) as any[];

test('what waits for a machine is there after iOS ended the app, in its order, and goes once under its own id when the machine is back', async () => {
  const open = stored();
  const first = run(open(), ['m1'], 'down');
  await first.direct.probe();
  const one = say(first, 'one');
  const two = say(first, 'two');
  const begun = first.chat.begin('claude');
  first.chat.launch('m1', begun, { text: 'look at the build\nplease', cwd: '/work' });
  await waitFor(async () => (await saved(open)).length === 3);
  assert.equal(first.sent.length, 0);

  const next = run(open(), ['m1'], 'down');
  assert.deepEqual(texts(next), []);
  await next.direct.probe();
  assert.deepEqual(texts(next), ['one', 'two', 'look at the build\nplease']);
  assert.deepEqual([...new Set(next.chat.items().map((i) => i.status))], ['queued']);
  assert.equal(next.chat.titleOf(begun.chatId), 'look at the build', 'the chat it starts is on the home again');
  assert.equal(next.chat.hostOf(begun.chatId), 'm1');

  next.at.link = 'up';
  next.chat.flush('m1');
  await waitFor(() => !next.chat.items().length);
  const start = next.sent.find((m) => m.method === 'start');
  assert.deepEqual(
    next.sent.filter((m) => m.method === 'send').map((m) => [m.text, m.sendId]),
    [
      ['one', one],
      ['two', two],
    ],
  );
  assert.deepEqual([start.chatId, start.startId, start.harness, start.cwd], [begun.chatId, begun.startId, 'claude', '/work']);
  await waitFor(async () => (await open().getHostOutbox()) === null);
});

test('one that was on its way when the app closed goes again by itself: the machine answers a repeated id once', async () => {
  const open = stored();
  const first = run(open(), ['m1'], 'up', () => new Promise(() => undefined));
  await first.direct.probe();
  const id = say(first, 'on its way');
  await waitFor(async () => (await saved(open))[0]?.status === 'sending');

  const next = run(open(), ['m1'], 'up');
  await next.direct.probe();
  await waitFor(() => next.sent.length === 1 && !next.chat.items().length);
  assert.equal(next.sent[0].sendId, id);
});

test('nothing typed before the kept messages are back goes ahead of them, and coming back to the app reads them once', async () => {
  const open = stored();
  const first = run(open(), ['m1'], 'down');
  await first.direct.probe();
  say(first, 'kept');
  await waitFor(async () => (await saved(open)).length === 1);

  const vault = open();
  let reads = 0;
  const next = run({ ...vault, getHostOutbox: () => (reads++, vault.getHostOutbox()) }, ['m1'], 'up');
  say(next, 'typed at once');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(next.sent.length, 0);
  await next.direct.probe();
  await waitFor(() => next.sent.length === 2);
  assert.deepEqual(
    next.sent.map((m) => m.text),
    ['kept', 'typed at once'],
  );
  await next.direct.probe();
  assert.equal(reads, 1);
});

test('a vault that cannot be read when the app starts loses nothing: what waits is back once it can', async () => {
  const open = stored();
  const first = run(open(), ['m1'], 'down');
  await first.direct.probe();
  say(first, 'kept');
  await waitFor(async () => (await saved(open)).length === 1);

  const vault = open();
  let locked = true;
  const getHosts = async () => {
    if (locked) throw new Error('phone vault key unavailable');
    return vault.getHosts();
  };
  const next = run({ ...vault, getHosts }, ['m1'], 'down');
  await next.direct.restore();
  await next.direct.probe();
  say(next, 'typed at once');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(
    (await saved(open)).map((item) => item.text),
    ['kept'],
  );
  locked = false;
  await next.direct.probe();
  assert.deepEqual(texts(next), ['kept', 'typed at once']);
  await waitFor(async () => (await saved(open)).length === 2);
});

test('what waits for a machine goes with it: given up, not enrolled any more, or signed out', async () => {
  const open = stored();
  const first = run(open(), ['m1', 'm2'], 'down');
  await first.direct.probe();
  say(first, 'for one');
  say(first, 'for two', 'm2');
  await waitFor(async () => (await saved(open)).length === 2);

  // a run that knows no machine reads nothing and takes nothing away
  await run(open(), [], 'down').direct.probe();
  assert.equal((await saved(open)).length, 2);

  const next = run(open(), ['m2'], 'down');
  await next.direct.probe();
  assert.deepEqual(texts(next), ['for two']);
  await waitFor(async () => (await saved(open)).length === 1);

  await next.direct.afterSignOut();
  assert.deepEqual(texts(next), []);
  await waitFor(async () => (await open().getHostOutbox()) === null);
});

test('the vault forgets them with the machine they wait for', async () => {
  const vault = stored()();
  await vault.putHost('m1', { hostId: 'h1' } as any);
  await vault.setHostOutbox({ user: 'machines', items: [{ pairId: 'm1' }, { pairId: 'm2' }] });
  await vault.removeHost('m1');
  assert.deepEqual((await vault.getHostOutbox())?.items, [{ pairId: 'm2' }]);
});

test('the start of a chat is read back only when it names its agent', () => {
  const item = { id: 'abcdefgh1', pairId: 'm1', chatId: 'c', text: 't', at: 5, status: 'queued' };
  const back = (start: unknown) => restoreItems([{ ...item, start }], { now: 5, pairs: new Set(['m1']) })[0].start;
  assert.deepEqual(back({ harness: 'codex' }), { harness: 'codex' });
  assert.deepEqual(back({ harness: 'codex', cwd: '/w' }), { harness: 'codex', cwd: '/w' });
  for (const bad of [undefined, null, {}, { harness: '' }, { harness: 3, cwd: '/w' }]) assert.equal(back(bad), undefined);
});
