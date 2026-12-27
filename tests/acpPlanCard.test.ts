// A basic harness in its own plan mode ends a turn in the plan card with Approve plan: it leaves plan mode for the mode that asks, then says to go ahead.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { waitFor } from './support/waitFor.ts';
import { mockStore, autoMock, render, resetStore, moduleCalls, impl, settle, callsTo, key, stubComponent } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/thread/PlanCard.tsx', 'plancard', {
  PlanCard: ({ children }: any) => h('div', { className: 'plan-stub' }, children),
});
autoMock('src/components/thread/ReviewCard.tsx', 'review', { ReviewCard: stubComponent('ReviewCard') });
autoMock('src/components/thread/EditedFilesCard.tsx', 'edited', { EditedFilesCard: stubComponent('EditedFilesCard') });
autoMock('src/session/harness/acp.ts', 'acp');
const { useSessions } = await import('../src/store/session/useSession.ts');
const { EMPTY_SESSION } = await import('../src/store/session/sessionState.ts');
const { TurnCardView, GO_AHEAD } = await import('../src/components/thread/view/TurnCards.tsx');

const T = 'acp:plan:t1';
const card = { kind: 'plan', item: { id: 'p', type: 'plan', text: 'Do it', fromMessage: true } } as any;
const modes = (current: string) => ({
  modes: { currentModeId: current, availableModes: [{ id: 'plan' }, { id: 'ask' }] },
  anchors: { plan: 'readOnly', ask: 'ask' },
});
const show = (acp: unknown, canImplement = true) => {
  useSessions.setState({ sessions: { [T]: { ...EMPTY_SESSION, rev: 1, acp } as any } });
  return render(h(TurnCardView, { card, cwd: '/r', threadId: T, turnId: 't', canImplement, running: false }));
};
const approve = (v: any) => v.$$('button').find((b: HTMLElement) => b.textContent?.startsWith('Approve plan'));
/** Wait for what the click's promise chain does (an assertion that keeps failing until it holds). */
const until = (ok: () => boolean) => waitFor(ok, 'the click’s promise chain to finish');

beforeEach(() => {
  resetStore();
  moduleCalls.length = 0;
  for (const k of Object.keys(impl)) delete impl[k];
  impl['acp:setAcpMode'] = async () => true;
  impl['acp:setAcpConfig'] = async () => true;
  impl['store:sendMessage'] = async () => true;
});

test('a plan-mode chat’s plan card says Approve plan ⏎: it switches to Ask, then sends Go ahead', async () => {
  const v = await show(modes('plan'));
  assert.equal(approve(v).textContent, 'Approve plan ⏎');
  assert.equal(
    v.$$('button').some((b: HTMLElement) => b.textContent === 'Implement this plan'),
    false,
  );
  await settle(() => approve(v).click());
  await until(() => callsTo('store:sendMessage').length === 1);
  assert.deepEqual(callsTo('acp:setAcpMode'), [[T, 'ask']]);
  assert.equal(callsTo('store:sendMessage')[0][1], GO_AHEAD);
});

test('Enter approves it too, but not from a text field', async () => {
  const v = await show(modes('plan'));
  const input = document.createElement('input');
  document.body.append(input);
  await key(input, 'keydown', { key: 'Enter' });
  assert.equal(callsTo('acp:setAcpMode').length, 0);
  await key(document.body, 'keydown', { key: 'Enter' });
  await until(() => callsTo('store:sendMessage').length === 1);
  assert.deepEqual(callsTo('acp:setAcpMode'), [[T, 'ask']]);
  input.remove();
  await v.unmount();
});

test('a harness whose mode is a config option leaves plan through it, and a refused switch sends nothing', async () => {
  const cfg = {
    configOptions: [{ id: 'mode', category: 'mode', type: 'select', currentValue: 'plan', options: [{ value: 'plan' }, { value: 'ask' }] }],
    anchors: { plan: 'readOnly', ask: 'ask' },
  };
  impl['acp:setAcpConfig'] = async () => false;
  const v = await show(cfg);
  await settle(() => approve(v).click());
  await until(() => callsTo('acp:setAcpConfig').length === 1);
  assert.deepEqual(callsTo('acp:setAcpConfig'), [[T, 'mode', 'ask']]);
  assert.equal(callsTo('store:sendMessage').length, 0);
});

test('out of plan mode, on an older turn, or in a chat with no plan mode the card offers no Approve plan', async () => {
  assert.equal(approve(await show(modes('ask'))), undefined);
  assert.equal(approve(await show(modes('plan'), false)), undefined);
  assert.equal(approve(await show(null)), undefined);
  await key(document.body, 'keydown', { key: 'Enter' });
  assert.equal(callsTo('acp:setAcpMode').length, 0);
});

test('two chats side by side, each with a plan: Enter approves one of them, never both, and not the unfocused pane’s', async () => {
  const idle = await show(modes('plan'));
  const other = await show(modes('plan'));
  idle.host.setAttribute('data-pane-focused', 'false');
  await key(document.body, 'keydown', { key: 'Enter' });
  await until(() => callsTo('store:sendMessage').length === 1);
  await settle(() => {});
  assert.equal(callsTo('acp:setAcpMode').length, 1);
  await idle.unmount();
  await other.unmount();
});

test('Enter pressed in another chat’s view does not approve this plan', async () => {
  const v = await show(modes('plan'));
  const other = document.createElement('div');
  other.className = 'thread-view';
  other.tabIndex = 0;
  document.body.append(other);
  await key(other, 'keydown', { key: 'Enter' });
  await settle(() => {});
  assert.equal(callsTo('acp:setAcpMode').length, 0);
  other.remove();
  await v.unmount();
});

test('a double press of Approve plan sends the go-ahead once', async () => {
  let switched = (_ok: boolean) => {};
  impl['acp:setAcpMode'] = () => new Promise((resolve) => (switched = resolve));
  const v = await show(modes('plan'));
  await settle(() => approve(v).click());
  await settle(() => approve(v).click());
  await key(document.body, 'keydown', { key: 'Enter' });
  await settle(() => switched(true));
  await until(() => callsTo('store:sendMessage').length === 1);
  assert.equal(callsTo('acp:setAcpMode').length, 1);
  await v.unmount();
});
