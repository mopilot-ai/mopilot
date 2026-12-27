// useRemoteControlRow (src/session/useRemoteControlRow.ts): the switch a chat shows and what pressing it does, by the chat's harness:
// Claude Code's session link (a turn first), Codex's whole-computer link (asked first), MoPilot's relay for a basic chat (also
// asked first), and a harness without one says why. The last capability answer stands while the next one is read.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import { mount } from './support/composer-kit.ts';
import { fakeStore } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore({ runtime: { t1: { turns: [{}] } } });
const navigations: unknown[] = [];
stubStore({ ...store.exports, navigate: (route: unknown) => void navigations.push(route) });
let session: any = {};
let caps: any = {};
let codexView: any = null;
let relayView: any = null;
const claudeSets: [string, boolean][] = [];
const codexSets: boolean[] = [];
const codexActive: boolean[] = [];
const relaySets: boolean[] = [];
const relayActive: boolean[] = [];
const setCodex = async (on: boolean) => void codexSets.push(on);
const setRelay = async (on: boolean) => void relaySets.push(on);
mock.module('../src/store/session/useSession.ts', {
  namedExports: {
    flushSessionPatches: () => {},
    useSession: () => session,
    useSessionField: (id: any, pick: any) => pick(((() => session) as (id: any) => any)(id)),
  },
});
mock.module('../src/store/session/useCaps.ts', { namedExports: { useChatCaps: () => caps } });
mock.module('../src/session/harness/claude/remoteControl.ts', {
  namedExports: { setRemoteControl: async (id: string, on: boolean) => void claudeSets.push([id, on]) },
});
mock.module('../src/session/harness/codexRemoteControl.ts', {
  namedExports: { setCodexRemoteControl: setCodex, useCodexRemoteControl: (active: boolean) => (codexActive.push(active), codexView) },
});
mock.module('../src/session/harness/relayRemoteControl.ts', {
  namedExports: { setRelayRemoteControl: setRelay, useRelayRemoteControl: (active: boolean) => (relayActive.push(active), relayView) },
});
const { useRemoteControlRow } = await import('../src/session/useRemoteControlRow.ts');

const loaded = (kind: string, why?: object, engine?: string) => ({
  loaded: true,
  kind,
  caps: { remoteControl: { state: engine ? 'sage' : why ? 'none' : 'native', why, engine } },
});
const notLoaded = {
  loaded: false,
  kind: 'codex',
  caps: { remoteControl: { state: 'absent', why: { layer: 'harness', code: 'harness.undeclared' } } },
};
let row: any;
const Probe = ({ id }: { id: string }) => ((row = useRemoteControlRow(id)), null);
beforeEach(() => {
  store.set({ runtime: { t1: { turns: [{}] }, t2: { turns: [{}] } } });
  session = { remoteControl: null };
  codexView = null;
  relayView = null;
  claudeSets.length = 0;
  codexSets.length = 0;
  codexActive.length = 0;
  relaySets.length = 0;
  relayActive.length = 0;
});

test("a chat whose harness can't link gets the reason from its capability, and presses nothing", async () => {
  caps = loaded('terminal', { layer: 'harness', code: 'harness.noRemoteControl' });
  const m = await mount(h(Probe, { id: 't1' }));
  assert.equal(row.visible, false);
  assert.equal(row.disabled, true);
  assert.match(row.note, /Not available for this chat/);
  assert.equal(row.confirmOn, false);
  assert.equal(codexActive.at(-1), false);
  assert.equal(relayActive.at(-1), false);
  await m.unmount();
});

test("a Claude chat shows its session's link, has to have run a turn, and presses its own session", async () => {
  session = { remoteControl: { state: 'on', url: 'https://claude.ai/code/s', error: null, wanted: true } };
  caps = loaded('claude');
  const m = await mount(h(Probe, { id: 't1' }));
  assert.equal(row.note, 'Linked to claude.ai');
  assert.equal(row.url, 'https://claude.ai/code/s');
  assert.equal(row.confirmOn, false);
  assert.equal(row.manage, undefined);
  row.set(false);
  assert.deepEqual(claudeSets, [['t1', false]]);
  assert.equal(codexActive.at(-1), false);
  await act(async () => store.set({ runtime: { t1: { turns: [] } } }));
  assert.equal(row.note, 'Send a message first');
  await act(async () => store.set({ runtime: {} }));
  assert.equal(row.disabled, true);
  await m.unmount();
});

