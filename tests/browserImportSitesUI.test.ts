// "Choose which sites" in the import dialog (BrowserImportDialog.tsx, BrowserImportSites.tsx), over a fake native bridge.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import * as React from 'react';
import { browserImportKit } from './support/browser-import-kit.ts';

const { act, createElement } = React;
const { f, defaults, store } = browserImportKit({ passwordFiles: true });
const { createRoot } = await import('react-dom/client');
const { BrowserImportDialog } = await import('../src/components/dialogs/BrowserImportDialog.tsx');
let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLElement;
async function render(el: React.ReactElement) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(el));
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  container?.remove();
  f.calls = [];
  f.handlers = defaults();
  f.progress.clear();
  f.flags = { 'shared.browser.import': true };
  store.reset({ prefs: { browserImportPrompt: 'pending', browserImportSnoozes: 0, browserImportSnoozeUntil: 0 } });
});
const tick = (ms = 5) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const click = (el: Element) => act(async () => void el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }) as any));
const buttonByText = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;
const calls = (name: string) => f.calls.filter((c: any[]) => c[0] === name).map((c: any[]) => c.slice(1));

const chrome = {
  id: 'chrome',
  name: 'Google Chrome',
  kind: 'chromium',
  status: 'ready',
  profiles: [
    { id: 'Default', name: 'Work', path: '/c/Default' },
    { id: 'Profile 1', name: 'Home', path: '/c/Profile 1' },
  ],
  kinds: { bookmarks: true, history: true, cookies: true, passwords: true },
  passwordFile: false,
};

async function open(sourceList: any[]) {
  f.handlers.sources = async () => sourceList;
  await render(createElement(BrowserImportDialog));
  await act(async () => void window.dispatchEvent(new window.CustomEvent('open-browser-import', { detail: null } as any) as any));
  await tick();
}
const text = (sel: string) => container.querySelector(sel)?.textContent ?? null;
const toggle = (label: string) => container.querySelector(`[role=switch][aria-label="${label}"]`) as HTMLButtonElement;

const pickBox = () => container.querySelector('.import-pick input') as HTMLInputElement | null;
const siteRows = () => [...container.querySelectorAll('.import-site-list li')].map((li) => li.textContent);
const siteBox = (name: string) =>
  [...container.querySelectorAll('.import-site-list label')].find((l) => l.textContent!.startsWith(name))!.querySelector('input')!;
const offered = [
  { site: 'github.com', count: 12, logins: 1, sensitive: false, reason: null },
  { site: 'chase.com', count: 4, logins: 0, sensitive: true, reason: 'Banking' },
  { site: 'example.com', count: 0, logins: 2, sensitive: false, reason: null },
];
async function search(value: string) {
  const input = container.querySelector('input[type=search]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }) as any);
  });
}

test('Choose which sites: the list after start, search, select all and none, and only the checked ones are run', async () => {
  await open([chrome]);
  assert.equal(pickBox()!.checked, false);
  await click(toggle('Cookies'));
  await click(toggle('Saved passwords'));
  assert.equal(pickBox(), null);
  await click(toggle('Cookies'));
  await click(pickBox()!);
  f.handlers.start = async () => ({ ok: true, jobId: 'j1', sites: offered, failed: {} });
  await click(buttonByText('Import'));
  assert.deepEqual(calls('run'), []);
  assert.equal(text('.import-subtitle'), 'Choose which sites to bring over');
  assert.deepEqual(siteRows(), ['github.com12 cookies, 1 login', 'chase.com4 cookiesBanking', 'example.com2 logins']);
  assert.ok(offered.every((s) => siteBox(s.site).checked));
  await click(siteBox('chase.com'));
  await search('git');
  assert.equal(siteRows().length, 1);
  await click(buttonByText('Select none'));
  await search('nothing');
  assert.deepEqual(siteRows(), ['No sites match']);
  await search('');
  assert.equal(siteBox('github.com').checked, false);
  assert.equal(siteBox('example.com').checked, true);
  await click(buttonByText('Select all'));
  await click(siteBox('chase.com'));
  let finish: (v: any) => void = () => {};
  f.handlers.run = () => new Promise((r) => (finish = r));
  const go = buttonByText('Import');
  await act(async () => {
    go.dispatchEvent(new window.MouseEvent('click', { bubbles: true }) as any);
    go.dispatchEvent(new window.MouseEvent('click', { bubbles: true }) as any);
  });
  assert.deepEqual(calls('run'), [[{ jobId: 'j1', sites: ['github.com', 'example.com'] }]]);
  await act(async () => finish({ ok: true, results: { cookies: { status: 'ok', imported: 12 } } }));
  assert.equal(text('#import-title'), 'Import complete');
});

test('no site checked runs the other categories, or nothing when there are none', async () => {
  f.handlers.start = async () => ({ ok: true, jobId: 'j1', sites: offered, failed: {} });
  await open([chrome]);
  await click(pickBox()!);
  await click(buttonByText('Import'));
  await click(buttonByText('Select none'));
  assert.equal(buttonByText('Import').disabled, false);
  await click(buttonByText('Import'));
  assert.deepEqual(calls('run'), [[{ jobId: 'j1', sites: [] }]]);
  await open([chrome]);
  await click(toggle('Browsing history'));
  await click(toggle('Bookmarks'));
  await click(pickBox()!);
  await click(buttonByText('Import'));
  await click(buttonByText('Select none'));
  assert.equal(buttonByText('Import').disabled, true);
});

test('closing the site list cancels the job; an expired one says so and returns to choosing; no sites run at once', async () => {
  f.handlers.start = async () => ({ ok: true, jobId: 'j1', sites: offered, failed: {} });
  await open([chrome]);
  await click(pickBox()!);
  await click(buttonByText('Import'));
  await act(async () => void window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }) as any));
  assert.equal(container.querySelector('.import-dialog'), null);
  assert.deepEqual(calls('cancel'), [['j1']]);
  await act(async () => void window.dispatchEvent(new window.CustomEvent('open-browser-import', { detail: null } as any) as any));
  await tick();
  await click(pickBox()!);
  await click(buttonByText('Import'));
  f.handlers.run = async () => ({ ok: false, code: 'cancelled', message: '' });
  await click(buttonByText('Import'));
  assert.equal(text('.import-error'), 'The import was cancelled.');
  assert.equal(text('.import-subtitle'), 'Choose data to bring over to the built-in browser');
  f.calls = [];
  f.handlers.start = async () => ({ ok: true, jobId: 'j2', sites: [], failed: {} });
  await click(buttonByText('Import'));
  assert.deepEqual(calls('run'), [[{ jobId: 'j2', sites: [] }]]);
});

test('a late answer to a closed dialog is dropped; a result with no count retires nothing', async () => {
  f.handlers.start = async () => ({ ok: true, jobId: 'j1', sites: offered, failed: {} });
  let finish: (v: any) => void = () => {};
  f.handlers.run = () => new Promise((r) => (finish = r));
  await open([chrome]);
  await click(pickBox()!);
  await click(buttonByText('Import'));
  await click(buttonByText('Import'));
  await act(async () => void window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }) as any));
  await act(async () => finish({ ok: true, results: {} }));
  assert.equal(container.querySelector('.import-dialog'), null);
  f.handlers.run = async () => ({ ok: true, results: { cookies: { status: 'ok' } } });
  await open([chrome]);
  await click(buttonByText('Import'));
  assert.equal(text('#import-title'), 'Import complete');
  assert.deepEqual(calls('setPrefs'), []);
});
