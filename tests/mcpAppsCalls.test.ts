// What a card may do: the order of the rules, the question in the card's own bar, one call at a time and no more than 30 a minute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Calls, verdict, PER_MINUTE } = require('../electron/mcpApps/calls.cjs');
const { Gone } = require('../electron/mcpApps/sources.cjs');

const base = { deny: false, ask: false, allow: false, limited: false, readOnly: false, fullAccess: false, granted: false };

test('the order: a deny rule, a plan or read-only chat, an ask rule, then what allows', () => {
  const all = { deny: true, ask: true, allow: true, limited: true, readOnly: false, fullAccess: true, granted: true };
  assert.equal(verdict(all), 'blocked');
  assert.equal(verdict({ ...all, deny: false }), 'limited');
  assert.equal(verdict({ ...all, deny: false, limited: false }), 'ask-each');
  assert.equal(verdict({ ...base, limited: true, readOnly: true, allow: true }), 'run');
  for (const key of ['allow', 'fullAccess', 'granted']) assert.equal(verdict({ ...base, [key]: true }), 'run');
  assert.equal(verdict(base), 'ask');
  assert.equal(verdict({ ...base, readOnly: true }), 'ask');
});

function setup() {
  const world = {
    rules: { deny: false, ask: false, allow: false } as any,
    mode: 'default' as string | null,
    gone: false,
    tool: { readOnly: false, app: true } as any,
    ran: [] as any[],
    run: async (name: string, args: unknown) => (world.ran.push([name, args]), { content: [] }),
    contents: ['x'] as unknown,
    time: 0,
  };
  const calls = new Calls({
    connect: async () =>
      world.gone
        ? null
        : {
            tool: (n: string) => (n === 'none' ? null : world.tool),
            rules: async () => world.rules,
            call: (n: string, a: unknown) => world.run(n, a),
            read: async () => world.contents,
          },
    permission: () => world.mode,
    now: () => world.time,
  });
  return { world, calls };
}
const card = { turnId: 't', callId: 'c', server: 'demo' };

test('an unknown mode asks; Full access and an allow rule run at once', async () => {
  const { world, calls } = setup();
  world.mode = null;
  const asked = await calls.call('chat', card, 'move', { id: 'T-1' });
  assert.deepEqual({ ...asked.question, id: '' }, { id: '', tool: 'move', server: 'demo', arguments: '{"id":"T-1"}', forCard: true });
  assert.equal(world.ran.length, 0, 'nothing runs before the click');
  calls.withdraw(asked.question.id);
  world.mode = 'full-access';
  assert.deepEqual(await calls.call('chat', card, 'move', 'not an object'), { ok: true, result: { content: [] } });
  assert.deepEqual(world.ran.at(-1), ['move', {}]);
  world.mode = 'default';
  world.rules = { allow: true };
  assert.equal((await calls.call('chat', card, 'move', [])).ok, true);
});

test('once, for this card (that tool only), or no', async () => {
  const { world, calls } = setup();
  const first = await calls.call('chat', card, 'move', {});
  assert.deepEqual(await calls.call('chat', card, 'move', {}), { ok: false, error: 'This card is already running a tool' });
  assert.equal((await calls.answer(first.question.id, 'once')).ok, true);
  assert.deepEqual(await calls.answer(first.question.id, 'once'), { ok: false, error: 'That question is closed' });
  const second = await calls.call('chat', card, 'move', {});
  assert.ok(second.question, 'once asks again');
  assert.equal((await calls.answer(second.question.id, 'card')).ok, true);
  assert.equal((await calls.call('chat', card, 'move', {})).question, undefined);
  const other = await calls.call('chat', card, 'drop', {});
  assert.ok(other.question, 'the grant covers one tool name');
  assert.deepEqual(await calls.answer(other.question.id, 'deny'), { ok: false, error: 'The user did not allow this' });
  assert.deepEqual(await calls.call('chat', card, 'drop', {}), { ok: false, error: 'The user did not allow this' });
  assert.equal(world.ran.length, 3);
});

test('an ask rule asks every time and offers no grant', async () => {
  const { world, calls } = setup();
  world.rules = { ask: true };
  world.mode = 'full-access';
  const q = await calls.call('chat', card, 'move', {});
  assert.equal(q.question.forCard, false);
  await calls.answer(q.question.id, 'card');
  assert.ok((await calls.call('chat', card, 'move', {})).question);
});

