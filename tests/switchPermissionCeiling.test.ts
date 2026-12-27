// A switch never puts the new session above the machine's permission ceiling, even when the owner lowered it after the switch was held (#6083).
// Real policy (host/src/policy.mjs) and the real carry step (electron/session/switchPermission.cjs) against a stub ACP host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createPolicy } from '../host/src/policy.mjs';
import { createHostSwitcher } from '../host/src/hostSwitch.mjs';
import { DEFAULT_POLICY } from '../shared/host/policy.mjs';
import { cappedNote } from '../shared/permissionCarry.mjs';
import { setup } from './support/acp-switch-world.ts';

const require = createRequire(import.meta.url);
const { carried, overCeiling } = require('../electron/session/switchPermission.cjs');
const { SwitchRunner } = require('../electron/session/switch.cjs');

// opencode's rows: plan is its read-only one
const MODES = {
  currentModeId: 'mopilot-ask',
  availableModes: ['plan', 'build', 'mopilot-ask', 'mopilot-full'].map((id) => ({ id, name: id })),
};
const NO_READ_ONLY = { currentModeId: 'mopilot-ask', availableModes: ['mopilot-ask', 'mopilot-full'].map((id) => ({ id, name: id })) };
const modeOf = (s: any) => s.host.chats.get(s.controller.ref('chat').key).state.modes.currentModeId;
const toasts = (s: any) => s.events.filter((e: any) => e.kind === 'toast').map((e: any) => e.text);
const policyAt = (permissionMax: string) => {
  const p = createPolicy({ dir: '/nonexistent' } as any);
  p.set({ version: DEFAULT_POLICY.version, permissionMax });
  return p;
};
const to = (s: any, harness: string) => s.runner.perform('chat', { harness, model: '', mode: 'auto' });

test('a held switch to an ACP agent settles under the ceiling the owner set after the hold, not the chat Full access row', async (t) => {
  const policy = policyAt('full-access');
  const s = setup(t, { modes: MODES, livePermission: 'full-access', ceiling: policy.ceiling });
  await to(s, 'claude');
  policy.set({ version: DEFAULT_POLICY.version, permissionMax: 'read-only' });
  assert.equal((await to(s, 'acp:opencode')).ready, true);
  assert.equal(modeOf(s), 'plan');
  assert.deepEqual(toasts(s), [cappedNote('full-access', 'read-only')]);
  assert.equal(cappedNote('full-access', 'read-only'), "Full access is above this machine's limit; using Read-only");
});

