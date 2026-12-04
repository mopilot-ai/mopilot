// Settings → Other harnesses and a basic harness's own page (src/components/pages/settings/OtherHarnesses.tsx,
// src/components/harness/basic/Page.tsx): the page shows
// plan limits, or why there are none, only when MoPilot reads them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { store, OtherHarnesses, harness, h, act, render } from './support/other-harnesses-harness.ts';

const now = Date.now();
const read = (p: Record<string, unknown>) => ({
  windows: [],
  at: now,
  attemptedAt: now,
  fetchState: 'success',
  fetchError: null,
  plan: null,
  ...p,
});

test("a harness's own page shows its plan limits when MoPilot reads them, with why there are none; one it can't read has no such row", async () => {
  store.setState({
    prefs: {},
    basicSignIns: {},
    basicHarnesses: [harness({ id: 'kimi', label: 'Kimi Code', state: 'admitted' })],
    basicUsage: { readable: ['kimi'], usage: { kimi: read({ windows: [{ label: '5h', usedPercent: 38, resetsAt: null }] }) } },
  });
  const v = await render(h(OtherHarnesses, { harnessId: 'kimi' }));
  const limits = () => v.host.querySelector('[data-row="Plan limits"]');
  assert.equal(limits()!.querySelector('i')!.textContent, 'Read with its own sign-in, read only');
  assert.match(limits()!.textContent!, /62% left/);
  await act(async () =>
    store.setState({
      basicUsage: { readable: ['kimi'], usage: { kimi: read({ fetchState: 'unavailable', fetchError: 'Not signed in to Kimi Code' }) } },
    }),
  );
  assert.equal(limits(), null, 'no windows, no row');
  await act(async () => store.setState({ basicUsage: { readable: [], usage: {} } }));
  assert.equal(limits(), null);
  // a signed-out harness's page reads none
  await act(async () => store.setState({ basicHarnesses: [harness({ id: 'kimi', label: 'Kimi Code', state: 'signin' })] }));
  assert.equal(limits(), null);
  await v.unmount();
});

test("a harness's own page shows a known account as Claude Code's does: email with the plan under it, else the plan; none known keeps the state row", async () => {
  const kimi = (extra: Record<string, unknown> = {}) => harness({ id: 'kimi', label: 'Kimi Code', state: 'admitted', ...extra });
  store.setState({
    prefs: {},
    basicSignIns: {},
    basicHarnesses: [kimi({ authMethods: [{ id: 'oauth', name: 'Log in' }], email: 'dana@x.co', plan: 'Kimi Code Starter Quota' })],
  });
  const v = await render(h(OtherHarnesses, { harnessId: 'kimi' }));
  const card = () => v.host.querySelector('.acct-card');
  assert.equal(card()!.querySelector('.acct-card-name')!.textContent, 'dana@x.co');
  assert.equal(card()!.querySelector('.acct-card-sub')!.textContent, 'Kimi Code Starter');
  assert.ok(!v.host.textContent!.includes('Signed in'));
  await act(async () => store.setState({ basicHarnesses: [kimi({ plan: 'Kimi Code Starter Quota' })] }));
  assert.equal(card()!.querySelector('.acct-card-name')!.textContent, 'Kimi Code Starter');
  await act(async () => store.setState({ basicHarnesses: [kimi()] }));
  assert.equal(card(), null);
  await v.unmount();
});
