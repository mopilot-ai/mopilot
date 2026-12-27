// The Codex account a person put a chat on goes along with a move: to the copy, to a new session, and to the thread a later switch back to Codex starts.
import { setup as pool, sub } from './support/electron-accounts.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup } from './support/acp-switch-world.ts';
import { TO, world } from './support/chat-move-world.ts';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { switchAccount } = require('../electron/session/switchAccount.cjs');

const homes = { b: 'b@example.com', c: 'c@example.com' };
const accounts = (t: any, chatPins: Record<string, string>) => pool(t, { state: { accounts: [sub('b'), sub('c')], chatPins }, homes }).a;

async function move(w: any) {
  const handlers: Record<string, any> = {};
  register(
    { handle: (name: string, fn: any) => (handlers[name] = fn), on() {} } as any,
    {
      live: {
        controller: { remote: {}, state: { get: () => w.session }, drain() {} },
        switchRunner: w.runner,
        chats: w.chats,
        codex: { fork: async () => ({ thread: { id: 'x2' } }), request: async () => ({ goal: null }) },
      },
      claude: { scheduled: () => false, chatMoved() {} },
    } as any,
  );
  return handlers['chats:move']({}, 'chat', TO);
}

test("a moved Codex chat's next message goes out on the account the person put it on", async (t) => {
  for (const turns of [2, 0]) {
    const a = accounts(t, { old: 'c' });
    const w = world(t, 'codex', { turns });
    w.runner.putAccount = switchAccount({ chats: w.chats, codex: () => a, claude: {} });
    assert.equal(a.pickFor('old', new Set()).id, 'c');
    assert.deepEqual(await move(w), { ok: true });
    // a copy of the turns, or a new session where there are none yet
    const made = w.record().segments.at(-1).nativeId;
    assert.equal(made, turns ? 'x2' : 'new');
    assert.equal(a.pickFor(made, new Set()).id, 'c');
    assert.equal(a.state.chatPins[made], 'c');
  }
});

test('a chat on the pool stays on it, another agent keeps its own account, and a pin that cannot be kept is said', async (t) => {
  const a = accounts(t, {});
  const w = world(t);
  w.runner.putAccount = switchAccount({ chats: w.chats, codex: () => a, claude: {} });
  assert.deepEqual(await move(w), { ok: true });
  assert.deepEqual(a.state.chatPins, {});

  const acp = world(t, 'acp:kimi');
  const put: unknown[] = [];
  acp.runner.putAccount = (o: unknown) => put.push(o);
  assert.deepEqual(await move(acp), { ok: true });
  assert.deepEqual(put, []);

  const full = world(t);
  full.runner.putAccount = () => {
    throw new Error('disk full');
  };
  assert.deepEqual(await move(full), { ok: true });
  assert.deepEqual(
    full.log.filter(([name]) => name === 'toast'),
    [['toast', "Couldn't keep this chat's account (disk full); it uses the one in use"]],
  );
});

test('a switch back to Codex after a move starts its thread on the account the left one had', async (t) => {
  const s = setup(t);
  const seg = (kind: string, nativeId: string, start: number, count: number | null) => ({
    kind,
    nativeId,
    instance: null,
    provider: null,
    model: '',
    start,
    count,
  });
  s.chats.commit(s.chats.record('chat'));
  s.chats.commit({
    ...s.chats.record('chat'),
    segments: [seg('codex', 'x1', 0, 1), seg('claude', 'c1', 1, null)],
    meta: { ...s.chats.record('chat').meta, movedTo: { cwd: '/repo', left: ['x1'], context: null } },
  });
  s.runner.chatTurns = async () => ({
    segs: s.chats.record('chat').segments.map((x: any) => ({ ...x })),
    cwd: '/repo',
    failed: [],
    turns: [{ id: 't1', status: 'completed', items: [] }],
  });
  const a = accounts(t, { x1: 'c' });
  s.runner.putAccount = switchAccount({ chats: s.chats, codex: () => a, claude: {} });
  const out = await s.runner.perform('chat', { harness: 'codex', model: '', modelLabel: '', mode: 'auto' }, null);
  assert.equal(out.ready, true);
  assert.equal(s.chats.record('chat').segments.at(-1).nativeId, 'cx');
  assert.equal(a.pickFor('cx', new Set()).id, 'c');
});
