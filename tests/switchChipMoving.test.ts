// While the message that carries a held harness switch is on its way, the chip above the composer says "Moving to <harness>" and offers nothing to undo (#6332 P4).
import { act } from 'react';
import { test, assert, $, mount, createElement, SwitchChip, store, EMPTY_SESSION } from './support/harness-picker-ui/fixture.ts';
import { markMovingSend } from '../src/store/movingSends.ts';

test('the chip names the harness the message moves the chat to, and goes when the send is over', async () => {
  const pendingSwitch = { harness: 'codex', model: null, modelLabel: '', mode: 'auto' };
  store.reset({ ...store.getState(), sessions: { c: { ...EMPTY_SESSION, pendingSwitch } } });
  const m = await mount(createElement(SwitchChip, { threadId: 'c' }));
  assert.match(document.body.textContent!, /Next message continues on/);
  let over = () => {};
  await act(async () => void (over = markMovingSend('c', 'codex')));
  assert.match($('.switch-chip', m.host).textContent!, /Moving to/);
  assert.equal(document.body.querySelector('[aria-label="Cancel switch"]'), null, 'nothing to undo once the message is out');
  await act(async () => over());
  assert.match(document.body.textContent!, /Next message continues on/);
  await m.unmount();
});

test('the chip still shows after main took the switch, until the send is answered; a later send does not end an earlier one', async () => {
  store.reset({ ...store.getState(), sessions: { c: { ...EMPTY_SESSION, pendingSwitch: null } } });
  const m = await mount(createElement(SwitchChip, { threadId: 'c' }));
  assert.equal(m.host.textContent, '');
  let first = () => {};
  let second = () => {};
  await act(async () => void (first = markMovingSend('c', 'codex')));
  assert.match(m.host.textContent!, /Moving to/);
  await act(async () => void (second = markMovingSend('c', 'claude')));
  await act(async () => first());
  assert.match(m.host.textContent!, /Moving to/, 'the newer send still moves the chat');
  await act(async () => second());
  assert.equal(m.host.textContent, '');
  await act(async () => second());
  assert.equal(m.host.textContent, '');
  await m.unmount();
});

test('a chat that is not moving shows no chip, whatever another chat is doing', async () => {
  store.reset({ ...store.getState(), sessions: { c: { ...EMPTY_SESSION }, d: { ...EMPTY_SESSION } } });
  const m = await mount(createElement(SwitchChip, { threadId: 'd' }));
  let over = () => {};
  await act(async () => void (over = markMovingSend('c', 'codex')));
  assert.equal(m.host.textContent, '');
  await act(async () => over());
  await m.unmount();
});

test('two sends moving to the same harness: the first answered does not clear the chip of the second (#6353)', async () => {
  store.reset({ ...store.getState(), sessions: { c: { ...EMPTY_SESSION } } });
  const m = await mount(createElement(SwitchChip, { threadId: 'c' }));
  let first = () => {};
  let second = () => {};
  await act(async () => void (first = markMovingSend('c', 'codex')));
  await act(async () => void (second = markMovingSend('c', 'codex')));
  await act(async () => first());
  assert.match(m.host.textContent!, /Moving to/);
  await act(async () => second());
  assert.equal(m.host.textContent, '');
  await m.unmount();
});

test('a harness the catalog does not name is called by its id', async () => {
  store.reset({ ...store.getState(), sessions: { c: { ...EMPTY_SESSION } } });
  const m = await mount(createElement(SwitchChip, { threadId: 'c' }));
  let over = () => {};
  await act(async () => void (over = markMovingSend('c', 'acp:not-in-the-catalog')));
  assert.match(m.host.textContent!, /Moving to acp:not-in-the-catalog/);
  await act(async () => over());
  await m.unmount();
});
