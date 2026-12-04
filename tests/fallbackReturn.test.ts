// Going back to the first choice and moving ahead of a limit (session/fallbackMoves.cjs), on the real controller and a fake clock: returns and returns that fail, a move ahead the user can cancel, switches of their own, and Switch back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chain, step, CHAT } from './support/fallback-chain-harness.ts';
import { clock } from './support/limit-continuation-harness.ts';

const MINUTE = 60_000;
const OVERLOAD = { signal: 'serverOverloaded', message: 'busy' };

test('the next message goes back to the first choice once its rest is over', async () => {
  const t = await chain();
  await t.send();
  await t.end(OVERLOAD);
  await t.end();
  assert.deepEqual(t.record().tried, []);
  await t.send('still resting');
  assert.equal(t.started.at(-1)?.harness, 'claude');
  await t.end();
  clock.advance(MINUTE);
  await t.send('back');
  assert.equal(t.started.at(-1)?.harness, 'codex');
  assert.equal(t.switches.at(-1).fallback, 'return');
  assert.equal(t.record().returning, true);
  await t.end();
  assert.equal(t.record(), null);
});

test('a return that does not start sends the message where the chat is, and rests the first choice longer', async () => {
  for (const how of ['noSwitch', 'broken'] as const) {
    const t = await chain();
    await t.send();
    await t.end(OVERLOAD);
    await t.end();
    clock.advance(MINUTE);
    t.world[how].codex = '503 Service Unavailable';
    await t.send('back');
    assert.equal(t.resting(step('codex')), 'overload', how);
    assert.equal(t.state().pendingSwitch, null);
    if (how === 'noSwitch') {
      assert.deepEqual(t.started.at(-1), { harness: 'claude', account: null, text: 'back' });
      assert.equal(t.state().queue.length, 0);
      assert.equal(t.record().on.harness, 'claude');
    }
    t.abort.abort();
  }
});

test('a model the first choice lost keeps the chat on the fallback', async () => {
  const t = await chain();
  await t.send();
  await t.end({ signal: 'other', message: 'model x not found' });
  await t.end();
  clock.advance(24 * 60 * MINUTE);
  await t.send();
  assert.equal(t.started.at(-1)?.harness, 'claude');
});

test('going back to another login of the same harness pins it', async () => {
  const t = await chain({ accounts: { codex: ['main', 'work'] }, steps: [step('codex', 'work')] });
  await t.send();
  await t.end(OVERLOAD);
  await t.end();
  clock.advance(MINUTE);
  await t.send('back');
  assert.deepEqual(t.started.at(-1), { harness: 'codex', account: 'main', text: 'back' });
  assert.equal(t.record(), null);
});

test('a quota nearly used moves the next message ahead, visibly, and goes back when it recovers', async () => {
  const t = await chain();
  t.world.left = { codex: 0.01, claude: 0.5 };
  await t.send();
  await t.end();
  assert.equal(t.state().pendingSwitch.harness, 'claude');
  assert.equal(t.state().pendingSwitch.fallback, 'ahead');
  assert.equal(t.record().pending, true);
  assert.equal(t.record().reason, 'near-limit');
  await t.send('next');
  assert.equal(t.started.at(-1)?.harness, 'claude');
  await t.end();
  assert.equal(t.record().pending, false);
  await t.send('still low');
  assert.equal(t.started.at(-1)?.harness, 'claude');
  await t.end();
  t.world.left.codex = 0.8;
  await t.send('recovered');
  assert.equal(t.started.at(-1)?.harness, 'codex');
});

test('moving ahead needs a known reading, an idle chat and a step with more left', async () => {
  const cases: [string, (t: Awaited<ReturnType<typeof chain>>) => void][] = [
    ['unknown usage', (t) => (t.world.left = {})],
    ['plenty left', (t) => (t.world.left = { codex: 0.5 })],
    ['the step is as low', (t) => (t.world.left = { codex: 0.01, claude: 0.02, 'acp:kimi': 0.02 })],
    ['nothing fits', (t) => ((t.world.left = { codex: 0.01 }), t.world.unfit.add('claude').add('acp:kimi'))],
    [
      'the user chose meanwhile',
      (t) => ((t.world.left = { codex: 0.01 }), (t.world.fitting = async () => t.patch({ pendingSwitch: { harness: 'acp:goose' } }))),
    ],
  ];
  for (const [name, arrange] of cases) {
    const t = await chain();
    arrange(t);
    await t.send();
    await t.end();
    assert.equal(t.record(), null, name);
    t.abort.abort();
  }
});