test('a target with no mode within the ceiling is refused, and the chat stays on its agent with the choice kept', async (t) => {
  const s = setup(t, { modes: NO_READ_ONLY, livePermission: 'full-access', ceiling: policyAt('read-only').ceiling });
  await to(s, 'claude');
  const done = await to(s, 'acp:opencode');
  assert.equal(done.ready, false);
  assert.match(done.error, /has no mode within this machine's limit \(Read-only\)/);
  assert.equal(s.controller.ref('chat').kind, 'claude');
  assert.match(toasts(s).join(), /has no mode within/);
});

test('a refusal names the target by its id when it has no display name, and a session with no mode control is left alone', async (t) => {
  const unnamed = setup(t, { modes: NO_READ_ONLY, unlabeled: true, ceiling: policyAt('read-only').ceiling });
  assert.match((await to(unnamed, 'acp:opencode')).error, /^opencode has no mode/);
  // no mode control: nothing says what the session may do, so it counts as Full access
  const plain = setup(t, { modes: { availableModes: [] }, ceiling: policyAt('read-only').ceiling });
  assert.equal((await to(plain, 'acp:opencode')).ready, false);
  const open = setup(t, { modes: { availableModes: [] }, ceiling: policyAt('full-access').ceiling });
  assert.equal((await to(open, 'acp:opencode')).ready, true);
});

test('a mode the agent has not anchored to a row counts as Full access under any lower ceiling', async (t) => {
  const turbo = { currentModeId: 'turbo', availableModes: [{ id: 'turbo', name: 'turbo' }] };
  const s = setup(t, { modes: turbo, ceiling: policyAt('default').ceiling });
  assert.equal((await to(s, 'acp:opencode')).ready, false);
  const anchored = setup(t, { modes: turbo, anchors: { turbo: 'ask' }, ceiling: policyAt('default').ceiling });
  assert.equal((await to(anchored, 'acp:opencode')).ready, true);
});

test('the ceiling is read again after the session started: one lowered while session/new is in flight still holds', async (t) => {
  const policy = policyAt('full-access');
  const s = setup(t, {
    modes: MODES,
    livePermission: 'full-access',
    ceiling: policy.ceiling,
    newSession: async () => {
      policy.set({ version: DEFAULT_POLICY.version, permissionMax: 'read-only' });
      return { sessionId: 'native-late', modes: MODES };
    },
  });
  await to(s, 'claude');
  assert.equal((await to(s, 'acp:opencode')).ready, true);
  assert.equal(modeOf(s), 'plan');
  // a first-tier target's saved permission is the ceiling as it is when the switch commits
  const late = setup(t, { modes: MODES, livePermission: 'full-access', ceiling: policy.ceiling });
  await to(late, 'claude');
  const carry = carried(late.runner, 'chat', { kind: 'claude', nativeId: 'x' }, 'codex');
  policy.set({ version: DEFAULT_POLICY.version, permissionMax: 'default' });
  assert.deepEqual(carry.config(), { permission: 'default' });
});

test('a switch that is refused, or fails to commit, lets go of the session it started; an earlier segment is kept', async (t) => {
  const refused = setup(t, { modes: NO_READ_ONLY, livePermission: 'full-access', ceiling: policyAt('read-only').ceiling });
  await to(refused, 'claude');
  assert.equal((await to(refused, 'acp:opencode')).ready, false);
  assert.equal(refused.host.chats.size, 0);
  const failing = setup(t, { modes: MODES, livePermission: 'full-access' });
  await to(failing, 'claude');
  failing.chats.commit = () => {
    throw new Error('disk full');
  };
  assert.equal((await to(failing, 'acp:opencode')).ready, false);
  assert.equal(failing.host.chats.size, 0);
  // back to an earlier segment's session: refused under a lowered ceiling, and the session stays
  const policy = policyAt('full-access');
  const back = setup(t, { modes: NO_READ_ONLY, livePermission: 'default', ceiling: policy.ceiling });
  await to(back, 'claude');
  assert.equal((await to(back, 'acp:opencode')).ready, true);
  await to(back, 'claude');
  policy.set({ version: DEFAULT_POLICY.version, permissionMax: 'read-only' });
  assert.equal((await to(back, 'acp:opencode')).ready, false);
  assert.equal(back.host.chats.size, 1);
});

test('a step that throws after the segment is committed leaves the session the chat now names alive', async (t) => {
  let armed = false;
  const s = setup(t, {
    modes: MODES,
    livePermission: 'full-access',
    changed: () => {
      if (armed) throw new Error('disk error');
    },
  });
  await to(s, 'claude');
  armed = true;
  await assert.rejects(to(s, 'acp:opencode'), /disk error/);
  // the chat is on the ACP session, and it is the live one (not closed under it)
  assert.equal(s.controller.ref('chat').kind, 'acp:opencode');
  assert.equal(s.host.chats.size, 1);
  assert.equal(s.host.chats.get(s.controller.ref('chat').key).state.modes.currentModeId, 'mopilot-full');
});

test('a session a continue or a restart starts is held to the ceiling and let go when it is above it', async (t) => {
  const s = setup(t, { modes: NO_READ_ONLY, ceiling: policyAt('read-only').ceiling });
  await assert.rejects(s.runner.startNative('chat', 'acp:opencode', '/repo', null, []), /has no mode within/);
  assert.equal(s.host.chats.size, 0);
  const ok = setup(t, { modes: MODES, ceiling: policyAt('full-access').ceiling });
  assert.ok(await ok.runner.startNative('chat', 'acp:opencode', '/repo', null, []));
  const claude = setup(t, { modes: MODES, ceiling: policyAt('read-only').ceiling });
  assert.ok(await claude.runner.startNative('chat', 'claude', '/repo', null, []));
});

test('a chat on no row still starts under the ceiling: a target whose own mode is above it is refused', async (t) => {
  const refused = setup(t, { modes: NO_READ_ONLY, ceiling: policyAt('read-only').ceiling });
  assert.equal((await to(refused, 'acp:opencode')).ready, false);
  const plan = { currentModeId: 'plan', availableModes: [{ id: 'plan', name: 'plan' }] };
  const ok = setup(t, { modes: plan, ceiling: policyAt('read-only').ceiling });
  assert.equal((await to(ok, 'acp:opencode')).ready, true);
});

test('a row at or under the ceiling is carried as before, and without a ceiling nothing is capped', async (t) => {
  const within = setup(t, { modes: MODES, livePermission: 'default', ceiling: policyAt('auto-review').ceiling });
  await to(within, 'claude');
  await to(within, 'acp:opencode');
  assert.equal(modeOf(within), 'mopilot-ask');
  assert.deepEqual(toasts(within), []);
  const none = setup(t, { modes: MODES, livePermission: 'full-access' });
  await to(none, 'claude');
  await to(none, 'acp:opencode');
  assert.equal(modeOf(none), 'mopilot-full');
});

test('a switch to Claude Code or Codex saves the permission under the ceiling too', async (t) => {
  const s = setup(t, { modes: MODES, livePermission: 'full-access', ceiling: policyAt('default').ceiling });
  await to(s, 'claude');
  const seg = { kind: 'claude', nativeId: 'x' };
  assert.deepEqual(carried(s.runner, 'chat', seg, 'codex').config(), { permission: 'default' });
  assert.deepEqual(carried(s.runner, 'chat', seg, 'claude').config(), { permission: 'default' });
});

test('the Host hands its ceiling to the switch runner as the machine ceiling in its prefs', () => {
  const stub: any = new Proxy({}, { get: () => () => ({}) });
  const base: any = {
    chats: stub,
    controller: () => stub,
    claude: stub,
    codex: stub,
    acpHost: stub,
    home: '/h',
    emit() {},
    settled() {},
    dropped() {},
    told() {},
    log() {},
  };
  assert.equal(createHostSwitcher(base).prefs().permissionMax, undefined);
  assert.equal(createHostSwitcher({ ...base, ceiling: () => 'default' }).prefs().permissionMax, 'default');
});

test("a Host's agents have no MoPilot tools, so a switch writes their history to the file the Host keeps", () => {
  const stub: any = new Proxy({}, { get: () => () => ({}) });
  const historyFile = { pathOf: () => '/data/handoff-history/x/history.md', write: async () => true as const };
  const runner = createHostSwitcher({
    chats: stub,
    controller: () => stub,
    claude: stub,
    codex: stub,
    acpHost: stub,
    home: '/h',
    emit() {},
    settled() {},
    dropped() {},
    told() {},
    log() {},
    historyFile,
  });
  assert.equal(runner.hasTools('claude'), false);
  assert.equal(runner.historyFile, historyFile);
  assert.equal(
    createHostSwitcher({
      chats: stub,
      controller: () => stub,
      claude: stub,
      codex: stub,
      acpHost: stub,
      home: '/h',
      emit() {},
      settled() {},
      dropped() {},
      told() {},
      log() {},
    }).historyFile,
    null,
  );
});

test('an agent the quirks do not know has no anchored mode, so its session is over any ceiling below Full access', () => {
  const prepared = { chat: { state: { modes: { currentModeId: 'x', availableModes: [{ id: 'x', name: 'x' }] } } } };
  const r = (anchors: any) => ({
    prefs: () => ({ permissionMax: 'default' }),
    acpQuirks: { describe: () => anchors, anchorOf: () => 'ask' },
  });
  assert.match(overCeiling(r(undefined), 'ghost', prepared), /^ghost has no mode within/);
  assert.match(overCeiling(r({}), 'ghost', prepared), /^ghost has no mode within/);
  assert.equal(overCeiling(r({ anchors: { x: 'ask' } }), 'ghost', prepared), null);
});

test('a Host tells the divider of a settled switch with its receipt, and of a restart, which has none, without one', async () => {
  const stub: any = new Proxy({}, { get: () => () => ({ kind: 'claude' }) });
  const told: any[] = [];
  const original = SwitchRunner.prototype.perform;
  try {
    // the Host binds the runner's perform when it is made, so the stand-in goes in first
    const receipt = { mode: 'auto', turns: 1 };
    SwitchRunner.prototype.perform = async (_c: string, ps: any) => ({
      ready: true,
      note: { text: ps.name, ...(ps.receipt ? { receipt } : {}) },
    });
    const runner = createHostSwitcher({
      chats: stub,
      controller: () => stub,
      claude: stub,
      codex: stub,
      acpHost: stub,
      home: '/h',
      emit() {},
      settled() {},
      dropped() {},
      told: (_chatId: string, item: any) => told.push(item),
      log() {},
    });
    await runner.perform('c', { harness: 'codex', name: 'with', receipt: true });
    await runner.perform('c', { harness: 'codex', name: 'restart' });
  } finally {
    SwitchRunner.prototype.perform = original;
  }
  assert.deepEqual(
    told.map((i) => [i.text, 'receipt' in i]),
    [
      ['with', true],
      ['restart', false],
    ],
  );
});
