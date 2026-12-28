// Named browser profiles in a window: Settings → Browser → Profiles, the toolbar's profile button, and what a pane
// tab keeps and says (src/store/browserProfiles.ts is real; native, the store and popovers are stubs).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import * as React from 'react';
import { mockSource, popoverStubs, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

const { act, createElement } = React;
const f: any = { calls: [] as any[][], state: null, answers: {} as Record<string, any>, listeners: new Set<() => void>() };
const answer = (name: string) => {
  return (...a: any[]) => {
    f.calls.push([name, ...a]);
    const made = f.answers[name];
    return made instanceof Error ? Promise.reject(made) : Promise.resolve(made ?? { ok: true });
  };
};
installNativeStub({
  browser: {
    profiles: {
      state: () => Promise.resolve(f.state),
      onChanged: (cb: () => void) => (f.listeners.add(cb), () => f.listeners.delete(cb)),
      create: answer('create'),
      rename: answer('rename'),
      clear: answer('clear'),
      remove: answer('remove'),
      reset: answer('reset'),
      pickChat: answer('pickChat'),
    },
    webPermissions: (id?: string) =>
      id === '44444444'
        ? Promise.reject(new Error('damaged file'))
        : Promise.resolve(id === '33333333' ? null : [{ origin: id ? 'https://work.test' : 'https://home.test', permissions: ['camera'] }]),
    forgetWebPermission: (...a: any[]) => (f.calls.push(['forget', ...a]), Promise.resolve([])),
    view: {
      bind: (...a: any[]) => (f.calls.push(['bind', ...a]), Promise.resolve({ id: 3, state: { url: '', partition: f.partition } })),
      onEvent: (cb: (e: any) => void) => ((f.event = cb), () => {}),
      bounds: () => Promise.resolve(true),
    },
  },
});
const app: any = { prefs: {}, paneTabs: [], diffPanel: { open: false } };
const useStore: any = (select: (s: any) => unknown) => select(app);
useStore.getState = () => app;
useStore.setState = (patch: any) => Object.assign(app, typeof patch === 'function' ? patch(app) : patch);
stubStore({ useStore, toast: (...a: unknown[]) => f.calls.push(['toast', ...a]) });
const controls = await import('../src/components/pages/settings/Controls.tsx');
mockSource('src/components/pages/Settings.tsx', {
  Group: controls.Group,
  Row: controls.Row,
  Select: () => null,
});
mockSource('src/store/panes.ts', { navigate: (to: unknown) => f.calls.push(['navigate', to]) });
mockSource('src/components/ui/Popover.tsx', popoverStubs({ item: 'div' }));

const { createRoot } = await import('react-dom/client');
// types only: loaded so the file counts as read
await import('../src/lib/native/contracts/browser.ts');
const { BrowserProfiles } = await import('../src/components/pages/settings/BrowserProfiles.tsx');
const { BrowserProfileButton, openInProfile } = await import('../src/components/panels/BrowserProfileButton.tsx');
const { BrowserStorageRow } = await import('../src/components/pages/settings/BrowserStorage.tsx');
const { BrowserWebPermissions } = await import('../src/components/pages/settings/BrowserWebPermissions.tsx');
const { LOGINS_CHANGED } = await import('../src/lib/browserView.ts');
const { ViewSurface } = await import('../src/components/panels/browserPanel/ViewSurface.tsx');
const { paneContext, usePanePartition } = await import('../src/components/panels/browserPanel/paneContext.ts');
const { BrowserImportInto, intoRequest } = await import('../src/components/dialogs/BrowserImportInto.tsx');

const WORK = '11111111';
const profiles = (extra: object = {}) => ({ supported: true, profiles: [{ id: WORK, name: 'Work' }], uses: 'default', ...extra });
const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
let root: ReturnType<typeof createRoot> | null = null;
let box: HTMLElement;
async function render(el: React.ReactElement) {
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
  await act(async () => root!.render(el));
  await flush();
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = '';
  f.calls = [];
  f.answers = {};
  app.prefs = {};
});
const button = (text: string, nth = 0) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent === text || b.getAttribute('aria-label') === text)[nth];
const click = async (el: Element | undefined) => {
  assert.ok(el);
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const type = async (value: string) => {
  const input = document.querySelector('input[aria-label="Profile name"]') as any;
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  return input;
};
const enter = async (input: any) => {
  await act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  await flush();
};

test('Settings: nothing without pane views; an unreadable list offers Start over', async () => {
  f.state = { supported: false, profiles: [], uses: null };
  await render(createElement(BrowserProfiles));
  assert.equal(box.textContent, '');
  await act(async () => root!.unmount());
  f.state = profiles({ profiles: [], error: 'Couldn\u2019t read your browser profiles' });
  await render(createElement(BrowserProfiles));
  assert.match(box.textContent!, /Couldn\u2019t read your browser profiles/);
  await click(button('Start over'));
  assert.deepEqual(f.calls, [['reset']]);
});

test('Settings: a profile whose site permissions cannot be read is said, and the others still show', async () => {
  f.state = profiles({ profiles: [{ id: '44444444', name: 'Damaged' }] });
  await render(createElement(BrowserWebPermissions));
  assert.match(box.textContent!, /Couldn't read site permissions.*damaged file.*Retry.*https:\/\/home\.test · Camera/);
});

test('Settings: Clear data tells the page, which lists what imports brought there', async () => {
  f.state = profiles();
  await render(createElement(BrowserProfiles, { onCleared: () => f.calls.push(['cleared']) }));
  await click(button('Clear data'));
  assert.deepEqual(f.calls, []);
  await click(button('Clear data', 1));
  assert.deepEqual(f.calls, [['clear', WORK], ['toast', 'Cleared the data of Work'], ['cleared']]);
});

test('Settings: Default stays, New profile and Rename keep the sheet on a refusal, Clear data and Delete ask first', async () => {
  f.state = profiles();
  await render(createElement(BrowserProfiles));
  assert.match(box.textContent!, /DefaultHistory and claude\.ai sign-in stay here.*Work/);
  await click(button('New profile'));
  f.answers.create = { ok: false, message: 'A profile with that name already exists' };
  const input = await type('Work');
  await enter(input);
  assert.ok(document.querySelector('input[aria-label="Profile name"]'), 'the sheet stays');
  assert.deepEqual(f.calls.at(-1), ['toast', 'A profile with that name already exists', 'error']);
  let finish = (_v: unknown) => {};
  f.answers.create = new Promise((resolve) => {
    finish = resolve;
  });
  const again = await type('Client');
  // a second Enter while the first is saved makes nothing twice
  f.calls = [];
  await enter(again);
  await enter(again);
  assert.equal(f.calls.filter((c: any[]) => c[0] === 'create').length, 1);
  await act(async () => finish({ ok: true }));
  await flush();
  f.answers.create = { ok: true };
  await click(button('New profile'));
  await type('Client');
  await click(button('Create'));
  assert.deepEqual(f.calls.at(-1), ['create', 'Client']);
  assert.equal(document.querySelector('input[aria-label="Profile name"]'), null);
  await click(button('Rename'));
  await type('Job');
  await click(button('Save'));
  assert.deepEqual(f.calls.at(-1), ['rename', WORK, 'Job']);
  await click(button('Rename'));
  await click(button('Cancel'));
  await click(button('Clear data'));
  assert.match(document.body.textContent!, /Clear cookies, site data and cache for \u201cWork\u201d\?/);
  await click(button('Clear data', 1));
  assert.deepEqual(f.calls.slice(-2), [
    ['clear', WORK],
    ['toast', 'Cleared the data of Work'],
  ]);
  f.answers.clear = new Error('ipc');
  await click(button('Clear data'));
  await click(button('Clear data', 1));
  assert.match(String(f.calls.at(-1)[1]), /Couldn\u2019t change the profile/);
  await click(button('Delete'));
  assert.match(document.body.textContent!, /Delete \u201cWork\u201d and all its data\?/);
  await click(button('Delete', 1));
  assert.deepEqual(f.calls.at(-1), ['remove', WORK]);
  // a change in main is read again
  f.state = profiles({ profiles: [] });
  await act(async () => f.listeners.forEach((cb: () => void) => cb()));
  await flush();
  assert.equal(button('Rename'), undefined);
});

test('toolbar: nothing while there are no profiles', async () => {
  f.state = profiles({ profiles: [] });
  await render(createElement(BrowserProfileButton, { tabId: 't', chatId: 'c', partition: 'persist:browser' }));
  assert.equal(box.innerHTML, '');
});

test('toolbar: says the page’s profile, opens the page in another beside it, sets what the chat uses', async () => {
  f.state = profiles();
  app.paneTabs = [{ id: 't', kind: 'browser', url: 'https://a.test/', title: 'A' }, { id: 'z' }];
  await render(createElement(BrowserProfileButton, { tabId: 't', chatId: 'c', partition: 'persist:browser' }));
  assert.ok(button('Browser profile: Default'));
  await click(button('Browser profile: Default'));
  assert.match(document.body.textContent!, /Open this page inWorkThis chat usesDefaultWork.*Manage profiles…/);
  const items = () => [...document.querySelectorAll('div')].filter((d) => !d.children.length || d.getAttribute('role'));
  await click(items().find((d) => d.textContent === 'Work'));
  assert.equal(app.paneTabs.length, 3);
  assert.deepEqual(
    { ...app.paneTabs[1], id: '' },
    { id: '', kind: 'browser', url: 'https://a.test/', title: 'A', browserPartition: `persist:browser-p-${WORK}`, ownerChat: 'c' },
  );
  assert.equal(app.paneActive, app.paneTabs[1].id);
  openInProfile('missing', null, 'default');
  openInProfile('z', null, 'default');
  assert.equal(app.paneTabs.length, 4);
  assert.equal(app.paneTabs[3].ownerChat, undefined);
  await click(button('Browser profile: Default'));
  await click(
    items()
      .filter((d) => d.textContent === 'Work')
      .at(-1),
  );
  assert.deepEqual(f.calls.slice(-2), [
    ['pickChat', 'c', WORK],
    ['toast', 'New tabs in this chat use Work. Open tabs keep theirs.'],
  ]);
  await click(button('Browser profile: Default'));
  f.answers.pickChat = { ok: false, message: 'That profile was deleted' };
  await click(
    items()
      .filter((d) => d.textContent === 'Work')
      .at(-1),
  );
  assert.deepEqual(f.calls.at(-1), ['toast', 'That profile was deleted', 'error']);
  await click(button('Browser profile: Default'));
  await click(items().find((d) => d.textContent === 'Manage profiles…'));
  assert.deepEqual(f.calls.at(-1), ['navigate', { name: 'settings', section: 'browser', find: 'Browser profiles' }]);
});

test('toolbar: a chat’s own storage is no profile, and with no chat there is nothing to set', async () => {
  f.state = profiles();
  await render(createElement(BrowserProfileButton, { tabId: 't', chatId: null, partition: 'mopilot-chat-a-12345678' }));
  await click(button('Browser profile: This chat'));
  assert.doesNotMatch(document.body.textContent!, /This chat uses/);
});

test('shared storage is Default’s once there are profiles to choose from', async () => {
  f.state = profiles();
  app.prefs = { browserStorage: 'shared' };
  await render(createElement(BrowserStorageRow));
  assert.match(box.textContent!, /Chats that use Default share its sign-ins and site data\./);
});

test('Storage says what a chat with no profile gets; permissions say which profile they are in', async () => {
  f.state = profiles();
  app.prefs = { browserStorage: 'session' };
  await render(createElement('div', null, createElement(BrowserStorageRow), createElement(BrowserWebPermissions)));
  assert.match(box.textContent!, /Chats with no profile get their own cookies and site data, cleared when the chat ends\./);
  assert.match(box.textContent!, /https:\/\/home\.test · CameraRemove/);
  assert.match(box.textContent!, /https:\/\/work\.test · Camera · Work/);
  await click(button('Remove https://work.test in Work'));
  assert.deepEqual(f.calls.at(-1), ['forget', 'https://work.test', WORK]);
  assert.doesNotMatch(box.textContent!, /work\.test/);
  assert.match(box.textContent!, /home\.test/);
  await click(button('Remove https://home.test'));
  assert.deepEqual(f.calls.at(-1), ['forget', 'https://home.test']);
});

test('a profile whose permissions answer nothing adds none', async () => {
  f.state = profiles({ profiles: [{ id: '33333333', name: 'Empty' }] });
  await render(createElement(BrowserWebPermissions));
  assert.doesNotMatch(box.textContent!, /Empty/);
  assert.match(box.textContent!, /home\.test/);
});

test('a tab keeps the profile main put its page in, from the bind and from later events', async () => {
  app.paneTabs = [{ id: 'p', kind: 'browser' }, { id: 'other' }];
  f.partition = `persist:browser-p-${WORK}`;
  const ref = { current: null };
  let bound = 0;
  const onBound = () => bound++;
  window.addEventListener(LOGINS_CHANGED, onBound);
  await render(
    createElement(ViewSurface, {
      handleRef: ref,
      paneId: 'p',
      url: 'about:blank',
      partition: undefined,
      storageChat: 'c',
      chatId: null,
      chat: null,
      tabKey: null,
      shown: false,
      onClosed: () => {},
    }),
  );
  assert.equal(f.calls.find((c: any[]) => c[0] === 'bind')[2].storageChat, 'c');
  // the key button is told the page has its view: what it read before then was Default's
  assert.equal(app.paneTabs[0].browserPartition, `persist:browser-p-${WORK}`);
  const tabs = app.paneTabs;
  await act(async () => f.event({ id: 3, type: 'dom-ready', state: { url: '', partition: f.partition }, detail: null }));
  await act(async () => f.event({ id: 3, type: 'dom-ready', state: null, detail: null }));
  assert.equal(app.paneTabs, tabs, 'unchanged');
  assert.equal(bound, 1);
  window.removeEventListener(LOGINS_CHANGED, onBound);
});

test('a pane tab’s storage: main’s word, else the setting of when the page started', async () => {
  let seen = '';
  const Probe = (p: { kept?: string; generation: number }) => {
    seen = usePanePartition(p.kept, 'c', p.generation);
    return null;
  };
  await render(createElement(Probe, { generation: 0 }));
  assert.equal(seen, 'persist:browser');
  app.prefs = { browserStorage: 'session' };
  await act(async () => root!.render(createElement(Probe, { generation: 0 })));
  assert.equal(seen, 'persist:browser');
  await act(async () => root!.render(createElement(Probe, { generation: 1 })));
  assert.match(seen, /^mopilot-chat-c-/);
  await act(async () => root!.render(createElement(Probe, { generation: 1, kept: 'persist:browser' })));
  assert.equal(seen, 'persist:browser');
  assert.equal(paneContext({ source: '', chromeChat: true, partition: seen }), null);
  assert.match(paneContext({ source: 'x', chromeChat: true, partition: seen })!, /Your Chrome/);
  assert.equal(paneContext({ source: 'x', chromeChat: false, partition: 'persist:browser-p-11111111' }), null);
  assert.match(paneContext({ source: 'x', chromeChat: false, partition: 'mopilot-chat-c-12345678' })!, /own storage/);
});

test('Import: "Into" is drawn only with profiles and names the one chosen', async () => {
  const target = { current: 'default' };
  f.state = profiles({ profiles: [] });
  await render(createElement(BrowserImportInto, { target, disabled: false }));
  assert.equal(box.innerHTML, '');
  await act(async () => root!.unmount());
  f.state = profiles();
  await render(createElement(BrowserImportInto, { target, disabled: false }));
  const select = document.querySelector('select[aria-label="Into"]') as any;
  await act(async () => {
    select.value = WORK;
    select.dispatchEvent(new window.Event('change', { bubbles: true }) as any);
  });
  assert.equal(target.current, WORK);
  assert.deepEqual(intoRequest(target.current), { profile: WORK });
  assert.deepEqual(intoRequest('default'), {});
  const { importErrorText } = await import('../src/lib/browserImport.ts');
  assert.equal(importErrorText('profile_deleted', 'Chrome'), 'That profile was deleted. Choose another one.');
  // deleted while the dialog is open: it stays chosen, so main refuses it instead of importing into Default
  for (const left of [[{ id: '22222222', name: 'Client' }], []]) {
    f.state = profiles({ profiles: left });
    await act(async () => f.listeners.forEach((cb: () => void) => cb()));
    await flush();
    assert.equal(target.current, WORK);
    const shown = document.querySelector('select[aria-label="Into"]') as any;
    assert.equal(shown.value, WORK);
    assert.equal(shown.selectedOptions[0].textContent, 'Deleted profile');
  }
});

test('a tab already in its profile is not written again', async () => {
  app.paneTabs = [{ id: 'p', kind: 'browser', browserPartition: 'persist:browser' }];
  f.partition = 'persist:browser';
  const tabs = app.paneTabs;
  const props = { handleRef: { current: null }, paneId: 'p', url: 'about:blank', chatId: null, chat: null, tabKey: null, shown: false };
  await render(createElement(ViewSurface, { ...props, partition: 'persist:browser', onClosed: () => {} }));
  assert.equal(app.paneTabs, tabs);
});
