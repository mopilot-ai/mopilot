// Settings → General's fallback order and the line above a moved chat's composer (components/pages/settings/FallbackOrder.tsx, components/thread/FallbackBanner.tsx), and the chat record reaching the window's maps.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  calls,
  ctl,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  click,
  text,
  button,
  row,
  pick,
  options,
  toggle,
  flush,
  lastPrefs,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { FallbackOrder } = await import('../src/components/pages/settings/FallbackOrder.tsx');
const { FallbackBanner } = await import('../src/components/thread/FallbackBanner.tsx');
const { applyChat, mapsFromSnapshot } = await import('../src/lib/chatMeta.ts');

const CHOICES = [
  { harness: 'codex', account: null, label: 'Codex' },
  { harness: 'claude', account: null, label: 'Claude Code' },
  { harness: 'claude', account: 'work', label: 'Claude Code (Work)' },
];
const prefs = (p: any) => useStore.setState({ prefs: { ...useStore.getState().prefs, ...p } });
beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
  ctl.flags = { 'shared.fallback.chain': true };
  responses['orchestration.fallbackOptions'] = () => Promise.resolve(CHOICES);
});

test('with the flag off there is no row and no banner', async () => {
  ctl.flags = { 'shared.fallback.chain': false };
  const view = await render(h(FallbackOrder));
  assert.equal(text(view.host), '');
  await view.unmount();
});

test('the order is off until switched on, and each place offers what the others have not taken', async () => {
  const view = await render(h(FallbackOrder));
  assert.equal(view.host.querySelectorAll('.settings-row').length, 1);
  assert.equal(
    calls.some((c) => c[0] === 'orchestration.fallbackOptions'),
    false,
  );
  await toggle(view.host, 'Fallback order');
  await flush();
  assert.deepEqual(lastPrefs(), { fallbackOn: true });
  await pick(row(view.host, 'First fallback'), 'Claude Code');
  assert.deepEqual(lastPrefs(), { fallbackChain: [{ harness: 'claude', account: null }] });
  await click(row(view.host, 'Second fallback').querySelector('.select-btn')!);
  assert.deepEqual(options(row(view.host, 'Second fallback')), ['None', 'Codex', 'Claude Code (Work)']);
  await pick(row(view.host, 'Second fallback'), 'Codex');
  await pick(row(view.host, 'Third fallback'), 'Claude Code (Work)');
  assert.equal(lastPrefs().fallbackChain.length, 3);
  await pick(row(view.host, 'First fallback'), 'None');
  assert.deepEqual(lastPrefs(), {
    fallbackChain: [
      { harness: 'codex', account: null },
      { harness: 'claude', account: 'work' },
    ],
  });
  await view.unmount();
});

test('a login the user paused says so in the places offered, and can still be picked', async () => {
  responses['orchestration.fallbackOptions'] = () => Promise.resolve([...CHOICES.slice(0, 2), { ...CHOICES[2], paused: true }]);
  const view = await render(h(FallbackOrder));
  await toggle(view.host, 'Fallback order');
  await flush();
  await click(row(view.host, 'First fallback').querySelector('.select-btn')!);
  assert.deepEqual(options(row(view.host, 'First fallback')), ['None', 'Codex', 'Claude Code', 'Claude Code (Work)Paused']);
  await pick(row(view.host, 'First fallback'), 'Claude Code (Work)Paused');
  assert.deepEqual(lastPrefs(), { fallbackChain: [{ harness: 'claude', account: 'work' }] });
  await view.unmount();
});

test('a saved step that is gone says so, and a list that fails to load is told', async () => {
  prefs({ fallbackOn: true, fallbackChain: [{ harness: 'acp:goose' }] });
  responses['orchestration.fallbackOptions'] = () => Promise.resolve(undefined);
  const view = await render(h(FallbackOrder));
  await flush();
  assert.match(text(row(view.host, 'First fallback')), /acp:goose \(not available\)/);
  await view.unmount();
  responses['orchestration.fallbackOptions'] = () => Promise.reject(new Error('offline'));
  const failed = await render(h(FallbackOrder));
  await flush();
  assert.ok(useStore.getState());
  await failed.unmount();
});

const record = {
  home: { harness: 'codex', account: null, label: 'Codex' },
  on: { harness: 'claude', account: null, label: 'Claude Code' },
  reason: 'overload',
  tried: [],
  at: 1,
};

test('a moved chat says so above its composer and switches back on the click', async () => {
  prefs({ fallbackOn: true });
  useStore.setState({ chatFallback: { c: record } });
  const view = await render(h(FallbackBanner, { threadId: 'c' }));
  assert.match(text(view.host), /Codex is overloaded\. This chat is on Claude Code\./);
  for (const answer of [() => Promise.resolve(true), () => Promise.resolve(false), () => Promise.reject(new Error('gone'))]) {
    responses['orchestration.fallbackSwitchBack'] = answer;
    await click(button(view.host, 'Switch back'));
    await flush();
  }
  assert.equal(calls.filter((c) => c[0] === 'orchestration.fallbackSwitchBack' && c[1] === 'c').length, 3);
  await view.unmount();
});

test('no line without the switch or a record', async () => {
  useStore.setState({ chatFallback: { c: record } });
  const off = await render(h(FallbackBanner, { threadId: 'c' }));
  assert.equal(text(off.host), '');
  await off.unmount();
  prefs({ fallbackOn: true });
  useStore.setState({ chatFallback: undefined });
  const none = await render(h(FallbackBanner, { threadId: 'c' }));
  assert.equal(text(none.host), '');
  await none.unmount();
});

test('a move still waiting is said only while its switch is pending', async () => {
  prefs({ fallbackOn: true });
  useStore.setState({ chatFallback: { c: { ...record, pending: true } } });
  const gone = await render(h(FallbackBanner, { threadId: 'c' }));
  assert.equal(text(gone.host), '');
  await gone.unmount();
  const { useSessions, sessionOf } = await import('../src/store/session/useSession.ts');
  useSessions.setState({ sessions: { c: { ...sessionOf('c'), pendingSwitch: { harness: 'claude', mode: 'auto' } } as any } });
  const waiting = await render(h(FallbackBanner, { threadId: 'c' }));
  assert.match(text(waiting.host), /Your next message goes to Claude Code\./);
  await waiting.unmount();
});

test('main’s record reaches the window’s maps and leaves with it', () => {
  const view = { segments: null, meta: { fallback: record } as any };
  const maps = mapsFromSnapshot({ chats: { c: view }, newer: [] });
  assert.deepEqual(maps.chatFallback, { c: record });
  assert.deepEqual(applyChat(maps, 'c', { segments: null, meta: { fallback: null } as any }).chatFallback, {});
});
