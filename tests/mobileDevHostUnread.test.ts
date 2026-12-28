// The dev host's unread-chat scenario: a chat whose reads never answer, fail with the Mac's words or are answered late, until it can be read; other chats are read as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeApp } from '../scripts/mobile-dev-host/fakeApp.mjs';
import { createScenarios } from '../scripts/mobile-dev-host/scenarios.mjs';

test('unread-chat holds or fails the reads of its chat, answers those that wait once it can be read, and counts them', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app: any = createFakeApp({ repo: '/repo', now: () => 9_000_000, sleep: async () => undefined, status: async () => '' });
  app.bind({ attached: true, onFeedEvent: () => undefined, onSessionPatch: () => undefined });
  // the host hands the service a copy of the app's calls before there are scenarios (host.mjs)
  const ops = { ...app.ops };
  const scenarios = createScenarios({ app, now: () => 9_000_000, after: () => undefined });
  const run = (...args: string[]) => scenarios.run('unread-chat', args) as string;
  const other = [...app.chats.keys()][0] as string;

  const id = /^chat (\S+): its reads never answer$/.exec(run())![1]!;
  let answered = false;
  const waits = ops.items(id, 30).then((value: any) => ((answered = true), value));
  assert.ok((await ops.items(other, 30)).items.length, 'another chat is read as before');
  t.mock.timers.tick(600_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, false);

  const second = /^chat (\S+): its reads fail after 30 s$/.exec(run('30'))![1]!;
  assert.notEqual(second, id, 'a phone keeps the rows of a chat it has read, so each run has its own');
  assert.match(JSON.stringify(await waits), /The log is empty\./, 'the one before is let go');
  const fails = assert.rejects(ops.items(second, 30), /^Error: Reading this chat took too long\. Try again\.$/);
  t.mock.timers.tick(30_000);
  await fails;

  const third = /^chat (\S+): its reads never answer$/.exec(run('never'))![1]!;
  const last = ops.items(third, 30);
  assert.equal(run('count'), `chat ${third}: read 1 times`);
  assert.equal(run('ok'), `chat ${third}: can be read`);
  assert.match(JSON.stringify(await last), /The log is empty\./, 'the one that waited is answered');
  assert.match(JSON.stringify(await ops.items(third, 30)), /The log is empty\./);
  assert.equal(run('count'), `chat ${third}: read 2 times`);

  // the same chat, which a phone has on its screen by now, is slow to read, then too much for the Mac's memory
  assert.equal(run('late', '5'), `chat ${third}: its reads are answered after 5 s`);
  let late = false;
  const slow = ops.items(third, 30).then(() => (late = true));
  t.mock.timers.tick(4999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(late, false);
  t.mock.timers.tick(1);
  await slow;
  assert.equal(run('large'), `chat ${third}: it is too large to read`);
  await assert.rejects(ops.items(third, 30), /^Error: This chat is too large to read$/);
  assert.equal(run('ok'), `chat ${third}: can be read`);
  assert.match(JSON.stringify(await ops.items(third, 30)), /The log is empty\./);
});
