// The access a chat the command line starts gets (electron/cli/capStart.cjs, electron/app/chromePanelCap.cjs): its own, written to the
// chat's saved settings before its first message, never Full access and never above the ceiling, whatever the user's default says; the
// user's defaults are never touched, and a start that can't be capped is refused and leaves no chat behind.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { cappedStart, accessRow, highest } = require('../electron/cli/capStart.cjs');
const { giveOwnAccess } = require('../electron/app/chromePanelCap.cjs');
const { ChatsStore } = require('../electron/platform/chats.cjs');

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-cap-'));
  roots.push(r);
  return r;
};

test('the row is the user’s own default when allowed, else the highest allowed; never Full access, never above the ceiling', () => {
  const row = (permission: unknown, ceiling = 'auto-review', harness = 'codex') => accessRow({ harness, prefs: { permission }, ceiling });
  assert.equal(row('full-access'), 'auto-review');
  assert.equal(row('auto-review'), 'auto-review');
  assert.equal(row('default'), 'default', 'a lower default is the chat’s own access too');
  assert.equal(row('read-only'), 'read-only');
  assert.equal(row('plan'), 'plan');
  assert.equal(row(undefined), 'default');
  assert.equal(row('full-access', 'default'), 'default', 'the ceiling is lower than the top');
  assert.equal(row('auto-review', 'read-only'), 'read-only');
  assert.equal(row('full-access', 'full-access'), 'auto-review', 'a ceiling of Full access still never gives it');
  assert.equal(row('full-access', 'garbage'), 'read-only', 'an unknown ceiling allows the lowest');
  assert.equal(row('full-access', 'auto-review', 'claude'), 'auto-review');
  assert.equal(row('read-only', 'auto-review', 'acp:kimi'), 'auto-review', 'an ACP agent keeps a lower mode of its own on its session');
  assert.equal(highest('default'), 'default');
  assert.throws(
    () => row('x', 'auto-review', 'terminal'),
    (e: any) => e.code === 'bad_args',
  );
  assert.throws(
    () => row('x', 'auto-review', 'nonsense'),
    (e: any) => e.code === 'bad_args',
  );
});

function startFixture(o: any = {}) {
  const prefs = Object.freeze({ permission: 'full-access', basicDefaults: { kimi: { mode: 'yolo' } } });
  const removed: string[] = [];
  const started: any[] = [];
  let n = 0;
  const ops = {
    usable: async () => o.usable ?? true,
    start: async (p: any) => {
      started.push(p);
      const id = `c${++n}`;
      p.cap.created(id);
      if (o.fail) throw o.fail;
      p.cap.got?.(o.got ?? p.cap.permission);
      return o.bare ? id : { chatId: id, warning: null };
    },
  };
  const start = cappedStart({
    ops: () => (o.noOps ? null : ops),
    prefs: () => prefs,
    ceiling: () => 'auto-review',
    remove: async (id: string) => {
      removed.push(id);
      if (o.removeFails) throw new Error('busy');
    },
  });
  return { start, started, removed, prefs };
}

test('a start passes its own access in `cap`, never a permission argument or the user’s default, and prints the access', async () => {
  const f = startFixture();
  const r = await f.start({ harness: 'codex', text: 'x', worktree: true, permission: 'full-access' });
  assert.equal(r.access, 'Approve for me');
  assert.equal(r.chatId, 'c1');
  assert.equal(f.started[0].cap.permission, 'auto-review');
  assert.equal(f.started[0].worktree, true);
  // the user's default is the same before and after (it is frozen: a write would throw)
  assert.equal(f.prefs.permission, 'full-access');
  const bare = startFixture({ bare: true, got: 'read-only' });
  assert.deepEqual(await bare.start({ harness: 'acp:kimi', text: 'x' }), { chatId: 'c1', access: 'Read-only' });
});

test('a start is read as the remote API reads it: no attachments or skills named means none, and what it refuses is refused in its words', async () => {
  const f = startFixture();
  await f.start({ harness: 'codex', text: ' hi ', permission: 'full-access' });
  // the real start reads both lists (`.map`): a script names neither, so they are empty, not missing
  assert.deepEqual(f.started[0].attachments, []);
  assert.deepEqual(f.started[0].skills, []);
  assert.equal(f.started[0].text, 'hi');
  assert.equal('permission' in f.started[0], false, 'the permission a script names is not the chat’s access');
  await assert.rejects(
    () => f.start({ harness: 'codex', text: '   ' }),
    (e: any) => e.code === 'bad_args' && /Type a message first/.test(e.message),
  );
  assert.equal(f.started.length, 1);
});