test("a Codex chat shows the computer's link, needs no turn, asks before turning it on, and presses Codex", async () => {
  caps = loaded('codex');
  store.set({ runtime: { t1: { turns: [] } } });
  codexView = { status: 'connected', environmentId: 'env1', error: null };
  const m = await mount(h(Probe, { id: 't1' }));
  assert.deepEqual(
    { on: row.on, disabled: row.disabled, note: row.note },
    { on: true, disabled: false, note: 'Connected · this computer' },
  );
  assert.equal(row.confirmOn, true);
  assert.equal(row.visible, true);
  assert.equal(codexActive.at(-1), true);
  row.set(true);
  assert.deepEqual(codexSets, [true]);
  assert.deepEqual(claudeSets, []);
  // its devices are managed on Codex's own settings page
  row.manage();
  assert.deepEqual(navigations, [{ name: 'settings', section: 'codex', tab: 'advanced' }]);
  // a Codex login that is not a ChatGPT one cannot
  caps = loaded('codex', { layer: 'account', code: 'account.remoteControlNeedsChatGPT' });
  await m.render(h(Probe, { id: 't1' }));
  assert.equal(row.disabled, true);
  assert.equal(row.visible, true, 'the switch can explain how to recover a supported capability');
  assert.match(row.note, /signed-in ChatGPT account/);
  await m.unmount();
});

test("an ACP chat is reached through MoPilot's relay: the switch is the computer's, is drawn once main answers, and asks first", async () => {
  relayView = {
    visible: true,
    signedIn: true,
    account: 'person@example.com',
    enabled: true,
    consentWarning: false,
    running: true,
    refusal: null,
    locked: false,
    pairing: null,
    devices: [
      {
        id: 'd',
        pairId: 'p',
        name: 'Phone',
        lastSeenAt: null,
        pairedAt: 0,
        online: true,
        connected: true,
        mirrors: false,
        retired: false,
        frames: null,
      },
    ],
  };
  caps = loaded('acp:kimi', undefined, 'remoteControl');
  const m = await mount(h(Probe, { id: 't1' }));
  assert.equal(row.visible, true);
  assert.deepEqual(
    { on: row.on, disabled: row.disabled, note: row.note },
    {
      on: true,
      disabled: false,
      note: 'Your phone can reach this chat · this computer',
    },
  );
  assert.equal(row.confirmOn, true);
  assert.equal(relayActive.at(-1), true);
  assert.equal(codexActive.at(-1), false, "Codex's own link is not read for an ACP chat");
  row.set(true);
  assert.deepEqual(relaySets, [true]);
  row.manage();
  assert.deepEqual(navigations.at(-1), { name: 'settings', section: 'connections' });
  // nothing is drawn before main answers, and a Mac without Mobile Remote keeps no switch
  relayView = null;
  await m.render(h(Probe, { id: 't1' }));
  assert.equal(row.visible, false);
  relayView = { visible: false };
  await m.render(h(Probe, { id: 't1' }));
  assert.equal(row.visible, false);
  await m.unmount();
});

test('a basic chat whose relay capability is turned off says why and presses nothing', async () => {
  caps = loaded('acp:kimi', { layer: 'flag', code: 'flag.killed' });
  const m = await mount(h(Probe, { id: 't1' }));
  assert.equal(row.visible, true);
  assert.equal(row.disabled, true);
  assert.match(row.note, /turned off for now/);
  assert.equal(row.confirmOn, false);
  assert.equal(codexActive.at(-1), false, "Codex's link is never shown for a basic chat");
  assert.equal(relayActive.at(-1), true, 'the relay is the link a basic chat is offered, even when a switch turned it off');
  row.set(true);
  assert.deepEqual(relaySets, []);
  await m.unmount();
});

test('while capabilities are read again the last answer stands; before any, the switch is inert and silent; another chat never inherits it', async () => {
  caps = notLoaded;
  const m = await mount(h(Probe, { id: 't1' }));
  assert.deepEqual(
    { on: row.on, disabled: row.disabled, note: row.note, url: row.url },
    { on: false, disabled: true, note: null, url: null },
  );
  assert.equal(codexActive.at(-1), false);
  caps = loaded('claude');
  await m.render(h(Probe, { id: 't1' }));
  assert.equal(row.disabled, false);
  caps = notLoaded;
  await m.render(h(Probe, { id: 't1' }));
  assert.equal(row.disabled, false);
  assert.equal(codexActive.at(-1), false);
  await m.render(h(Probe, { id: 't2' }));
  assert.equal(row.disabled, true);
  assert.equal(row.note, null);
  assert.equal(row.set(true), undefined);
  assert.equal(row.confirmOn, false);
  await m.unmount();
});

test('signed out of MoPilot, a basic chat draws no Remote Control switch: there is nothing for it to do', async () => {
  caps = loaded('acp:opencode', undefined, 'remoteControl');
  relayView = { visible: true, signedIn: false, locked: false, enabled: false, devices: [] };
  const view = await mount(h(Probe, { id: 't1' }));
  assert.equal(row.visible, false);
  await view.unmount();
});
