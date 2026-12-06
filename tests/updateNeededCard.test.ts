// The Mac's update card in a machine chat (src/components/composer/UpdateNeededCard.tsx): one sentence naming which side must update, with that side's update where it runs from here; behind its flag.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, act } from 'react';
import './support/dom.ts';
import { render, one } from './support/shell-panels-kit.ts';
import { mockSource } from './support/stubs.ts';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';

let flag = true;
let machine: unknown = null;
mockSource('src/lib/flags.ts', { useFlag: () => flag, isEnabled: () => flag });
mockSource('src/lib/chatMachine.ts', { useChatMachine: () => ({ machine, pending: false }) });
const native = fakeNative({ app: { info: async () => ({ version: '0.6.0' }) } });
installNative(native);
const { UpdateNeeded, UpdateNeededCard } = await import('../src/components/composer/UpdateNeededCard.tsx');

const floors = {
  phoneMac: { phone: '0.0.0', mac: '0.0.0' },
  phoneHost: { phone: '0.0.0', host: '0.0.0' },
  macHost: { mac: '0.0.0', host: '0.5.0' },
};
const row = (extra: object) => ({ id: 'ssh:box', name: 'mini', status: 'online', hostVersion: '0.4.0', ...extra }) as never;
const settle = () => act(async () => new Promise((r) => setImmediate(r)));
beforeEach(() => {
  flag = true;
  machine = null;
  native.calls.length = 0;
});

test('a Host below this app’s floor is named, with the row’s Update when this Mac can run it', async () => {
  const view = await render(h(UpdateNeeded, { machine: row({ hostStale: true, address: 'me@box' }), floors }));
  await settle();
  assert.equal(one(view.host, '.update-needed .fa-title').textContent, 'Update MoPilot on mini.');
  assert.equal(one(view.host, '.update-needed .fa-hint').textContent, 'It needs version 0.5.0 or newer.');
  await act(async () => (one(view.host, '.update-needed button') as HTMLButtonElement).click());
  assert.deepEqual(native.callsTo('host.update'), [['ssh:box']]);
  await view.unmount();
});

test('a Host that cannot be updated from here gets no button', async () => {
  const view = await render(h(UpdateNeeded, { machine: row({ id: 'relay:abc', hostStale: true }), floors }));
  await settle();
  assert.ok(one(view.host, '.update-needed'));
  assert.equal(view.host.querySelector('.update-needed button'), null);
  await view.unmount();
});

test('a Host that asks for a newer app sends this Mac to check for updates', async () => {
  const view = await render(h(UpdateNeeded, { machine: row({ hostVersion: '0.9.0', hostFloors: { mac: '0.7.0' } }) }));
  await settle();
  assert.equal(one(view.host, '.update-needed .fa-title').textContent, 'Update MoPilot on this Mac.');
  await act(async () => (one(view.host, '.update-needed button') as HTMLButtonElement).click());
  assert.equal(native.callsTo('updates.check').length, 1);
  await view.unmount();
});

test('nothing is drawn when both are served, with the flag off, or for a machine that is not listed', async () => {
  const served = await render(h(UpdateNeeded, { machine: row({ hostVersion: '0.9.0' }) }));
  await settle();
  assert.equal(document.querySelector('.update-needed'), null);
  await served.unmount();
  for (const [on, held] of [
    [false, { row: row({ hostFloors: { mac: '0.7.0' } }) }],
    [true, { id: 'x' }],
    [true, null],
  ] as const) {
    flag = on;
    machine = held;
    const view = await render(h(UpdateNeededCard, { threadId: 'c1' }));
    await settle();
    assert.equal(document.querySelector('.update-needed'), null);
    await view.unmount();
  }
  flag = true;
  machine = { row: row({ hostFloors: { mac: '0.7.0' } }) };
  const view = await render(h(UpdateNeededCard, { threadId: 'c1' }));
  await settle();
  assert.ok(one(view.host, '.update-needed'));
  await view.unmount();
});
