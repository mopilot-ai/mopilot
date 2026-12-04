// Editing an earlier message and branching on opencode's own server: the session is forked before that message (files put
// back for a rewind), the chat goes on in a transcript that holds the turns before it, and a session that can't do it falls
// back to the restart or the handoff note.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { waitFor } from './support/waitFor.ts';
import { transcriptFixture } from './support/transcript-fixture.ts';
import { openedAgent } from './support/opencode-native-serve.ts';
import { setup } from './support/acp-switch-world.ts';

const require = createRequire(import.meta.url);
const { forkSession, restoreSession, userMessages, inGit } = require('../electron/harness/opencode/native/fork.cjs');
const { forkAt } = require('../electron/harness/acp/nativeFork.cjs');
const { recordSessionUpdate } = require('../electron/harness/acp/sessionUpdates.cjs');
const { branchNative, REWOUND, KEPT, DIVIDER } = require('../electron/session/switchRestart.cjs');
const { register } = require('../electron/app/ipc/sessions.cjs');
const { ItemsLog } = require('../electron/platform/chats.cjs');

const dir = mkdtempSync(path.join(tmpdir(), 'oc-rewind-'));
const fixture = transcriptFixture(dir);
after(() => {
  fixture.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

const user = (id: string) => ({ id, type: 'user' });

test('a fork before a message maps the kept messages; a rewind stages the files back, and that can be undone', async (t) => {
  const { agent, serve, session } = await openedAgent(t);
  serve.routes['session.messages'] = (c) => {
    if (c.params.sessionID === 'ses_fork') return { data: [user('n1')], cursor: {} };
    if (c.query.get('cursor')) return { data: [user('m2'), { id: 'x', type: 'synthetic' }], cursor: {} };
    return { data: [user('m1')], cursor: { next: 'p2' } };
  };
  assert.deepEqual(await userMessages(agent, session.id), ['m1', 'm2']);
  assert.deepEqual(await agent.request('mopilot/fork', { sessionId: session.id, messageId: 'm2' }), {
    sessionId: 'ses_fork',
    ids: { m1: 'n1' },
  });
  assert.deepEqual(serve.called('session.fork')[0].body, { before: 'm2' });
  assert.equal(serve.called('revert.stage').length, 0, 'forking touches no files');
  assert.deepEqual(await agent.request('mopilot/restore', { sessionId: session.id, messageId: 'm2' }), { files: 1 });
  assert.deepEqual(serve.called('revert.stage')[0].body, { messageID: 'm2', files: true });
  assert.deepEqual(await agent.request('mopilot/unrestore', { sessionId: session.id }), {});
  assert.deepEqual([serve.called('revert.clear').length, serve.called('revert.commit').length], [1, 0]);
  await forkSession(agent, session);
  assert.deepEqual(serve.called('session.fork').at(-1)!.body, {});
  serve.routes['revert.stage'] = () => ({});
  assert.deepEqual(await restoreSession(agent, session, 'm1'), { files: 0 });
  await assert.rejects(forkSession(agent, session, 'gone'), /no longer has that message/);
  session.run = {};
  await assert.rejects(forkSession(agent, session, 'm1'), /still working/);
  await assert.rejects(restoreSession(agent, session, 'm1'), /still working/);
  session.run = null;
  serve.routes['session.messages'] = () => null;
  assert.deepEqual(await userMessages(agent, session.id), []);
});

test('a session says it rewinds, with files only in a git folder, and records the message each turn started with', async (t) => {
  const repo = mkdtempSync(path.join(dir, 'repo-'));
  mkdirSync(path.join(repo, '.git'));
  mkdirSync(path.join(repo, 'sub'));
  assert.equal(inGit(path.join(repo, 'sub')), true);
  assert.equal(inGit('/'), false);
  const { agent, serve, opened, id, updates } = await openedAgent(t);
  assert.deepEqual(opened._meta, { mopilotRewind: { files: false } });
  serve.routes['session.get'] = () => ({ data: { id: 'ses_r', location: { directory: repo } } });
  assert.deepEqual((await agent.request('session/resume', { sessionId: 'ses_r', cwd: repo }))._meta, { mopilotRewind: { files: true } });
  const done = agent.request('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: 'hi' }] });
  await waitFor(() => updates.some((u) => u.sessionUpdate === 'turn_input'));
  assert.equal(updates.find((u) => u.sessionUpdate === 'turn_input').messageId, 'msg_1');
  serve.turn(id, 'msg_1');
  await done;
  const recorded: any[] = [];
  const host = { items: { append: (...a: any[]) => recorded.push(a) }, now: () => 5 };
  const chat: any = { key: 'k', prompting: null, loading: false };
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_input', messageId: 'm' });
  chat.prompting = { turnId: 't' };
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_input' });
  chat.loading = true;
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_input', messageId: 'm' });
  chat.loading = false;
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_input', messageId: 'm' });
  assert.deepEqual(recorded, [['k', { t: 'input', turnId: 't', messageId: 'm', at: 5 }]]);
});

const KEY = 'acp:opencode:old';
function history(items: any, key = KEY) {
  items.append(key, { t: 'session', harness: 'opencode', sessionId: 'ses_old', cwd: '/repo' });
  items.append(key, { t: 'mode', modeId: 'plan' });
  for (const n of [1, 2]) {
    items.append(key, { t: 'user', at: n, turnId: `t${n}`, user: { id: `u${n}`, content: [{ type: 'text', text: `say ${n}` }] } });
    items.append(key, { t: 'input', turnId: `t${n}`, messageId: `m${n}` });
    items.append(key, { t: 'end', at: n, turnId: `t${n}`, stopReason: 'end_turn' });
  }
  items.append(key, { t: 'config', configId: 'model', value: 'a/b' });
}

/** A host whose chat's agent answers the fork requests; `asked` records them. */
function forkHost(items: any, answers: Record<string, () => any> = {}) {
  const asked: any[] = [];
  const agent = {
    native: true,
    request: async (method: string, params: any) => {
      asked.push([method, params]);
      if (answers[method]) return answers[method]();
      return method === 'mopilot/fork'
        ? { sessionId: 'ses_new', ids: { m1: 'n1', m2: 'n2' } }
        : method === 'mopilot/restore'
          ? { files: 3 }
          : {};
    },
  };
  const chat: any = { harness: 'opencode', cwd: '/repo', sessionId: 'ses_old', prompting: null, agent };
  const host = { nativeOn: (h: string) => h === 'opencode', live: async () => chat, items, now: () => 9 };
  return { host, chat, asked };
}
const shape = (records: any[]) => records.map((r: any) => [r.t, r.turnId ?? r.sessionId ?? r.modeId ?? r.configId]);
const store = () => fixture.own(new ItemsLog(mkdtempSync(path.join(dir, 'items-'))));

test('a chat forked at a turn gets a transcript of the turns before it, over the forked session', async () => {
  const items = store();
  history(items);
  const { host, asked, chat } = forkHost(items);
  const forked = await forkAt(host, KEY, { keep: 1, restore: true });
  assert.equal(forked.files, 3);
  assert.deepEqual(asked, [
    ['mopilot/fork', { sessionId: 'ses_old', messageId: 'm2' }],
    ['mopilot/restore', { sessionId: 'ses_old', messageId: 'm2' }],
  ]);
  const records = await items.readAsync(forked.key);
  assert.deepEqual(shape(records), [
    ['session', 'ses_new'],
    ['user', 't1'],
    ['input', 't1'],
    ['end', 't1'],
    ['mode', 'plan'],
    ['config', 'model'],
  ]);
  assert.equal(records[2].messageId, 'n1');
  // a chat that could not move to the fork: its transcript goes and the files come forward again
  await forked.undo();
  assert.deepEqual(await items.readAsync(forked.key), []);
  assert.equal(asked.at(-1)![0], 'mopilot/unrestore');
  // a segment that came back to the session holds only its own turns
  const later = await forkAt(host, KEY, { from: 1, keep: 2 });
  assert.deepEqual(shape(await items.readAsync(later.key)), [
    ['session', 'ses_new'],
    ['user', 't2'],
    ['input', 't2'],
    ['end', 't2'],
    ['mode', 'plan'],
    ['config', 'model'],
  ]);
  await later.undo();
  assert.deepEqual(shape(await items.readAsync((await forkAt(host, KEY, { from: 2, keep: null })).key)), [
    ['session', 'ses_new'],
    ['mode', 'plan'],
    ['config', 'model'],
  ]);
  // all of it, for a branch of the whole chat; a kept message the fork gave no id is dropped
  const none = forkHost(items, { 'mopilot/fork': () => ({ sessionId: 'ses_all', ids: {} }) });
  const all = await forkAt(none.host, KEY, { keep: null, restore: true });
  assert.equal((await items.readAsync(all.key)).filter((r: any) => r.t === 'input').length, 0);
  assert.equal(none.asked.length, 1, 'nothing is cut, so nothing is restored');
  const bare = 'acp:opencode:bare';
  items.append(bare, { t: 'session', sessionId: 's', cwd: '/repo' });
  items.append(bare, { t: 'user', turnId: 'c', user: {} });
  assert.deepEqual(shape(await items.readAsync((await forkAt(host, bare, { keep: 1 })).key)), [
    ['session', 'ses_new'],
    ['user', 'c'],
  ]);
  // what can't be forked there: no message of its own, a cut outside the chat, a busy or ACP session, another harness
  assert.equal(await forkAt(host, bare, { keep: 0 }), null);
  assert.equal(await forkAt(host, KEY, { keep: 7 }), null);
  assert.equal(await forkAt(host, KEY, { keep: 1, from: 2 }), null);
  assert.equal(await forkAt(host, KEY, { keep: 1, from: -1 }), null);
  chat.prompting = {};
  assert.equal(await forkAt(host, KEY, { keep: 1 }), null);
  chat.prompting = null;
  chat.agent = {};
  assert.equal(await forkAt(host, KEY, { keep: 1 }), null);
  assert.equal(await forkAt(host, 'acp:antigravity:x', { keep: 1 }), null);
  assert.equal(await forkAt(host, 'claude:x', { keep: 1 }), null);
});

test('a restore that fails leaves no fork behind, and one that can’t be undone is noted', async () => {
  const items = store();
  history(items);
  const appended: string[] = [];
  const removed: string[] = [];
  const watched = {
    readAsync: (k: string) => items.readAsync(k),
    append: (k: string, r: any) => (appended.push(k), items.append(k, r)),
    remove: (k: string) => (removed.push(k), items.remove(k)),
  };
  const failing = forkHost(watched, {
    'mopilot/restore': () => {
      throw new Error('locked');
    },
  });
  await assert.rejects(forkAt(failing.host, KEY, { keep: 1, restore: true }), /locked/);
  assert.deepEqual(removed, [appended[0]]);
  const stuck = forkHost(items, {
    'mopilot/unrestore': () => {
      throw new Error('gone');
    },
  });
  await (await forkAt(stuck.host, KEY, { keep: 1, restore: true })).undo();
});

const CHAT = 'acp:opencode:old';
function native(t: any, o: { fail?: string; native?: boolean } = {}) {
  const s = setup(t);
  history(s.items, CHAT);
  s.host.nativeOn = () => true;
  const fake = forkHost(
    s.items,
    o.fail
      ? {
          [o.fail]: () => {
            throw new Error('busy');
          },
        }
      : {},
  );
  if (o.native === false) fake.chat.agent = {};
  const real = s.host.live.bind(s.host);
  s.host.live = async (key: string) => (key === CHAT ? fake.chat : real(key));
  return Object.assign(s, { asked: fake.asked });
}
const restart = (keep: number, restore?: boolean) => ({
  harness: 'acp:opencode',
  model: null,
  modelLabel: '',
  mode: 'auto',
  restart: { keep, ...(restore ? { restore } : {}) },
});

test('editing an earlier message rewinds the chat into the fork, with no handoff text', async (t) => {
  const s = native(t);
  const r = await s.runner.perform(CHAT, restart(1, true));
  assert.deepEqual(r, { ready: true, note: { kind: 'switch', text: REWOUND } });
  const segs = s.chats.record(CHAT).segments;
  assert.deepEqual(
    segs.map((x: any) => [x.start, x.count]),
    [
      [0, 0],
      [0, null],
    ],
  );
  const done = s.events.findLast((e: any) => e.kind === 'switched');
  assert.deepEqual([done.restart, done.start, done.key], [1, 1, `acp:opencode:${segs[1].nativeId}`]);
  assert.equal((await s.runner.chatTurns(CHAT, s.runner.ref(CHAT))).turns.length, 1);
});

test('a segment that starts partway into the chat cuts its own session at the right turn, and its first turn gets the context again', async (t) => {
  const s = native(t);
  // the chat came back to this session: its first turn there belongs to an earlier segment, then another harness ran one
  const other = 'acp:kimi:k';
  s.items.append(other, { t: 'session', sessionId: 'k', cwd: '/repo' });
  s.items.append(other, { t: 'user', turnId: 'k1', user: { id: 'k', content: [{ type: 'text', text: 'say kimi' }] } });
  s.items.append(other, { t: 'end', turnId: 'k1', stopReason: 'end_turn' });
  const record = s.chats.record(CHAT);
  const base = record.segments[0];
  s.chats.commit({
    ...record,
    segments: [
      { ...base, count: 1 },
      { ...base, kind: 'acp:kimi', nativeId: 'k', start: 1, count: 1 },
      { ...base, start: 2, count: null, handoff: { mode: 'auto', tokens: 1, text: 'was given' } },
    ],
  });
  const r = await s.runner.perform(CHAT, restart(2, true));
  assert.equal(r.ready, true);
  assert.deepEqual(s.asked[0], ['mopilot/fork', { sessionId: 'ses_old', messageId: 'm2' }]);
  assert.match(r.prefix, /say kimi/);
  const segs = s.chats.record(CHAT).segments;
  assert.deepEqual([segs.at(-1).start, segs.at(-1).handoff.text], [2, r.prefix]);
  assert.equal((await s.runner.chatTurns(CHAT, s.runner.ref(CHAT))).turns.length, 2);
});

test('a cut inside the segment keeps the context it was given', async (t) => {
  const s = native(t);
  const record = s.chats.record(CHAT);
  s.chats.commit({ ...record, segments: [{ ...record.segments[0], handoff: { mode: 'auto', tokens: 1, text: 'was given' } }] });
  assert.equal((await s.runner.perform(CHAT, restart(1))).prefix, undefined);
  assert.equal(s.chats.record(CHAT).segments.at(-1).handoff.text, 'was given');
});

test('a chat that can’t move to the fork gets its files back and stays as it was', async (t) => {
  for (const how of ['refuses', 'retired', 'handoff'] as const) {
    const s = native(t);
    if (how === 'refuses') s.chats.commit = () => false;
    if (how === 'handoff')
      s.runner.handoff = async () => {
        throw new Error('no note');
      };
    if (how === 'handoff') {
      const record = s.chats.record(CHAT);
      const base = record.segments[0];
      s.chats.commit({
        ...record,
        segments: [
          { ...base, count: 1 },
          { ...base, start: 1, count: null },
        ],
      });
    }
    // the input is retired once the files are back
    const check =
      how === 'retired'
        ? () => {
            if (s.asked.some((a) => a[0] === 'mopilot/restore')) throw new Error('retired');
          }
        : undefined;
    const outcome = await s.runner.perform(CHAT, restart(how === 'handoff' ? 1 : 1, true), null, check).then(
      (r: any) => r,
      (e: Error) => e,
    );
    assert.ok(outcome instanceof Error || outcome.ready === false, how);
    assert.equal(s.asked.at(-1)![0], 'mopilot/unrestore', how);
    if (how === 'refuses') assert.ok(s.events.some((e: any) => e.kind === 'toast' && /could not save/.test(e.text)));
  }
});

test('a rewind that fails or can’t restore what was promised leaves the chat and says so', async (t) => {
  const failing = native(t, { fail: 'mopilot/fork' });
  const r = await failing.runner.perform(CHAT, restart(1, true));
  assert.equal(r.ready, false);
  assert.match(r.error, /Couldn't rewind opencode: /);
  assert.equal(failing.chats.record(CHAT).segments.length, 1);
  const acpOnly = native(t, { native: false });
  const pending = restart(1, true);
  const refused = await acpOnly.runner.perform(CHAT, pending);
  assert.deepEqual([refused.ready, refused.error], [false, KEPT]);
  assert.deepEqual(pending.restart, { keep: 1 }, 'the next send restarts without the promise');
  assert.equal(acpOnly.chats.record(CHAT).segments.length, 1);
  assert.equal((await acpOnly.runner.perform(CHAT, pending)).note.text, DIVIDER);
});

test('a branch forks the session where it can; otherwise a handoff note starts it', async (t) => {
  const s = native(t);
  const key = await branchNative(s.runner, CHAT, 1);
  assert.match(key, /^acp:opencode:/);
  assert.equal((await s.items.readAsync(key)).filter((r: any) => r.t === 'user').length, 1);
  const acpOnly = native(t, { native: false });
  assert.equal(await branchNative(acpOnly.runner, CHAT, 1), null);
  // a chat whose earlier turns ran elsewhere has no single session to fork
  const moved = native(t);
  moved.runner.chatTurns = async () => ({ segs: [{ start: 0 }, { start: 2 }] });
  assert.equal(await branchNative(moved.runner, CHAT, 1), null);
});

test('the window asks main for a branch: the new chat’s key, a note, or why not', async () => {
  const handlers = new Map<string, any>();
  const ipcMain = { handle: (name: string, fn: any) => handlers.set(name, fn), on() {} };
  let answer: () => Promise<any> = async () => ({ segs: [{ start: 1 }] });
  const live: any = {
    controller: {},
    peerRuntime: { registerIpc() {} },
    switchRunner: { ref: () => ({ kind: 'acp:opencode', key: CHAT }), chatTurns: () => answer(), acpHost: { nativeOn: () => false } },
  };
  register(ipcMain as any, { live } as any);
  const ask = handlers.get('session:branchNative');
  assert.deepEqual(await ask({}, CHAT, 1), { note: true });
  answer = async () => ({ segs: [{ start: 0 }] });
  assert.deepEqual(await ask({}, CHAT, 'x'), { note: true });
  live.switchRunner.acpHost = {
    nativeOn: () => true,
    live: async () => ({ agent: { native: true, request: async () => ({ sessionId: 's', ids: {}, files: 0 }) } }),
    items: { readAsync: async () => [], append() {} },
    now: () => 1,
  };
  assert.match((await ask({}, CHAT, null)).key, /^acp:opencode:/);
  answer = async () => {
    throw new Error('gone');
  };
  assert.ok((await ask({}, CHAT, 1)).error);
});
