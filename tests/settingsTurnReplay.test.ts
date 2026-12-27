// Settings → Browser's "Record turn replays" (#3571, G5): shown with the shared.browser.turnTrace flag, it saves browserTurnTrace, which main reads (electron/app/turnTraces.cjs); without the flag there is no row.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  ctl,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  row,
  lastPrefs,
  toggle,
  calls,
  button,
  click,
  text,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
  // the page's Sites table reads Codex Browser Use and Claude in Chrome's links
  responses['browserUse.state'] = { file: 'browser/config.toml', error: 'missing' };
  responses['availability.chromeLinks'] = [];
  responses['availability.onChromeLinksChanged'] = () => () => {};
});

test('the Record turn replays toggle saves browserTurnTrace, and shows only with its flag', async () => {
  const on = await render(h(Settings, { section: 'browser' }));
  await toggle(on.host, 'Record turn replays');
  assert.deepEqual(lastPrefs(), { browserTurnTrace: true });
  await on.unmount();
  ctl.flags['shared.browser.turnTrace'] = false;
  const off = await render(h(Settings, { section: 'browser' }));
  assert.throws(() => row(off.host, 'Record turn replays'));
  await off.unmount();
});

test('the row says what is saved, where and for how long; Delete all replays asks once, then reports what went', async () => {
  const v = await render(h(Settings, { section: 'browser' }));
  assert.match(text(row(v.host, 'Record turn replays')), /Saves screenshots, steps and network requests on this Mac for 7 days/);
  // asked once: declined, nothing is deleted
  ctl.confirm = false;
  await click(button(row(v.host, 'Record turn replays'), 'Delete all replays'));
  assert.deepEqual(
    calls.filter((c) => c[0] === 'confirm'),
    [['confirm', 'Delete all saved replays on this Mac?']],
  );
  assert.equal(calls.filter((c) => c[0] === 'browser.deleteTraces').length, 0);
  ctl.confirm = true;
  for (const [reply, said] of [
    [{ deleted: 2, kept: 1 }, 'Deleted 2 replays'],
    [{ deleted: 1, kept: 0 }, 'Deleted 1 replay'],
    [{ deleted: 0, kept: 1 }, 'No replays to delete'],
  ] as const) {
    responses['browser.deleteTraces'] = reply;
    await click(button(row(v.host, 'Record turn replays'), 'Delete all replays'));
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(
      calls
        .filter((c) => c[0] === 'toast')
        .at(-1)
        ?.slice(0, 2),
      ['toast', said],
    );
  }
  responses['browser.deleteTraces'] = () => Promise.reject(new Error('busy'));
  await click(button(row(v.host, 'Record turn replays'), 'Delete all replays'));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.filter((c) => c[0] === 'toast').at(-1), ['toast', "Couldn't delete replays: busy", 'error']);
  await v.unmount();
});