test('a cancelled move ahead is not offered again until the quota recovers', async () => {
  const t = await chain();
  t.world.left = { codex: 0.01 };
  await t.send();
  await t.end();
  t.patch({ pendingSwitch: null });
  await t.send('here');
  assert.equal(t.started.at(-1)?.harness, 'codex');
  assert.equal(t.record().declined, true);
  await t.end();
  assert.equal(t.state().pendingSwitch, null);
  assert.equal(t.record().declined, true);
  t.world.left.codex = 0.9;
  await t.send();
  await t.end();
  assert.equal(t.record(), null);
});

test('a move ahead that cannot start is dropped and the message sent where the chat is', async () => {
  const t = await chain({ steps: [step('claude')] });
  t.world.left = { codex: 0.01 };
  await t.send();
  await t.end();
  t.world.noSwitch.claude = "Couldn't start Claude Code";
  await t.send('next');
  assert.deepEqual(t.started.at(-1), { harness: 'codex', account: null, text: 'next' });
  assert.equal(t.record(), null);
});

test('the user’s own switch ends the record', async () => {
  const t = await chain();
  await t.send();
  await t.end(OVERLOAD);
  await t.end();
  t.patch({ pendingSwitch: { harness: 'acp:goose', mode: 'auto' } });
  await t.send();
  assert.equal(t.record(), null);

  const moved = await chain();
  await moved.send();
  await moved.end(OVERLOAD);
  await moved.end();
  moved.chats.setSegments(CHAT, [{ harness: 'acp:goose', nativeId: 'g', start: 0, count: null }]);
  moved.c.invalidate();
  moved.moves.beforeStart({ chatId: CHAT });
  assert.equal(moved.record(), null);
  moved.chats.patchMeta(CHAT, {
    fallback: {
      home: { harness: 'codex', account: null, label: 'x' },
      on: { harness: 'claude', account: null, label: 'y' },
      reason: 'overload',
      tried: [],
      at: 1,
    },
  });
  await moved.moves.succeeded(CHAT);
  assert.equal(moved.record(), null);
});

test('home again by any road ends the record', async () => {
  const t = await chain();
  await t.send();
  await t.end(OVERLOAD);
  await t.end();
  t.chats.setSegments(CHAT, [{ harness: 'codex', nativeId: 'native-thread', start: 0, count: null }]);
  t.c.invalidate();
  const kept = t.record();
  t.moves.beforeStart({ chatId: CHAT });
  assert.equal(t.record(), null);
  t.chats.patchMeta(CHAT, { fallback: kept });
  await t.moves.succeeded(CHAT);
  assert.equal(t.record(), null);
});

test('Switch back is the user’s own: it ends the rest and chooses the first choice', async () => {
  const t = await chain();
  assert.equal(t.moves.switchBack(CHAT), false);
  await t.send();
  await t.end(OVERLOAD);
  await t.end();
  assert.equal(t.moves.switchBack(CHAT), true);
  assert.equal(t.resting(step('codex')), null);
  assert.equal(t.state().pendingSwitch.harness, 'codex');
  assert.equal(t.state().pendingSwitch.fallback, undefined);
  assert.equal(t.record(), null);

  const ahead = await chain();
  ahead.world.left = { codex: 0.01 };
  await ahead.send();
  await ahead.end();
  assert.equal(ahead.moves.switchBack(CHAT), true);
  assert.equal(ahead.state().pendingSwitch, null);
  assert.equal(ahead.record().declined, true);

  const login = await chain({ accounts: { codex: ['main', 'work'] }, steps: [step('codex', 'work')] });
  await login.send();
  await login.end(OVERLOAD);
  assert.equal(login.moves.switchBack(CHAT), true);
  assert.equal(login.world.pinned.codex, undefined, 'back to the harness’s own choice of login');
  assert.equal(login.record(), null);

  const home = await chain();
  home.chats.patchMeta(CHAT, {
    fallback: {
      home: { harness: 'codex', account: null, label: 'c' },
      on: { harness: 'claude', account: null, label: 'y' },
      reason: 'overload',
      tried: [],
      at: 1,
    },
  });
  assert.equal(home.moves.switchBack(CHAT), true);
  assert.equal(home.record(), null);
});
