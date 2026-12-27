// A page whose feature is switched off (src/store/switchedOffPage.ts), on the real window store: Bots turned off in Settings, from the Bots page.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import { loadStore, resetAll } from './support/store-harness.ts';
import { render } from './support/shell-chrome-kit.ts';

const { store: S, resetState } = await loadStore();
const { useSwitchedOffPage } = await import('../src/store/switchedOffPage.ts');
const st = () => S.useStore.getState();

function Shown({ off }: { off: boolean }) {
  const name = S.useStore((s) => s.route.name);
  useSwitchedOffPage('bots', name === 'bots', off);
  return h('main', null, name);
}

beforeEach(() => {
  resetState();
  resetAll();
});

test('turned off in Settings: Back to app passes the page over, and so do Back and Forward', async () => {
  S.navigate({ name: 'projects' });
  S.navigate({ name: 'bots' });
  S.navigate({ name: 'bots', botId: 'b1' });
  S.navigate({ name: 'settings', section: 'labs' });
  S.useStore.setState({ forward: [{ name: 'bots' }, { name: 'scheduled' }] });
  const { host, rerender, unmount } = await render(h(Shown, { off: false }));
  assert.equal(st().back.length, 4, 'on: the ways back are untouched');
  await rerender(h(Shown, { off: true }));
  assert.equal(host.textContent, 'settings', 'Settings stays open');
  assert.deepEqual(st().back, [{ name: 'home' }, { name: 'projects' }]);
  assert.deepEqual(st().forward, [{ name: 'scheduled' }]);
  await act(async () => S.leaveSettings());
  assert.equal(host.textContent, 'projects', 'the page Bots was opened from, not an empty one');
  await unmount();
});

test('a window showing the page goes Home, now and whenever something still leads there', async () => {
  S.navigate({ name: 'bots' });
  const { host, rerender, unmount } = await render(h(Shown, { off: false }));
  assert.equal(host.textContent, 'bots');
  await rerender(h(Shown, { off: true }));
  assert.equal(host.textContent, 'home');
  assert.deepEqual(st().back, [{ name: 'home' }]);
  await act(async () => S.navigate({ name: 'bots', botId: 'b1' }));
  assert.equal(host.textContent, 'home');
  assert.ok(!st().back.some((r) => r.name === 'bots'));
  // a history without the page is left as it is
  const { back } = st();
  await rerender(h(Shown, { off: false }));
  await rerender(h(Shown, { off: true }));
  assert.equal(st().back, back);
  await unmount();
});
