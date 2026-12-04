// The Host's modes and settings calls against a real ACP agent process (the fake agent with a modes/config profile): the agent really receives session/set_mode and session/set_config_option, the lane tells what it now advertises, and a refusal comes from the agent's own list.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createAcpRuntime } from '../host/src/acp.mjs';
// @ts-ignore: plain ESM without declarations
import { createAcpControls } from '../host/src/chatAcpControls.mjs';
// @ts-ignore: plain ESM without declarations
import { createAcpLane } from '../host/src/chatAcpState.mjs';
import { createPaths } from '../host/src/paths.mjs';
import { waitFor } from './support/waitFor.ts';

const controlsOf = (o: { acpHost: unknown; isAcp: (chatId: string) => boolean; ceiling?: () => string }) =>
  createAcpControls({
    refOf: (chatId: string) => ({ kind: 'acp:fake', key: chatId }),
    noteMode: () => undefined,
    publish: () => undefined,
    dataDir: os.tmpdir(),
    ...o,
  });

const AGENT = path.join(import.meta.dirname, 'fixtures/fake-acp-agent.mjs');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-acp-modes-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));

const PROFILE = {
  modes: {
    currentModeId: 'ask',
    availableModes: [
      { id: 'ask', name: 'Ask' },
      { id: 'plan', name: 'Plan' },
    ],
  },
  configOptions: [
    {
      id: 'effort',
      name: 'Effort',
      category: 'thought_level',
      type: 'select',
      currentValue: 'low',
      options: [
        { value: 'low', name: 'Low' },
        { value: 'high', name: 'High' },
      ],
    },
  ],
};

test('a chat on a real ACP agent: the mode and setting reach the agent, and the lane says what it advertises now', async () => {
  const dir = fs.mkdtempSync(path.join(base, 'd-'));
  const log = path.join(dir, 'agent.log');
  fs.writeFileSync(
    path.join(dir, 'harnesses.json'),
    JSON.stringify({
      fake: {
        label: 'Fake',
        bin: process.execPath,
        args: [AGENT],
        env: { FAKE_ACP_STATE: path.join(dir, 's'), FAKE_ACP_LOG: log, FAKE_ACP_PROFILE: JSON.stringify(PROFILE) },
      },
    }),
  );
  const runtime = createAcpRuntime({ paths: createPaths({ dataDir: dir, env: {} }), env: {} });
  const lane = createAcpLane();
  const patches: any[] = [];
  runtime.host.on('event', (e: any) => {
    const p = lane.read(e);
    if (p) patches.push(p.patch.acp);
  });
  const key = 'acp:fake:modes-1';
  try {
    const { turnId } = await runtime.send({ key, text: 'hello', cwd: dir });
    await waitFor(() => runtime.turn(turnId)?.state !== 'running', 'the first turn to end');
    assert.equal(patches[0].modes.currentModeId, 'ask', 'the session said what the agent has');
    assert.equal(patches[0].configOptions[0].currentValue, 'low');
    const controls = controlsOf({ acpHost: runtime.host, isAcp: () => true });
    await controls.setMode({ chatId: key, modeId: 'plan' });
    await controls.setConfig({ chatId: key, configId: 'effort', value: 'high' });
    assert.equal(patches.at(-1).modes.currentModeId, 'plan');
    assert.equal(patches.at(-1).configOptions[0].currentValue, 'high');
    await assert.rejects(controls.setMode({ chatId: key, modeId: 'yolo' }), (e: any) => e.code === 'mode_unavailable');
    await assert.rejects(controls.setConfig({ chatId: key, configId: 'effort', value: 'max' }), (e: any) => e.code === 'mode_unavailable');
    const methods = fs
      .readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .map((m) => m.method ?? m.msg?.method)
      .filter((m) => /^session\/set_/.test(m));
    assert.deepEqual(methods, ['session/set_mode', 'session/set_config_option']);
  } finally {
    runtime.close?.();
  }
});
