// P9: every entry of Settings today stays reachable (design-v2 section 10), the page frame keeps Back in place, the drawer opens the new pages, and About has no Phone UI switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click, openComputer } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';

const appPath = '../mobile/src/MobileApp';
const framePath = '../mobile/src/components/SettingsFrame';
const groupedPath = '../mobile/src/components/Grouped';
const layoutPath = '../mobile/src/components/rowLayout';
const wordsPath = '../mobile/src/screens/settingsWords';
const { MobileApp } = await import(appPath);
const { SettingsFrame, PAGE_EDGE } = await import(framePath);
const headerPath = '../mobile/src/components/PageHeader';
const { HEADER_ROW, LIST_GAP } = await import(headerPath);
const { Group, GroupItem } = await import(groupedPath);
const { PAGE_LOOK, SHEET_LOOK } = await import(layoutPath);
const { stateWord } = await import(wordsPath);

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u', name: 'Dana', email: 'dana@example.com' },
  pairs: [{ pairId: 'p1', macId: 'm1', name: 'Studio Mac' }],
  selectedPair: 'p1',
  safetyNumber: null,
  pendingPair: false,
  error: null,
  presence: {},
  reconnect: null,
  outbox: [],
};
const mounted: any[] = [];
async function mount(el: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(el));
  await flush();
  return host;
}
test.afterEach(async () => {
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
});
const app = async (props: any = {}) => {
  const s = scripted((m) => (m === 'chats.recent' ? { chats: [] } : undefined), online);
  s.runtime.start = async () => {};
  s.runtime.subscribe = () => () => {};
  return mount(createElement(MobileApp, { runtime: s.runtime, ...props }));
};
const styleOf = (el: Element) => JSON.parse((el as HTMLElement).dataset.style ?? '{}');

test('a computer list shows the first part of a Host line, the rest is on its page', () => {
  assert.equal(stateWord('Online · Claude Code, Gemini'), 'Online');
  assert.equal(stateWord('Offline · No answer · seen 3 h ago'), 'Offline');
  assert.equal(stateWord('Asleep'), 'Asleep');
});

test('a Settings page is 20 pt round, text at 16 and rows 48 or 60; a sheet keeps 26, 20, 52 and 68', () => {
  assert.deepEqual(PAGE_LOOK, { radius: 20, inset: 16, row: 48, rowDetail: 60, pad: 8 });
  assert.deepEqual(SHEET_LOOK, { radius: 26, inset: 20, row: 52, rowDetail: 68, pad: 13 });
});

test('the frame keeps Back and the title first in the tree, calls back, and gives its groups the page look', async () => {
  let backed = 0;
  const host = await mount(
    createElement(
      SettingsFrame,
      { title: 'About', back: () => backed++ },
      createElement(Group, null, createElement(GroupItem, { key: 'a', title: 'Version' })),
    ),
  );
  const buttons = [...host.querySelectorAll('button')];
  assert.equal(buttons[0].getAttribute('aria-label'), 'Back', 'Back is read first');
  assert.equal(host.querySelector('[role="header"]')!.textContent, 'About');
  await act(async () => (buttons[0] as HTMLButtonElement).click());
  assert.equal(backed, 1);
  const group = [...host.querySelectorAll('[data-style]')]
    .map(styleOf)
    .find((x) => x.overflow === 'hidden' && x.borderRadius === PAGE_LOOK.radius);
  assert.ok(group, 'the group takes the page radius');
  assert.equal(HEADER_ROW, 60);
  assert.equal(PAGE_EDGE, 16);
});

test('Settings lists the design’s entries and Delete account opens the Account page that asks for the email', async () => {
  const host = await app({ version: '1.4.0' });
  await click('Settings');
  for (const word of [
    'Dana',
    'Computers',
    'Studio Mac',
    'Add a computer',
    'Usage',
    'Privacy',
    'About',
    'Join the community',
    'Sign out',
    'Delete account',
  ])
    assert.match(host.textContent!, new RegExp(word), word);
  assert.doesNotMatch(host.textContent!, /Limits and accounts/);
  await click('Delete account');
  assert.match(host.textContent!, /Account/);
  assert.match(host.textContent!, /Delete/);
});

test('a computer’s page offers Troubleshoot and Connection log, each with a way back to that page', async () => {
  const host = await app();
  await click('Settings');
  await openComputer('Studio Mac');
  assert.match(host.textContent!, /Troubleshoot/);
  assert.match(host.textContent!, /Connection log/);
  await click('Troubleshoot');
  assert.ok(host.querySelector('button[aria-label="Back"]'));
  await click('Back');
  assert.match(host.textContent!, /Connection log/, 'back on the computer’s page');
  await click('Connection log');
  await click('Back');
  assert.match(host.textContent!, /Troubleshoot/, 'back on the computer’s page');
  await click('Back');
  assert.match(host.textContent!, /Computers/, 'then the list');
});

test('About lists the licences one tap away and has no Phone UI switch', async () => {
  const host = await app({ version: '1.4.0' });
  await click('Settings');
  await click('About');
  assert.doesNotMatch(host.textContent!, /Phone UI|Classic/);
  assert.match(host.textContent!, /Version 1\.4\.0/);
  await click('Licences');
  assert.match(host.textContent!, /Licences/);
  await click('Back');
  assert.match(host.textContent!, /Version 1\.4\.0/, 'from the licences back to About');
});

test('the drawer opens a computer’s page and Usage; Back from them returns to the home, not to the list', async () => {
  const host = await app();
  await click('Open menu');
  assert.match(host.textContent!, /ComputersStudio Mac/);
  await click('Studio Mac');
  assert.match(host.textContent!, /Status/);
  await click('Back');
  assert.doesNotMatch(host.textContent!, /Sign out/, 'the list was never opened');
  await click('Open menu');
  await click('Usage');
  assert.ok(host.querySelector('button[aria-label="Back"]'));
  await click('Back');
  assert.doesNotMatch(host.textContent!, /Sign out/);
});

test('the frame keeps its title on one line with a capped text scale, and the list starts below the header and the fade', async () => {
  const host = await mount(
    createElement(SettingsFrame, { title: 'A very long computer name', back: () => {} }, createElement('span', null, 'x')),
  );
  const title = host.querySelector('[role="header"]') as HTMLElement;
  assert.equal(title.getAttribute('numberoflines'), '1');
  assert.equal(title.getAttribute('maxfontsizemultiplier'), '1.3');
  assert.equal((globalThis as any).__scrollEvents.contentContainerStyle.paddingTop, HEADER_ROW + LIST_GAP);
});
