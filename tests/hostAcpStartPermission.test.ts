// A Host's ACP chat takes permission rows: chat.start's row is set on the new session before its first prompt, and chat.permit's row becomes the agent's own mode, both said on the chat's lane.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { readJsonLineLog } from '../scripts/fixture-json-log.mjs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createAcpRuntime } from '../host/src/acp.mjs';
import { createPaths } from '../host/src/paths.mjs';
import { createEpochStore } from '../host/src/epochs.mjs';
import { createGuard } from '../host/src/guard.mjs';
import { createLedger } from '../host/src/ledger.mjs';
import { createProtocol } from '../host/src/protocol.mjs';
import { createHostSessions } from '../host/src/sessions.mjs';
import { helloParams } from '../shared/host/schema.mjs';
import { createRequire } from 'node:module';

const { AcpTurns } = createRequire(import.meta.url)('../electron/harness/acpTurns.cjs');

const ROOT = path.join(import.meta.dirname, '..');
const AGENT = path.join(ROOT, 'tests/fixtures/fake-acp-agent.mjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-start-permission-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const until = async (fn: () => any, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const MODES = {
  currentModeId: 'ask',
  availableModes: [
    { id: 'ask', name: 'Ask' },
    { id: 'code', name: 'Code' },
  ],
};

/** A Host's sessions over the fake ACP agent, whose quirks map its two modes onto permission rows; `log` is what the agent was asked. */
function setup() {
  const dir = fs.mkdtempSync(path.join(base, 'd-'));
  const log = path.join(dir, 'agent.jsonl');
  fs.writeFileSync(
    path.join(dir, 'harnesses.json'),
    JSON.stringify({
      fake: {
        label: 'Fake',
        bin: process.execPath,
        args: [AGENT],
        env: { FAKE_ACP_STATE: path.join(dir, 's'), FAKE_ACP_LOG: log, FAKE_ACP_PROFILE: JSON.stringify({ modes: MODES }) },
      },
    }),
  );
  const paths = createPaths({ dataDir: dir, env: {} });
  const runtime = createAcpRuntime({ paths, env: {}, hostOptions: { cancelRetryMs: 5, cancelForceMs: 5000 } });
  const quirks = runtime.host.quirksOf;
  runtime.host.quirksOf = (id: string) => ({ ...quirks.call(runtime.host, id), permissionModes: { ask: 'default', code: 'full-access' } });
  const sessions = createHostSessions({ paths, env: {}, runtime });
  const said: any[] = [];
  sessions.chatRuntime.host.on('event', (e: any) => e.kind === 'state' && e.patch?.permission && said.push(e));
  const asked = () =>
    readJsonLineLog(log)
      .filter((l: any) => l.kind === 'in' && ['session/new', 'session/set_mode', 'session/prompt'].includes(l.msg?.method))
      .map((l: any) => (l.msg.method === 'session/set_mode' ? `set_mode:${l.msg.params.modeId}` : l.msg.method));
  const idle = (key: string) => until(() => sessions.state.get(key).turn === 'idle');
  return { dir, runtime, sessions, said, asked, idle, close: () => (sessions.close(), runtime.close()) };
}

test('a chat started with a row runs its first prompt in the agent’s mode for it; later rows are set when asked', async () => {
  const h = setup();
  try {
    const key = 'acp:fake:start';
    h.sessions.chatRuntime.startMode(key, 'full-access');
    await h.sessions.chatRuntime.send({ key, text: 'hello', cwd: h.dir });
    await h.idle(key);
    // the mode is set on the new session before its first prompt, and the chat's lane says the row once the turn started
    assert.deepEqual(h.asked(), ['session/new', 'set_mode:code', 'session/prompt']);
    assert.deepEqual(h.said, [{ kind: 'state', chatId: key, patch: { permission: 'full-access' } }]);
    // the row is spent: the next message sets nothing and says nothing
    await h.sessions.chatRuntime.send({ key, text: 'again' });
    await h.idle(key);
    assert.deepEqual(h.asked().slice(3), ['session/prompt']);
    assert.equal(h.said.length, 1);
    // chat.permit: the row is the agent's own mode, said on the lane
    await h.sessions.chatRuntime.setMode({ chatId: key, value: 'default' });
    assert.deepEqual(h.asked().slice(4), ['set_mode:ask']);
    assert.deepEqual(h.said.at(-1), { kind: 'state', chatId: key, patch: { permission: 'default' } });
    // a row no mode of the agent stands for goes as it is, and the agent's refusal is the coded one
    await assert.rejects(h.sessions.chatRuntime.setMode({ chatId: key, value: 'read-only' }), (e: any) => e.code === 'mode_unavailable');
    assert.equal(h.said.length, 2);
  } finally {
    h.close();
  }
});

