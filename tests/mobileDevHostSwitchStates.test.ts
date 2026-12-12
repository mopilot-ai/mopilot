// The dev host's agent switch as a phone sees it: the held and settling states the Mac publishes to followers (electron/session/controllerSwitch.cjs), and the optional ACP agent a chat can move to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeApp } from '../scripts/mobile-dev-host/fakeApp.mjs';
import { FAKE_ACP, switchEnv } from '../scripts/mobile-dev-host/fakeSwitch.mjs';

const CHAT = 'dev-seed-readme';

function stand(more: { acp?: boolean; settleMs?: number } = {}) {
  const patches: any[] = [];
  const slept: number[] = [];
  let release = () => undefined as void;
  const app = createFakeApp({
    repo: '/repo',
    log: () => undefined,
    now: () => 5_000_000,
    sleep: (ms: number) => {
      slept.push(ms);
      return ms === more.settleMs ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
    },
    status: async () => '',
    ...more,
  });
  app.bind({
    attached: true,
    onFeedEvent: () => undefined,
    onSessionPatch: (p: any) => {
      const change = p.patch ?? p;
      if ('pendingSwitch' in change || 'switching' in change) patches.push(change);
    },
  });
  return { app, patches, slept, release: () => release() };
}
const moved = (patches: any[]) => patches.map((p) => ({ pendingSwitch: p.pendingSwitch, switching: p.switching }));

test('a switch is published as held, then as settling while its message is carried, then as done', async () => {
  const { app, patches, release } = stand({ settleMs: 70 });
  await app.ops.switchHarness({ chatId: CHAT, harness: 'codex' });
  assert.deepEqual(moved(patches), [{ pendingSwitch: { harness: 'codex' }, switching: undefined }]);
  const sent = app.ops.send({ chatId: CHAT, text: 'go' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(moved(patches).at(-1), { pendingSwitch: null, switching: { harness: 'codex' } });
  const during = await app.ops.options({ chatId: CHAT });
  assert.deepEqual(
    [during.harnessId, during.switching],
    ['claude', false],
    'mid-move the menus name the agent being left, as the Mac’s do',
  );
  release();
  await sent;
  assert.deepEqual(moved(patches).at(-1), { pendingSwitch: undefined, switching: null });
  assert.equal((await app.ops.options({ chatId: CHAT })).harnessId, 'codex');
});

test('calling a switch off publishes that nothing is held; a move without a delay settles at once', async () => {
  const { app, patches, slept } = stand();
  await app.ops.switchHarness({ chatId: CHAT, harness: 'codex' });
  await app.ops.switchHarness({ chatId: CHAT, harness: 'claude' });
  assert.deepEqual(moved(patches).at(-1), { pendingSwitch: null, switching: undefined });
  await app.ops.switchHarness({ chatId: CHAT, harness: 'codex' });
  await app.ops.send({ chatId: CHAT, text: 'go' });
  assert.equal((await app.ops.options({ chatId: CHAT })).harnessId, 'codex');
  assert.equal(slept.includes(0), false);
});

test('the ACP agent is offered only when asked for, with menus of its own, and a chat moves to it and back', async () => {
  const plain = stand().app;
  assert.equal(
    (await plain.ops.harnesses()).some((h: any) => h.id === FAKE_ACP.id),
    false,
  );
  assert.equal(
    (await plain.ops.harnessStates()).some((h: any) => h.id === FAKE_ACP.id),
    false,
  );
  assert.equal((await plain.ops.options({ harness: FAKE_ACP.id })).model, 'dev-fast');

  const { app } = stand({ acp: true });
  assert.deepEqual((await app.ops.harnesses()).at(-1), FAKE_ACP);
  const state = (await app.ops.harnessStates()).at(-1);
  assert.deepEqual([state.id, state.kind, state.state, state.canSwitch], [FAKE_ACP.id, 'acp', 'ready', true]);
  await app.ops.switchHarness({ chatId: CHAT, harness: FAKE_ACP.id });
  const held = await app.ops.options({ chatId: CHAT });
  assert.deepEqual([held.harnessId, held.harness, held.switching, held.model], [FAKE_ACP.id, 'Fake ACP', true, 'fake-acp-model']);
  await app.ops.send({ chatId: CHAT, text: 'go' });
  assert.equal((await app.ops.options({ chatId: CHAT })).harness, 'Fake ACP');
  await app.ops.switchHarness({ chatId: CHAT, harness: 'claude' });
  assert.equal((await app.ops.options({ chatId: CHAT })).model, 'dev-fast');
});

test('the environment names the pace, the refusal and the ACP agent; nothing set changes nothing', () => {
  assert.deepEqual(switchEnv({}), { latency: 0, refuseSwitch: '', acp: false, settleMs: 0 });
  const set = {
    MOPILOT_DEV_HOST_LATENCY_MS: '40',
    MOPILOT_DEV_HOST_REFUSE_SWITCH: 'no',
    MOPILOT_DEV_HOST_ACP: '1',
    MOPILOT_DEV_HOST_SETTLE_MS: '9',
  };
  assert.deepEqual(switchEnv(set), { latency: 40, refuseSwitch: 'no', acp: true, settleMs: 9 });
});
