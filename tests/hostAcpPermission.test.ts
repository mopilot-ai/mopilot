// The Host speaks permission anchors to every agent: an ACP agent whose quirks map its own modes gets the mapped mode,
// and a new chat's first turn runs under the pick because the Host opens its session before the prompt.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createAcpRuntime } from '../host/src/acp.mjs';
import { createHostSessions } from '../host/src/sessions.mjs';
import { createPaths } from '../host/src/paths.mjs';
import { nativeModeOf, permissionAnchorsOf } from '../shared/host/permissions.mjs';
import { readJsonLineLog } from '../scripts/fixture-json-log.mjs';
import { waitFor } from './support/waitFor.ts';

const ROOT = path.join(import.meta.dirname, '..');
const AGENT = path.join(ROOT, 'tests/fixtures/fake-acp-agent.mjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-acp-perm-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test('the anchors an agent maps and the mode id each anchor means', () => {
  const modes = { plan: 'read-only', 'mopilot-ask': 'default', 'mopilot-full': 'full-access' };
  assert.deepEqual(permissionAnchorsOf(modes), ['default', 'read-only', 'full-access']);
  assert.deepEqual(permissionAnchorsOf({}), []);
  assert.deepEqual(permissionAnchorsOf(undefined), []);
  assert.deepEqual(
    permissionAnchorsOf({ build: 'ask', 'mopilot-full': 'full-access' }),
    ['full-access'],
    'a mode that is no anchor is not offered',
  );
  assert.equal(nativeModeOf(modes, 'default'), 'mopilot-ask');
  assert.equal(nativeModeOf(modes, 'read-only'), 'plan');
  assert.equal(nativeModeOf(modes, 'full-access'), 'mopilot-full');
  // an agent whose own mode ids are the anchors keeps the word the client sent, and an unmapped anchor is not invented
  assert.equal(nativeModeOf({ plan: 'read-only' }, 'read-only'), 'plan');
  assert.equal(nativeModeOf({ plan: 'read-only' }, 'auto-review'), 'auto-review');
  assert.equal(nativeModeOf(undefined, 'default'), 'default');
});

test('setMode translates an anchor to the agent’s own mode and opens a new chat’s session before its first prompt', async () => {
  const dir = fs.mkdtempSync(path.join(base, 'd-'));
  const log = path.join(dir, 'agent.jsonl');
  const shim = path.join(dir, 'opencode');
  // the built-in opencode quirks start this stand-in, whose log records every ACP request it was sent
  fs.writeFileSync(shim, ['#!/bin/sh', 'exec "$NODE_BIN" "$FAKE_AGENT" "$@"', ''].join('\n'));
  fs.chmodSync(shim, 0o755);
  const profile = {
    modes: {
      availableModes: [
        { id: 'build', name: 'build' },
        { id: 'mopilot-ask', name: 'mopilot-ask' },
        { id: 'mopilot-full', name: 'mopilot-full' },
        { id: 'plan', name: 'plan' },
      ],
      currentModeId: 'build',
    },
  };
  const env = {
    SAGE_ACP_BINS: JSON.stringify({ opencode: shim }),
    NODE_BIN: process.execPath,
    FAKE_AGENT: AGENT,
    FAKE_ACP_LOG: log,
    FAKE_ACP_PROFILE: JSON.stringify(profile),
    FAKE_ACP_STATE: path.join(dir, 's'),
  };
  const paths = createPaths({ dataDir: dir, env: {} });
  const runtime = createAcpRuntime({ paths, env });
  const sessions = createHostSessions({ paths, env, runtime });
  try {
    const states: any[] = [];
    sessions.events.on('event', (e: any) => {
      if (e.kind === 'state' && e.patch && Object.hasOwn(e.patch, 'permission')) states.push(e.patch);
    });
    await sessions.chatRuntime.setMode({ chatId: 'acp:opencode:c', value: 'full-access', open: true, cwd: dir });
    const asked = readJsonLineLog(log);
    const set = asked.find((l: any) => l.msg?.method === 'session/set_mode');
    assert.equal(set?.msg?.params?.modeId, 'mopilot-full', 'the anchor reaches the agent as the mode its quirks map it onto');
    assert.deepEqual(states, [{ permission: 'full-access' }], 'the lane carries the anchor, not the private mode id');
    // a later pick uses the session already open, and the lane says the anchor again
    await sessions.chatRuntime.setMode({ chatId: 'acp:opencode:c', value: 'read-only' });
    assert.equal(
      readJsonLineLog(log)
        .filter((l: any) => l.msg?.method === 'session/set_mode')
        .at(-1)?.msg?.params?.modeId,
      'plan',
    );
    assert.deepEqual(states, [{ permission: 'full-access' }, { permission: 'read-only' }]);
    // a word that is not an anchor is passed to the agent as it is, and never written into the lane as a permission
    await sessions.chatRuntime.setMode({ chatId: 'acp:opencode:c', value: 'plan' });
    assert.equal(
      readJsonLineLog(log)
        .filter((l: any) => l.msg?.method === 'session/set_mode')
        .at(-1)?.msg?.params?.modeId,
      'plan',
    );
    assert.deepEqual(states, [{ permission: 'full-access' }, { permission: 'read-only' }]);
    // the session is open already, so the prompt runs under the mode the pick set (the fake agent refuses an unknown mode)
    const sent = await sessions.chatRuntime.send({ key: 'acp:opencode:c', text: 'hello' });
    assert.equal(sent.action, 'started');
    // `started` is said when the prompt goes out: the agent's own log line for it follows
    await waitFor(
      () => readJsonLineLog(log).some((l: any) => l.msg?.method === 'session/prompt'),
      'the first message to run in the opened session',
    );
    // the agent's own mode picker (feature `acpModes`) moves the permission menu with it when the mode is one the menu names
    await sessions.chatRuntime.setAcpMode({ chatId: 'acp:opencode:c', modeId: 'mopilot-ask' });
    assert.deepEqual(states.at(-1), { permission: 'default' });
    await sessions.chatRuntime.setAcpMode({ chatId: 'acp:opencode:c', modeId: 'build' });
    assert.deepEqual(states.at(-1), { permission: null }, 'a mode the menu has no word for leaves no old pick shown');
    // a pick on a chat with no folder yet opens its session in the Host's own folder
    await sessions.chatRuntime.setMode({ chatId: 'acp:opencode:d', value: 'default', open: true });
    assert.equal(
      readJsonLineLog(log)
        .filter((l: any) => l.msg?.method === 'session/set_mode')
        .at(-1)?.msg?.params?.modeId,
      'mopilot-ask',
    );
  } finally {
    sessions.close();
    runtime.close();
    // close() returns with the Host's records still queued and the agents still exiting; both write under `base`, which is removed next
    await runtime.drain();
    const pids: number[] = [...new Set<number>(readJsonLineLog(log).map((l: any) => l.pid))];
    await waitFor(() => !pids.some(alive), 'the stopped agents to exit');
  }
});