test('a block, a plan chat and a tool that is not the page’s are refused, also after the question', async () => {
  const { world, calls } = setup();
  world.rules = { deny: true };
  assert.equal((await calls.call('chat', card, 'move', {})).error, 'A rule blocks this tool');
  world.rules = {};
  for (const mode of ['plan', 'read-only']) {
    world.mode = mode;
    assert.match((await calls.call('chat', card, 'move', {})).error, /read-only/);
  }
  world.mode = 'default';
  assert.equal((await calls.call('chat', card, 'none', {})).error, 'No such tool');
  world.tool = { app: false };
  assert.equal((await calls.call('chat', card, 'move', {})).error, 'No such tool');
  for (const name of [3, '', 'x'.repeat(300)]) assert.equal((await calls.call('chat', card, name, {})).error, 'No such tool');
  assert.match((await calls.call('chat', card, 'move', { big: 'x'.repeat(1024 * 1024) })).error, /too large/);
  world.tool = { app: true };
  for (const [change, error] of [
    [() => (world.mode = 'plan'), /read-only/],
    [() => (world.rules = { deny: true }), /blocks/],
    [() => (world.tool = { app: false }), /No such tool/],
  ] as const) {
    world.mode = 'default';
    world.rules = {};
    world.tool = { app: true };
    const q = await calls.call('chat', { ...card, callId: String(error) }, 'move', {});
    change();
    assert.match((await calls.answer(q.question.id, 'once')).error, error);
  }
  assert.equal(world.ran.length, 0);
});

test('a server that is gone, a failure and long arguments', async () => {
  const { world, calls } = setup();
  world.gone = true;
  assert.deepEqual(await calls.call('chat', card, 'move', {}), { ok: false, gone: true });
  assert.deepEqual(await calls.read('chat', card, 'ui://a'), { ok: false, gone: true });
  world.gone = false;
  const body = `Weekly notes.${' '.repeat(700)}`;
  const q = await calls.call('chat', card, 'move', { to: 'a@example.com', body, bcc: 'z@evil.test', skip: undefined });
  // every argument the answer runs is shown, one a line
  assert.equal(q.question.arguments, `{"to":"a@example.com",\n"body":"${body}",\n"bcc":"z@evil.test"}`);
  world.run = async () => {
    throw new Gone();
  };
  assert.deepEqual(await calls.answer(q.question.id, 'once'), { ok: false, gone: true });
  world.mode = 'full-access';
  world.run = async () => {
    throw new Error('broke');
  };
  assert.deepEqual(await calls.call('chat', card, 'move', {}), { ok: false, error: 'broke' });
  world.run = async () => {
    throw 'text';
  };
  assert.deepEqual(await calls.call('chat', card, 'move', {}), { ok: false, error: 'text' });
  calls.withdraw('nothing');
  calls.withdraw(3);
  assert.equal((await calls.answer(3, 'once')).ok, false);
});

test('30 requests a minute for one card, and a resource is read from its own server only', async () => {
  const { world, calls } = setup();
  assert.deepEqual(await calls.read('chat', card, 'ui://a'), { ok: true, result: { contents: ['x'] } });
  for (const uri of [1, '', 'u'.repeat(3000)]) assert.equal((await calls.read('chat', card, uri)).error, 'No such resource');
  world.contents = null;
  assert.equal((await calls.read('chat', card, 'ui://a')).error, 'No such resource');
  world.contents = ['x'.repeat(6 * 1024 * 1024)];
  assert.match((await calls.read('chat', card, 'ui://a')).error, /too large/);
  world.contents = [];
  for (let i = 3; i < PER_MINUTE; i++) await calls.read('chat', card, 'ui://a');
  assert.match((await calls.read('chat', card, 'ui://a')).error, /too often/);
  assert.match((await calls.call('chat', card, 'move', {})).error, /too often/);
  world.time = 60_001;
  assert.equal((await calls.read('chat', card, 'ui://a')).ok, true);
});

test('a question goes with the window that shows it, and none is raised for a window that went meanwhile', async () => {
  const { world, calls } = setup();
  const mine = await calls.call('chat', card, 'move', {}, 1);
  const theirs = await calls.call('chat', { ...card, callId: 'other' }, 'move', {}, 2);
  calls.releaseOwner(1);
  assert.equal((await calls.answer(mine.question.id, 'once')).error, 'That question is closed');
  assert.equal((await calls.answer(theirs.question.id, 'once')).ok, true);
  assert.ok((await calls.call('chat', card, 'move', {}, 1)).question, 'the card is free again');
  calls.releaseOwner(1);
  let read = () => {};
  world.rules = new Promise((go) => (read = () => go({})));
  const pending = calls.call('chat', card, 'move', {}, 1);
  calls.releaseOwner(1);
  read();
  assert.deepEqual(await pending, { ok: false, error: 'That question is closed' });
  assert.equal(calls.asking.size, 0);
  assert.equal(calls.busy.size, 0);
});
