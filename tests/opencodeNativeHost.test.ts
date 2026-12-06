// opencode 2.x chats on MoPilot's own server inside the real ACP host: only with the flag on and a 2.x binary; the chat's
// transcript, cards and changes are those of any ACP chat; a server that doesn't start leaves the chat on ACP and says so.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { waitFor } from './support/waitFor.ts';
import { fakeSpawn } from './support/electron-acp-fake.ts';
import { transcriptFixture } from './support/transcript-fixture.ts';
import { fakeServe } from './support/opencode-native-serve.ts';

const require = createRequire(import.meta.url);
const acp = require('../electron/harness/acp.cjs');
const { ItemsLog } = require('../electron/platform/chats.cjs');
const Q = require('../electron/harness/quirks/index.cjs');
const { startNative } = require('../electron/harness/acp/native.cjs');
const { recordSessionUpdate } = require('../electron/harness/acp/sessionUpdates.cjs');
const { AcpItems } = require('../electron/harness/items/acp.cjs');
const { opencodeNative, serveEnv } = require('../electron/harness/opencode/native/index.cjs');

const dir = mkdtempSync(path.join(tmpdir(), 'oc-native-'));
const fixture = transcriptFixture(dir);
after(() => {
  fixture.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

/** A stand-in binary that only says its version. */
function binary(version: string) {
  const bin = path.join(dir, `opencode-${version}`);
  writeFileSync(bin, `#!/bin/sh\necho ${version}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const OPENCODE = { ...Q.quirks('opencode'), launch: async () => ({ args: ['acp'], env: {} }) };

function hostWith(t: any, o: { native?: boolean; version?: string; serveVersion?: string } = {}) {
  const serve = fakeServe(o.serveVersion);
  const sp = fakeSpawn({ 'session/new': () => ({ sessionId: 'acp-session', configOptions: [] }) }, {});
  const events: any[] = [];
  const items = fixture.own(new ItemsLog(mkdtempSync(path.join(dir, 'items-'))));
  const host = new acp.AcpHost({
    items,
    quirks: () => OPENCODE,
    ids: ['opencode'],
    resolveBin: () => binary(o.version ?? '2.4.3'),
    env: () => ({ PATH: '/usr/bin:/bin' }),
    pty: { spawn() {}, kill() {} },
    cwd: dir,
    spawnFn: sp.spawnFn,
    nativeSpawnFn: serve.spawnFn,
    ...(o.native === undefined ? {} : { flags: (key: string) => key === 'harness.opencode.native' && o.native }),
  });
  host.on('event', (e: any) => events.push(e));
  t.after(() => {
    host.closeAll();
    serve.close();
  });
  return { host, serve, sp, events, items };
}

const KEY = 'acp:opencode:chat';

test('with the flag on, a chat runs on opencode’s own server and is recorded like any chat', async (t) => {
  const { host, serve, sp, events, items } = hostWith(t, { native: true });
  const sent = host.send(KEY, { blocks: [{ type: 'text', text: 'hi' }], cwd: dir });
  await sent;
  await waitFor(() => serve.called('session.prompt').length);
  serve.turn('ses_1', 'msg_1', [{ type: 'session.text.delta', data: { sessionID: 'ses_1', assistantMessageID: 'a', delta: 'Hello' } }]);
  serve.routes['session.diff'] = () => ({ data: [{ patch: 'diff --git a/x b/x\n' }] });
  await waitFor(() => events.some((e) => e.kind === 'turnEnd'));
  assert.equal(sp.procs.length, 0, 'no ACP process');
  assert.equal(events.find((e) => e.kind === 'session').note, null);
  const records = await items.readAsync(KEY);
  assert.deepEqual(records.find((r: any) => r.t === 'session').sessionId, 'ses_1');
  assert.equal(records.find((r: any) => r.t === 'end').stopReason, 'end_turn');
  // a second turn's changes are kept as the turn's diff, ahead of its end
  await host.send(KEY, { blocks: [{ type: 'text', text: 'again' }] });
  await waitFor(() => serve.called('session.prompt').length === 2);
  serve.emit({ type: 'session.retry.scheduled', data: { sessionID: 'ses_1', attempt: 1, at: 0, error: { message: 'overloaded' } } });
  await waitFor(() => events.some((e) => e.kind === 'providerError'));
  serve.turn('ses_1', 'msg_2');
  await waitFor(() => events.filter((e) => e.kind === 'turnEnd').length === 2);
  const kinds = events.map((e) => e.kind);
  assert.ok(kinds.indexOf('diff') < kinds.lastIndexOf('turnEnd'));
  assert.equal((await items.readAsync(KEY)).findLast((r: any) => r.t === 'diff').diff, 'diff --git a/x b/x\n');
  // the server's asks reach the chat's cards
  await host.send(KEY, { blocks: [{ type: 'text', text: 'ask' }] });
  await waitFor(() => serve.called('session.prompt').length === 3);
  serve.emit({ type: 'permission.asked', data: { sessionID: 'ses_1', id: 'per_1', action: 'shell' } });
  const card = await waitFor(() => events.find((e) => e.kind === 'permission'));
  host.permission(card.requestId, 'once');
  await waitFor(() => serve.called('permission.reply').length);
  serve.turn('ses_1', 'msg_3');
  await waitFor(() => events.filter((e) => e.kind === 'turnEnd').length === 3);
  // the server ending closes the chat as a harness that exited
  serve.children[0].emit('exit', 1, null);
  serve.children[0].emit('close');
  await waitFor(() => events.some((e) => e.kind === 'closed'));
});

test('a server that does not start leaves the chat on ACP, which says why and what is missing', async (t) => {
  const { host, sp, events } = hostWith(t, { native: true, serveVersion: '1.0.0' });
  await host.ensure(KEY, { cwd: dir });
  assert.equal(sp.procs.length, 1);
  const session = events.find((e) => e.kind === 'session');
  assert.match(session.note, /server didn't start \(its server is version 1\.0\.0\)\. Using ACP/);
  assert.equal(events.filter((e) => e.kind === 'closed').length, 0);
});

test('without the flag, or on 1.x, the chat runs over ACP as before', async (t) => {
  for (const o of [{}, { native: false }, { native: true, version: '1.19.6' }]) {
    const { host, sp, serve, events } = hostWith(t, o);
    await host.ensure(KEY, { cwd: dir });
    assert.deepEqual([sp.procs.length, serve.children.length], [1, 0]);
    assert.equal(events.find((e) => e.kind === 'session').note, null);
  }
  const none = { nativeOn: () => true };
  assert.equal(await startNative(none, 'x', {}, { bin: 'b', env: {} }), null);
  assert.equal(await startNative(none, 'x', OPENCODE, { bin: 'b', env: {} }, async () => null), null);
  // a server that can't even be made says so
  const broken = {
    label: 'X',
    native: {
      minMajor: 2,
      create: () => {
        throw new Error('no');
      },
      degraded: (w: string) => w,
    },
  };
  assert.deepEqual(await startNative(none, 'x', broken, { bin: 'b', env: {} }, async () => '2.0.0'), { degraded: 'no' });
  const odd = {
    label: 'X',
    native: {
      ...broken.native,
      create: () => {
        throw 'plain';
      },
    },
  };
  assert.deepEqual(await startNative(none, 'x', odd, { bin: 'b', env: {} }, async () => '2.0.0'), { degraded: 'plain' });
});

test('the server’s environment turns the to-do tool on and keeps what the user set', () => {
  assert.deepEqual(JSON.parse(serveEnv({}).OPENCODE_CONFIG_CONTENT), { experimental: { todo: true } });
  assert.deepEqual(JSON.parse(serveEnv({ OPENCODE_CONFIG_CONTENT: '{"experimental":{"a":1}}' }).OPENCODE_CONFIG_CONTENT), {
    experimental: { a: 1, todo: true },
  });
  assert.match(opencodeNative.degraded('why'), /why.*won't restore files/);
});

test('a diff is kept only for a running turn, and reaches the window as the turn’s changes', () => {
  const recorded: any[] = [];
  const published: any[] = [];
  const host = {
    items: { append: (...a: any[]) => recorded.push(a) },
    now: () => 1,
    emitEvent: (e: any) => published.push(e),
    quirksOf: () => null,
  };
  const chat: any = { key: KEY, harness: 'opencode', prompting: null, loading: false };
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_diff', diff: 'd' });
  chat.prompting = { turnId: 't' };
  chat.loading = true;
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_diff', diff: 'd' });
  chat.loading = false;
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_diff' });
  assert.deepEqual([recorded.length, published.length], [0, 0]);
  recordSessionUpdate(host, chat, { sessionUpdate: 'turn_diff', diff: 'd' });
  assert.deepEqual(recorded, [[KEY, { t: 'diff', turnId: 't', diff: 'd', at: 1 }]]);
  assert.deepEqual(published, [{ key: KEY, kind: 'diff', turnId: 't', diff: 'd' }]);
  const emitted: any[] = [];
  const items = new AcpItems({ chatOf: () => 'c', nativeOf: () => KEY, emit: (...a: any[]) => emitted.push(a) });
  items.onEvent(published[0]);
  assert.deepEqual(emitted, [['c', KEY, 'turn/diff/updated', { threadId: 'c', turnId: 't', diff: 'd' }]]);
});

test('a permission the agent settled itself takes its card back; an answered one stays answered', async () => {
  const { requestPermission } = require('../electron/harness/acp/permission.cjs');
  const published: any[] = [];
  const perms = new Map();
  const host = { perms, permSeq: 0, items: {}, emitEvent: (e: any) => published.push(e), quirksOf: () => null };
  const chat = { key: KEY, prompting: { turnId: 't' }, serverName: null, state: null };
  let settle!: () => void;
  const pending = requestPermission(host, chat, { options: [] }, { withdrawn: new Promise<void>((r) => (settle = r)) });
  settle();
  assert.deepEqual(await pending, { outcome: { outcome: 'cancelled' } });
  assert.deepEqual(
    published.map((e) => e.kind),
    ['permission', 'permissionCancelled'],
  );
  assert.equal(perms.size, 0);
  let later!: () => void;
  const answered = requestPermission(host, chat, { options: [] }, { withdrawn: new Promise<void>((r) => (later = r)) });
  const [id, entry] = [...perms][0];
  perms.delete(id);
  entry.resolve({ outcome: { outcome: 'selected', optionId: 'once' } });
  later();
  assert.equal((await answered).outcome.optionId, 'once');
  await new Promise((r) => setImmediate(r));
  assert.equal(published.filter((e) => e.kind === 'permissionCancelled').length, 1);
});

test('a chat kept apart stays on ACP, whatever the flag', async (t) => {
  const { host, sp, serve } = hostWith(t, { native: true });
  const { startAgent } = require('../electron/harness/acp/launch.cjs');
  host.quirksOf = () => ({ ...OPENCODE, isolation: { ...OPENCODE.isolation, blocked: () => null, env: async () => ({}) } });
  const agent = await startAgent(host, 'opencode', { isolated: true });
  t.after(() => agent.kill());
  assert.deepEqual([sp.procs.length, serve.children.length], [1, 0]);
});

test('the chat lists its server’s background work and stops it by id', async (t) => {
  const { host, serve, events } = hostWith(t, { native: true });
  const listed = () => ({ location: { directory: dir }, data: [{ id: 'sh1', command: 'sleep 99' }] });
  serve.routes['shell.list'] = listed;
  serve.routes['shell.remove'] = () => null;
  await host.send(KEY, { blocks: [{ type: 'text', text: 'go' }], cwd: dir });
  await waitFor(() => serve.called('session.prompt').length);
  serve.turn('ses_1', 'msg_1');
  await waitFor(() => events.some((e) => e.kind === 'turnEnd'));
  // the turn end says how much still runs, so a window that opens after it polls for the tasks
  await waitFor(() => events.some((e) => e.kind === 'work' && e.work?.shells === 1));
  assert.equal(events.find((e) => e.kind === 'work').work.source.key, KEY);
  assert.deepEqual((await host.backgroundTasks(KEY)).shells, [{ id: 'sh1', command: 'sleep 99' }]);
  assert.equal(await host.stopBackgroundTask(KEY, 'shell', 'sh1'), true);
  assert.equal(serve.called('shell.remove')[0].params.id, 'sh1');
  // a harness with no such list says so instead of pretending
  const plain = hostWith(t, { native: false });
  assert.equal(plain.host.backgroundTasks(KEY), null);
  assert.equal(await plain.host.stopBackgroundTask(KEY, 'shell', 'x'), false);
  // when the last one ends, the turn's next read says nothing runs
  serve.routes['shell.list'] = () => ({ location: { directory: dir }, data: [] });
  host.refreshWork(host.chats.get(KEY));
  await waitFor(() => events.some((e) => e.kind === 'work' && e.work === null));
  // a read that fails changes nothing, and one that lands after its chat closed is not published
  host.refreshWork({ key: KEY, agent: { backgroundTasks: async () => Promise.reject(new Error('gone')) } });
  let resolve!: (tasks: any) => void;
  host.refreshWork({ key: 'acp:opencode:gone', agent: { backgroundTasks: () => new Promise((r) => (resolve = r)) } });
  resolve({ shells: [{ id: 'late' }], agents: [] });
  await new Promise((r) => setImmediate(r));
  assert.equal(events.filter((e) => e.kind === 'work').length, 2, 'turn end, then none left');
});
