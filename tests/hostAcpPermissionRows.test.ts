// A Host gives an ACP agent its own mode for a permission row (chat.permit), and keeps the row a chat was started with until its first turn, whose prompt sets it before it goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { nativeModeOf, setAcpRow, createStartModes } = require('../host/src/acpPermissionRows.mjs');
const { applyStartPermission } = require('../electron/harness/acp/linkedSettings.cjs');

const OPENCODE = { permissionModes: { plan: 'read-only', 'mopilot-ask': 'default', 'mopilot-full': 'full-access' } };
const quirksOf = (id: string) => (id === 'opencode' ? OPENCODE : id === 'bare' ? {} : null);

test("the agent's own mode for a row comes from its quirks; a row it maps nothing onto, or another family's chat, has none", () => {
  const host = { quirksOf };
  assert.equal(nativeModeOf(host, 'acp:opencode', 'full-access'), 'mopilot-full');
  assert.equal(nativeModeOf(host, 'acp:opencode:with-a-suffix', 'default'), 'mopilot-ask');
  assert.equal(nativeModeOf(host, 'acp:opencode', 'read-only'), 'plan');
  // a row no mode of the agent stands for, and Plan, which is no row
  assert.equal(nativeModeOf(host, 'acp:opencode', 'auto-review'), null);
  assert.equal(nativeModeOf(host, 'acp:opencode', 'plan'), null);
  // an agent whose quirks map nothing, one with no quirks, a chat of another family, a Host that reads no quirks
  assert.equal(nativeModeOf(host, 'acp:bare', 'default'), null);
  assert.equal(nativeModeOf(host, 'acp:unknown', 'default'), null);
  assert.equal(nativeModeOf(host, 'claude', 'default'), null);
  assert.equal(nativeModeOf(host, undefined, 'default'), null);
  assert.equal(nativeModeOf({}, 'acp:opencode', 'default'), null);
});

test('chat.permit sets the mapped mode and says the row on the chat lane; an unmapped value goes to the agent as it is, unsaid', async () => {
  const set: any[] = [];
  const said: any[] = [];
  const host = { quirksOf, setMode: async (...a: any[]) => void set.push(a) };
  await setAcpRow(host, 'acp:opencode', 'chat-1', 'full-access', (e: any) => said.push(e));
  assert.deepEqual(set, [['chat-1', 'mopilot-full']]);
  assert.deepEqual(said, [{ kind: 'state', chatId: 'chat-1', patch: { permission: 'full-access' } }]);
  // an agent whose mode ids are the row names, or Plan: passed through as before, and the lane is left to the agent's own state
  await setAcpRow(host, 'acp:bare', 'chat-2', 'default', (e: any) => said.push(e));
  await setAcpRow(host, 'acp:opencode', 'chat-1', 'plan', (e: any) => said.push(e));
  assert.deepEqual(set.slice(1), [
    ['chat-2', 'default'],
    ['chat-1', 'plan'],
  ]);
  assert.equal(said.length, 1);
  // the agent's refusal is the caller's to word: nothing is said of a mode that was not set
  const refusing = { quirksOf, setMode: async () => Promise.reject(new Error('mode not found')) };
  await assert.rejects(
    setAcpRow(refusing, 'acp:opencode', 'chat-1', 'default', (e: any) => said.push(e)),
    /mode not found/,
  );
  assert.equal(said.length, 1);
});

test('the row a chat was started with is kept until its first turn starts, then said once and spent', () => {
  const said: any[] = [];
  const modes = createStartModes((e: any) => said.push(e));
  assert.equal(modes.of('chat-1'), null);
  modes.set('chat-1', 'full-access');
  modes.set('chat-2', 'read-only');
  assert.equal(modes.of('chat-1'), 'full-access');
  // other events, and a turn of a chat that was started with no row, say nothing
  modes.started({ kind: 'turnStarting', chatId: 'chat-1' });
  modes.started({ kind: 'turnStarted', chatId: 'chat-3' });
  modes.started(null);
  assert.deepEqual(said, []);
  assert.equal(modes.of('chat-1'), 'full-access');
  modes.started({ kind: 'turnStarted', chatId: 'chat-1' });
  assert.deepEqual(said, [{ kind: 'state', chatId: 'chat-1', patch: { permission: 'full-access' } }]);
  assert.equal(modes.of('chat-1'), null);
  // a later turn of the same chat is not a start
  modes.started({ kind: 'turnStarted', chatId: 'chat-1' });
  assert.equal(said.length, 1);
  // a start that was given up on forgets its row
  modes.set('chat-2', null);
  assert.equal(modes.of('chat-2'), null);
});

