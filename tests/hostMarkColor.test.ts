// A machine's mark (HostMark) is drawn in the colour the person gave its connection, and plain without one.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, useStore, defaultState, render, act } from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { HostMark, LocationMark } = await import('../src/components/ui/HostMark.tsx');

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
});

test("the mark takes the connection's colour when it is given one, follows a change, and ignores what is no colour", async (t) => {
  const view = await render(h(HostMark, { id: 'ssh:box', name: 'Build box' }));
  t.after(() => view.unmount());
  const classes = () => view.host.querySelector('.host-mark')!.getAttribute('class');
  const give = (color: string) => act(() => useStore.setState((s) => ({ prefs: { ...s.prefs, connectionColors: { 'ssh:box': color } } })));
  assert.equal(classes(), 'host-mark');
  await give('green');
  assert.equal(classes(), 'host-mark conn-color-green');
  await give('puce');
  assert.equal(classes(), 'host-mark');
});

test('a mark of a mixed place has no colour', async (t) => {
  const view = await render(h(LocationMark, { kind: 'mixed' }));
  t.after(() => view.unmount());
  assert.equal(view.host.querySelector('.host-mark')!.getAttribute('class'), 'host-mark');
});