test('ten starts at once with the default on Full access give ten capped chats', async () => {
  const f = startFixture();
  const all = await Promise.all(Array.from({ length: 10 }, (_, i) => f.start({ harness: 'claude', text: `m${i}` })));
  assert.equal(all.length, 10);
  assert.equal(new Set(all.map((r: any) => r.chatId)).size, 10);
  assert.ok(f.started.every((p: any) => p.cap.permission === 'auto-review'));
  assert.equal(f.prefs.permission, 'full-access');
});

test('a start that fails removes the chat made for it and says why; the user’s defaults stay', async () => {
  const refused = startFixture({ fail: Object.assign(new Error('x'), { code: 'permission_unknown' }) });
  await assert.rejects(
    () => refused.start({ harness: 'acp:kimi', text: 'x' }),
    (e: any) => e.code === 'permission_unknown' && /no mode MoPilot can limit/.test(e.message),
  );
  assert.deepEqual(refused.removed, ['c1']);
  const other = startFixture({ fail: new Error('agent not signed in'), removeFails: true });
  await assert.rejects(
    () => other.start({ harness: 'codex', text: 'x' }),
    (e: any) => e.code === 'failed' && /not signed in/.test(e.message),
  );
  assert.deepEqual(other.removed, ['c1'], 'a chat that cannot be removed does not hide the first error');
  assert.equal(other.prefs.permission, 'full-access');
  await assert.rejects(() => startFixture({ noOps: true }).start({ harness: 'codex', text: 'x' }), /still starting/);
  await assert.rejects(() => startFixture({ usable: false }).start({ harness: 'codex', text: 'x' }), /can't start a chat now/);
});

function liveFor(o: { modes?: any; anchors?: any; ready?: boolean } = {}) {
  const dir = tmp();
  const chats = new ChatsStore(path.join(dir, 'threads'), { legacyMirror: false });
  chats.patchMeta('c1', { config: { effort: 'high' } });
  const set: any[] = [];
  const prefsPatched: any[] = [];
  const chat: any = { key: 'acp:kimi:s', harness: 'kimi', state: o.modes ? { modes: o.modes } : {} };
  const live: any = {
    chats,
    patchPrefs: (p: any) => prefsPatched.push(p),
    controller: { ref: () => ({ key: chat.key }) },
    acpHost: {
      ensure: async () => chat,
      items: { readAsync: async () => [] },
      assertChatCurrent: () => {},
      quirksOf: () => ({ anchors: o.anchors ?? {} }),
      setMode: async (...a: any[]) => set.push(a),
      setConfigOption: async (...a: any[]) => set.push(a),
    },
  };
  return { live, chats, dir, set, prefsPatched };
}
const cap = (permission = 'auto-review') => {
  const seen: any = { created: null, got: null };
  return { seen, cap: { permission, created: (id: string) => (seen.created = id), got: (r: string) => (seen.got = r) } };
};

test('Codex and Claude Code: the access is written to the chat’s own settings, no default moves, and it survives a restart', async () => {
  for (const family of ['codex', 'claude']) {
    const f = liveFor();
    const c = cap();
    await giveOwnAccess({ live: f.live, chatId: 'c1', kind: { family }, cwd: '/p', cap: c.cap });
    assert.equal(c.seen.created, 'c1');
    assert.equal(c.seen.got, 'auto-review');
    assert.deepEqual(f.prefsPatched, []);
    assert.equal(f.chats.records.get('c1').meta.config.permission, 'auto-review');
    assert.equal(f.chats.records.get('c1').meta.config.effort, 'high', 'the chat’s other settings stay');
    f.chats.flush();
    const again = new ChatsStore(path.join(f.dir, 'threads'), { legacyMirror: false });
    assert.equal(again.records.get('c1')?.meta.config.permission, 'auto-review', 'kept after a restart');
  }
  const f = liveFor();
  f.chats.patchMeta = () => false;
  f.chats.records.get('c1').meta.config = null;
  await assert.rejects(
    () => giveOwnAccess({ live: f.live, chatId: 'c1', kind: { family: 'codex' }, cwd: '/p', cap: cap().cap }),
    /could not be saved/,
  );
});

const MODES = { currentModeId: 'yolo', availableModes: [{ id: 'yolo' }, { id: 'ask' }, { id: 'plan' }, { id: 'weird' }] };

test('an agent over ACP: its live session is set to the highest known mode under the cap, before the first prompt', async () => {
  const anchored = liveFor({ modes: MODES, anchors: { yolo: 'full', ask: 'ask', plan: 'readOnly' } });
  const c = cap();
  await giveOwnAccess({ live: anchored.live, chatId: 'c1', kind: { family: 'acp', basic: 'fake' }, cwd: '/p', cap: c.cap });
  assert.deepEqual(anchored.set, [['acp:kimi:s', 'ask']]);
  assert.equal(c.seen.got, 'default');
  assert.deepEqual(anchored.prefsPatched, []);
  // a mode of its own that is already low enough stays; an unlisted current mode is not trusted
  const low = liveFor({ modes: { ...MODES, currentModeId: 'plan' }, anchors: { yolo: 'full', ask: 'ask', plan: 'readOnly' } });
  const c2 = cap();
  await giveOwnAccess({ live: low.live, chatId: 'c1', kind: { family: 'acp', basic: 'fake' }, cwd: '/p', cap: c2.cap });
  assert.deepEqual(low.set, []);
  assert.equal(c2.seen.got, 'read-only');
  // a mode with no anchor row falls back to the cap's row
  const odd = liveFor({ modes: { currentModeId: 'x', availableModes: [{ id: 'x' }] }, anchors: { x: 'auto' } });
  const c3 = cap('default');
  await assert.rejects(
    () => giveOwnAccess({ live: odd.live, chatId: 'c1', kind: { family: 'acp', basic: 'fake' }, cwd: '/p', cap: c3.cap }),
    (e: any) => e.code === 'permission_unknown',
  );
});

test('an agent over ACP whose modes are not anchored, that has none, or whose saved catalog is empty is refused', async () => {
  for (const o of [
    { modes: MODES, anchors: {} },
    { modes: MODES, anchors: { yolo: 'full' } },
    { modes: undefined, anchors: { yolo: 'full' } },
    { modes: { currentModeId: null, availableModes: [] }, anchors: {} },
  ]) {
    const f = liveFor(o);
    await assert.rejects(
      () => giveOwnAccess({ live: f.live, chatId: 'c1', kind: { family: 'acp', basic: 'fake' }, cwd: '/p', cap: cap().cap }),
      (e: any) => e.code === 'permission_unknown',
    );
    assert.deepEqual(f.set, []);
    assert.deepEqual(f.prefsPatched, []);
  }
});

test('a mode set through the agent’s config options also lands before the first prompt', async () => {
  const f = liveFor({ anchors: { yolo: 'full', ask: 'ask' } });
  const chat = await f.live.acpHost.ensure();
  chat.state = {
    configOptions: [{ id: 'mode', category: 'mode', type: 'select', currentValue: 'yolo', options: [{ value: 'yolo' }, { value: 'ask' }] }],
  };
  await giveOwnAccess({ live: f.live, chatId: 'c1', kind: { family: 'acp', basic: 'fake' }, cwd: '/p', cap: cap().cap });
  assert.deepEqual(f.set, [['acp:kimi:s', 'mode', 'ask']]);
});

test('a session that already has its prompt is left as it is, and a host with no quirks reports the cap’s own row', async () => {
  const done = liveFor({ modes: MODES, anchors: {} });
  done.live.acpHost.items.readAsync = async () => [{ t: 'user' }];
  const c = cap();
  await giveOwnAccess({ live: done.live, chatId: 'c1', kind: { family: 'acp', basic: 'fake' }, cwd: '/p', cap: c.cap });
  assert.deepEqual(done.set, []);
  assert.equal(c.seen.got, 'auto-review');
  // quirks with no anchors, and none at all, once the prompt is in
  for (const quirks of [{}, undefined]) {
    const g = liveFor({ modes: MODES });
    g.live.acpHost.items.readAsync = async () => [{ t: 'user' }];
    g.live.acpHost.quirksOf = () => quirks;
    const k = cap();
    await giveOwnAccess({ live: g.live, chatId: 'c1', kind: { family: 'acp', basic: 'fake' }, cwd: '/p', cap: k.cap });
    assert.equal(k.seen.got, 'auto-review');
  }
  // a chat with no settings yet, and a cap nobody listens to
  const fresh = liveFor();
  fresh.chats.records.get('c1').meta.config = null;
  await giveOwnAccess({ live: fresh.live, chatId: 'c1', kind: { family: 'codex' }, cwd: '/p', cap: { permission: 'default' } });
  assert.equal(fresh.chats.records.get('c1').meta.config.permission, 'default');
});