function fixture() {
  const changed: any[] = [];
  const chat: any = {
    key: 'chat',
    harness: 'opencode',
    state: {
      modes: {
        currentModeId: 'mopilot-ask',
        availableModes: [{ id: 'plan' }, { id: 'build' }, { id: 'mopilot-ask' }, { id: 'mopilot-full' }],
      },
    },
  };
  const host: any = {
    items: { readAsync: async () => [] },
    assertChatCurrent: () => {},
    quirksOf,
    label: () => 'opencode',
    setMode: async (...a: any[]) => void changed.push(['mode', ...a]),
    setConfigOption: async (...a: any[]) => void changed.push(['config', ...a]),
  };
  return { host, chat, changed };
}

test("a new session's first prompt sets the mode of the row the chat was started with, however the agent takes modes", async () => {
  const f = fixture();
  // no row: nothing is read or set
  f.host.items.readAsync = async () => assert.fail('nothing to read');
  await applyStartPermission(f.host, f.chat, undefined);
  f.host.items.readAsync = async () => [];
  // session modes: session/set_mode; unlike a linked chat's cap, the row is set, so Full access is where the chat starts
  await applyStartPermission(f.host, f.chat, 'full-access');
  assert.deepEqual(f.changed, [['mode', 'chat', 'mopilot-full']]);
  // the mode it is already in is left alone
  await applyStartPermission(f.host, f.chat, 'default');
  assert.equal(f.changed.length, 1);
  // a mode kept as a config option (opencode): session/set_config_option
  f.chat.state = {
    configOptions: [
      {
        id: 'mode',
        category: 'mode',
        type: 'select',
        currentValue: 'mopilot-ask',
        options: [{ value: 'plan' }, { value: 'mopilot-ask' }, { value: 'mopilot-full' }],
      },
    ],
  };
  await applyStartPermission(f.host, f.chat, 'read-only');
  assert.deepEqual(f.changed.at(-1), ['config', 'chat', 'mode', 'plan']);
  // a session that has not said its modes yet is still asked for the mode
  f.chat.state = null;
  await applyStartPermission(f.host, f.chat, 'full-access');
  assert.deepEqual(f.changed.at(-1), ['mode', 'chat', 'mopilot-full']);
});

test('a row the agent has no mode for refuses the prompt; a chat that already has a prompt keeps its mode; a Stop meanwhile sets nothing', async () => {
  const f = fixture();
  await assert.rejects(applyStartPermission(f.host, f.chat, 'auto-review'), /opencode has no mode for that permission level/);
  f.host.quirksOf = () => null;
  await assert.rejects(applyStartPermission(f.host, f.chat, 'default'), /no mode for that permission level/);
  f.host.quirksOf = quirksOf;
  // the chat's own later choice stands: only a session with no recorded prompt takes the start row
  f.host.items.readAsync = async () => [{ t: 'user' }];
  await applyStartPermission(f.host, f.chat, 'full-access');
  // a new native session of the chat starts again
  f.host.items.readAsync = async () => [{ t: 'user' }, { t: 'session' }];
  await applyStartPermission(f.host, f.chat, 'full-access');
  assert.deepEqual(f.changed, [['mode', 'chat', 'mopilot-full']]);
  // the turn was stopped while the transcript was read, or right after the mode was set: the caller hears it
  f.host.items.readAsync = async () => [];
  let stopped = true;
  const current = () => {
    if (stopped) throw new Error('Stopped before the message was sent');
  };
  await assert.rejects(applyStartPermission(f.host, f.chat, 'read-only', current), /Stopped/);
  assert.equal(f.changed.length, 1);
  stopped = false;
  f.host.setMode = async (...a: any[]) => {
    f.changed.push(['mode', ...a]);
    stopped = true;
  };
  await assert.rejects(applyStartPermission(f.host, f.chat, 'read-only', current), /Stopped/);
  assert.deepEqual(f.changed.at(-1), ['mode', 'chat', 'plan']);
});
