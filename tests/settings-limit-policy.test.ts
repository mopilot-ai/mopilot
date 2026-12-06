// Settings → General renders independent quota-reset and harness-switch policies, including legacy preferences, and
// what automatic switching may be billed on, and whether Auto prefers a subscription login to pay per use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, useStore, render, row, flush, pick, toggle, lastPrefs } from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');
const prefs = (p: any) => useStore.setState({ prefs: { ...useStore.getState().prefs, ...p } });
const section = (s: string) => render(h(Settings, { section: s }));

test('quota settings show independent defaults and saved choices', async () => {
  const { host, unmount } = await section('general');
  const checked = (title: string) => row(host, title).querySelector('[role=switch]')!.getAttribute('aria-checked');
  assert.equal(checked('Resume after quota resets'), 'true');
  assert.equal(checked('Switch harness at a usage limit'), 'false');
  for (const resume of [false, true]) {
    for (const switchHarness of [false, true]) {
      prefs({ autoContinueOnLimit: resume, autoSwitchHarnessOnLimit: switchHarness });
      await flush();
      assert.equal(checked('Resume after quota resets'), String(resume));
      assert.equal(checked('Switch harness at a usage limit'), String(switchHarness));
    }
  }
  await unmount();
});

test('automatic switching offers subscriptions only by default, and saves pay per use after them', async () => {
  const { host, unmount } = await section('general');
  const shown = () => row(host, 'Automatic switching may use').querySelector('.select-label')!.textContent;
  assert.equal(shown(), 'Subscriptions only');
  await pick(row(host, 'Automatic switching may use'), 'Subscriptions first, then pay-per-use');
  assert.deepEqual(lastPrefs(), { autoSwitchBilling: 'subscriptionThenPaid' });
  prefs({ autoSwitchBilling: 'subscriptionThenPaid' });
  await flush();
  assert.equal(shown(), 'Subscriptions first, then pay-per-use');
  // a value no build writes reads as the default
  prefs({ autoSwitchBilling: 'everything' });
  await flush();
  assert.equal(shown(), 'Subscriptions only');
  await unmount();
});

test('Auto prefers a subscription login until it is turned off, and the saved choice shows', async () => {
  const { host, unmount } = await section('general');
  const checked = () => row(host, 'Auto prefers your subscription').querySelector('[role=switch]')!.getAttribute('aria-checked');
  assert.equal(checked(), 'true');
  await toggle(host, 'Auto prefers your subscription');
  assert.deepEqual(lastPrefs(), { autoPreferSubscription: false });
  prefs({ autoPreferSubscription: false });
  await flush();
  assert.equal(checked(), 'false');
  await unmount();
});