test('a start row that was let go again sets nothing; a chat started with none runs in the agent’s own mode', async () => {
  const h = setup();
  try {
    const key = 'acp:fake:plain';
    h.sessions.chatRuntime.startMode(key, 'full-access');
    h.sessions.chatRuntime.startMode(key, null);
    await h.sessions.chatRuntime.send({ key, text: 'hello', cwd: h.dir });
    await h.idle(key);
    assert.deepEqual(h.asked(), ['session/new', 'session/prompt']);
    assert.deepEqual(h.said, []);
  } finally {
    h.close();
  }
});

test('chat.start carries the row of an ACP chat to its first prompt: a permission row is kept, Plan and no row are not', async () => {
  const h = setup();
  try {
    const quiet = { report: () => undefined };
    const epochs = createEpochStore(path.join(h.dir, 'e.json'), quiet);
    const guard = createGuard({ epochs, ledger: createLedger(path.join(h.dir, 'l'), quiet) });
    const kept: any[] = [];
    const startMode = h.sessions.chatRuntime.startMode;
    const runtime = {
      ...h.sessions.chatRuntime,
      startMode: (chatId: string, row: string) => (kept.push([chatId, row]), startMode(chatId, row)),
    };
    const protocol = createProtocol({ runtime, epochs, guard, status: () => ({ running: true }) });
    const conn = protocol.connection(() => undefined);
    await conn.call('host.hello', helloParams());
    const start = (id: string, key: string, more: object = {}) =>
      conn.call('chat.start', { chatId: `acp:fake:${id}`, epoch: 1, key, harness: 'acp:fake', text: 'hi', cwd: h.dir, ...more });
    const full: any = await start('full', 'key-00000001', { permission: 'full-access' });
    assert.equal(full.result.action, 'started');
    await h.idle('acp:fake:full');
    assert.deepEqual(kept, [['acp:fake:full', 'full-access']]);
    assert.deepEqual(h.asked(), ['session/new', 'set_mode:code', 'session/prompt']);
    // Plan is no permission row, and a start with no row keeps none
    await start('plan', 'key-00000002', { permission: 'plan' });
    await start('none', 'key-00000003');
    await h.idle('acp:fake:plan');
    await h.idle('acp:fake:none');
    assert.equal(kept.length, 1);
    assert.equal(h.asked().filter((m: string) => m.startsWith('set_mode')).length, 1);
  } finally {
    h.close();
  }
});

test('a runtime that keeps no start row still starts the chat', async () => {
  const dir = fs.mkdtempSync(path.join(base, 'bare-'));
  const quiet = { report: () => undefined };
  const epochs = createEpochStore(path.join(dir, 'e.json'), quiet);
  const guard = createGuard({ epochs, ledger: createLedger(path.join(dir, 'l'), quiet) });
  const sent: any[] = [];
  const protocol = createProtocol({
    runtime: {
      host: Object.assign(new EventEmitter(), { cancel: async () => true }),
      send: async (p: any) => (sent.push(p.key), { turnId: 't', action: 'started' }),
      permit: () => false,
    },
    epochs,
    guard,
    status: () => ({ running: true }),
  });
  const conn = protocol.connection(() => undefined);
  await conn.call('host.hello', helloParams());
  const started: any = await conn.call('chat.start', {
    chatId: 'acp:fake:bare',
    epoch: 1,
    key: 'key-00000001',
    harness: 'acp:fake',
    text: 'hi',
    permission: 'full-access',
  });
  assert.equal(started.result.action, 'started');
  assert.deepEqual(sent, ['acp:fake:bare']);
});

test('the ACP turn start carries a start row to the prompt only when one is kept for the chat', async () => {
  const ref = { kind: 'acp:fake', id: 'k1', instance: null, key: 'acp:fake:k1' };
  const run = async (startPermission?: (chatId: string) => string | null) => {
    const sent: any[] = [];
    const turns = new AcpTurns({
      send: async (_chatId: string, _key: string, payload: any, meta: any) => (sent.push(payload), { turnId: `at-${meta.uuid}` }),
      rename: () => undefined,
      readImage: async () => null,
      home: '/home/me',
      ...(startPermission ? { startPermission } : {}),
    });
    await turns.startTurn(ref.key, ref, { id: 'm1', text: 'hi', attachments: [], opts: {} }, null);
    return sent[0];
  };
  // this app's own chats keep none: the prompt is as before
  assert.equal('startPermission' in (await run()), false);
  assert.equal('startPermission' in (await run(() => null)), false);
  const asked: string[] = [];
  const carried = await run((chatId) => (asked.push(chatId), 'full-access'));
  assert.equal(carried.startPermission, 'full-access');
  assert.deepEqual(asked, [ref.key]);
});
