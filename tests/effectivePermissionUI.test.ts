// Permission controls and warnings follow native restrictions before saved settings, without borrowing a pending switch's source state.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, click } from './support/composer-kit.ts';
import { act } from 'react';
import { mountComposer, reset, setSessionState, store } from './support/composer-setup.ts';

beforeEach(() => reset());

test('Codex records Full access immediately and displays it when the turn ends without another send', async () => {
  setSessionState('t1', { turn: 'running', permission: 'default' });
  const m = await mountComposer({ threadId: 't1' });
  try {
    const chip = () => $('[aria-label="Change permissions"]');
    await click(chip());
    await click($('.perm-item.full-access'));
    assert.equal(chip().textContent, 'Ask for approval');
    await click(chip());
    assert.equal($('.perm-item.full-access').getAttribute('aria-checked'), 'true');
    assert.match($('.perm-menu').textContent!, /current turn keeps Ask for approval/i);
    await act(() => setSessionState('t1', { turn: 'idle' }));
    assert.equal(chip().textContent, 'Full access');
  } finally {
    await m.unmount();
  }
});

test('Codex collaboration Plan mode keeps the native sandbox permission, and saved choices wait for acknowledgment', async () => {
  store.set({ chatConfig: { t1: { permission: 'full-access' } } });
  setSessionState('t1', { plan: true, turn: 'running', permission: 'default' });
  const m = await mountComposer({ threadId: 't1' });
  try {
    assert.equal($('[aria-label="Change permissions"]').textContent, 'Ask for approval');
    await click($('[aria-label="Change permissions"]'));
    assert.match($('.perm-menu').textContent!, /The current turn keeps Ask for approval\. Later turns use Full access/);
    await click($('.perm-item.full-access'));
    assert.equal($('[aria-label="Change permissions"]').textContent, 'Ask for approval');
    await act(() => setSessionState('t1', { plan: true, permission: 'full-access' }));
    assert.equal($('[aria-label="Change permissions"]').textContent, 'Full access');
    assert.ok($('.fa-banner'));
  } finally {
    await m.unmount();
  }
});

test('Codex reports the active sandbox while a turn is blocked or runs elsewhere, but not between goal turns', async () => {
  store.set({ chatConfig: { t1: { permission: 'full-access' } } });
  setSessionState('t1', { turn: 'idle', runningElsewhere: true, permission: 'default' });
  const m = await mountComposer({ threadId: 't1' });
  try {
    const label = () => $('[aria-label="Change permissions"]').textContent;
    assert.equal(label(), 'Ask for approval');
    await act(() => setSessionState('t1', { turn: 'awaitingUser', runningElsewhere: false }));
    assert.equal(label(), 'Ask for approval');
    await act(() => setSessionState('t1', { turn: 'idle', goal: { objective: 'Continue later', status: 'active' } }));
    assert.equal(label(), 'Full access');
  } finally {
    await m.unmount();
  }
});

test('Codex: the button keeps the pick while the message that takes it is still starting', async () => {
  store.set({ chatConfig: { t1: { permission: 'full-access' } } });
  setSessionState('t1', { turn: 'running', activeTurn: { id: 'pending-m1', human: true }, permission: 'default' });
  const m = await mountComposer({ threadId: 't1' });
  try {
    assert.equal($('[aria-label="Change permissions"]').textContent, 'Full access');
    // the harness has named the turn, which another message started in the earlier mode
    await act(() => setSessionState('t1', { activeTurn: { id: 'turn-1', human: true } }));
    assert.equal($('[aria-label="Change permissions"]').textContent, 'Ask for approval');
  } finally {
    await m.unmount();
  }
});

test('a saved linked plan is described as next-message intent until native permission confirms it', async () => {
  store.set({ chatConfig: { t1: { permission: 'plan' } } });
  setSessionState('t1', { permission: 'default' });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await click($('[aria-label="Change permissions"]'));
    assert.match($('.perm-menu').textContent!, /Plan mode applies to your next message/);
  } finally {
    await m.unmount();
  }
});

for (const harness of ['codex', 'claude']) {
  test(`${harness}: native Plan mode overrides Full access and clears after the native mode changes`, async () => {
    store.set({ harnessOf: { t1: harness }, chatConfig: { t1: { permission: 'full-access' } } });
    setSessionState('t1', { permission: 'plan' });
    const m = await mountComposer({ threadId: 't1' });
    try {
      assert.equal($('[aria-label="Change permissions"]').textContent, 'Plan mode');
      assert.equal($('.fa-banner'), null);
      await click($('[aria-label="Change permissions"]'));
      assert.match($('.perm-menu').textContent!, /after Plan mode ends/);
      await click($('.perm-item.full-access'));
      assert.equal($('[aria-label="Change permissions"]').textContent, 'Plan mode', 'a saved choice is not a native acknowledgment');
      await act(() => setSessionState('t1', { permission: 'bypassPermissions', plan: false }));
      await m.rerender();
      assert.equal($('[aria-label="Change permissions"]').textContent, 'Full access');
      assert.ok($('.fa-banner'));
    } finally {
      await m.unmount();
    }
  });

  test(`${harness}: active read-only mode survives a desired permission change and another chat's mode`, async () => {
    store.set({ harnessOf: { t1: harness }, chatConfig: { t1: { permission: 'full-access' } } });
    setSessionState('t1', { turn: 'running', permission: 'read-only' });
    setSessionState('other', { permission: 'full-access' });
    const m = await mountComposer({ threadId: 't1' });
    try {
      assert.equal($('[aria-label="Change permissions"]').textContent, 'Read-only');
      assert.equal($('.fa-banner'), null);
      await act(() => setSessionState('t1', { pendingSwitch: { harness: harness === 'claude' ? 'codex' : 'claude' } }));
      await m.rerender();
      assert.equal($('[aria-label="Change permissions"]').textContent, 'Full access');
    } finally {
      await m.unmount();
    }
  });
}
