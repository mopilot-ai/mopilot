// The native Retry and usage fixture exercises the production home recovery UI and usage decoders before Xcode runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act, click, createElement, createRoot } from './support/phone/component-kit';
import { runtime } from './e2e/fixtures/phone-usage-native-fixture';
const clientPath = '../mobile/src/remote/client';
const usagePath = '../mobile/src/remote/usage';
const { ownedRequest } = await import(clientPath);
const { loadUsage, usageLines } = await import(usagePath);
const journey = readFileSync('tests/e2e/fixtures/PhoneUsageUITests.swift', 'utf8');
const retryJourney = /  func retryConnection\(\) \{\n[\s\S]*?\n  \}/.exec(journey)?.[0];
const waitedLabels = /\b(element|containing|tap)\("([^"]+)"\)/g;

test('native fixture serves accounts, a sign-in state, both reset forms and a changed fresh read', async () => {
  const request = ownedRequest(runtime);
  const first = await loadUsage(request);
  assert.deepEqual(
    first.map((a: any) => [a.harness, a.label, a.active, a.state]),
    [
      ['claude', 'Work', true, 'available'],
      ['codex', 'Personal', false, 'available'],
      ['codex', 'Spare', false, 'signin'],
    ],
  );
  assert.equal(usageLines(first[0].windows[0]).value, '75% left');
  assert.equal(usageLines(first[0].windows[1]).detail, 'Resets Friday 9 AM');
  assert.match(usageLines(first[1].windows[0]).detail, /^Resets /);
  const fresh = await loadUsage(request, true);
  assert.equal(usageLines(fresh[0].windows[0]).value, '65% left');
});

// the journey runs only before a release: the words it taps and waits for are held to the page's own words on every change (#6079)
test('every label the native Usage journey waits for is one the page draws from this fake Mac', async () => {
  process.env.TZ = 'UTC';
  const modelPath = '../mobile/src/ui/settings/usageModel';
  const adaptersPath = '../mobile/src/ui/settings/settingsAdapters';
  const { usageSections } = await import(modelPath);
  const { text } = await import(adaptersPath);
  const request = ownedRequest(runtime);
  const drawn = new Set<string>([text('usage.title'), text('usage.refresh'), `Fake computer · ${text('usage.scope')}`]);
  for (const refresh of [false, true]) {
    const usage = await loadUsage(request, refresh);
    for (const harness of usageSections({ accounts: null, usage, labels: new Map(), now: Date.now() })) {
      drawn.add(harness.title);
      for (const account of harness.accounts) {
        for (const word of [account.title, account.status, account.note]) if (word) drawn.add(word);
        // a window is one accessible element, labelled as UsagePage joins it
        for (const w of account.windows) drawn.add([w.label, w.value, w.note, w.reset].filter(Boolean).join(', '));
      }
    }
  }
  assert.ok(retryJourney, 'the connection journey has its own label guard');
  // The menu and Settings controls are on the way to the page, and Retry belongs to the home screen.
  const elsewhere = new Set(['Open menu', 'Settings', 'Back']);
  const waited = [...journey.replace(retryJourney, '').matchAll(waitedLabels)].filter((m) => !elsewhere.has(m[2]!));
  assert.ok(waited.length >= 15);
  for (const [, how, label] of waited)
    assert.ok(
      [...drawn].some((line) => (how === 'containing' ? line.includes(label!) : line === label)),
      `the page draws no ${how === 'containing' ? 'label containing' : 'label'} "${label}"`,
    );
});

test('the native Retry labels come from HomeStatus and tapping Retry reconnects the fixture pair', async (t) => {
  assert.ok(retryJourney);
  const [error, retry] = [...retryJourney.matchAll(waitedLabels)].map((m) => m[2]!);
  assert.ok(error && retry);
  const homePath = '../mobile/src/screens/HomeStatus';
  const { HomeStatus } = await import(homePath);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const before = runtime.snapshot();
  const paint = () =>
    root.render(
      createElement(HomeStatus, {
        state: runtime.snapshot(),
        runtime,
        busy: false,
        error: null,
        pushUi: {},
        run: (connect: () => Promise<void>) => connect(),
        pair: () => {},
        signOut: () => {},
      }),
    );
  const unsubscribe = runtime.subscribe(paint);
  t.after(async () => {
    unsubscribe();
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => paint());
  assert.equal(before.phase, 'error');
  assert.ok(host.textContent?.includes(error));
  await click(retry);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().selectedPair, before.selectedPair);
  assert.equal(runtime.snapshot().generation, before.generation + 1);
  assert.ok(!host.textContent?.includes(error));
  assert.ok(!host.textContent?.includes(retry));
});
