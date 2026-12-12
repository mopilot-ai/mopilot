// A new chat on the Mac in any folder ("Other folder…"), for a Mac that offers folders.list: browse from home, paste a path (the Mac refuses what it may not open, in its own words), or pick a recent one; the start carries the folder instead of a project. A Mac that does not offer it shows the projects alone. The same for every agent: it is the start's folder.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { scripted, fakeMedia, menus } from './support/phone/m3';
import { deferred } from './support/async-scenarios';
import { mount, has, button, chip, tap, typeIn, row } from './support/phone/newchat-kit';

const hookPath = '../mobile/src/remote/useMacFolder';
const sheetPath = '../mobile/src/components/OtherFolderSheet';
const { forgetMacFolders, recentFolders, rememberMacFolder, RECENT_FOLDERS } = await import(hookPath);
const { OtherFolderSheet } = await import(sheetPath);
beforeEach(() => forgetMacFolders());

const SNAP = { phase: 'online', generation: 1, selectedPair: 'p', pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }], presence: {} };
const LIST = (p: { path?: string; query?: string }) => {
  if (p.path === '~/.ssh') throw Object.assign(new Error('Pick a folder inside your home folder.'), { code: 'forbidden' });
  const at = !p.path ? '/Users/du' : p.path.replace(/^~/, '/Users/du');
  const home = at === '/Users/du';
  const named = p.query ? [{ name: 'zeta', path: '/Users/du/zeta' }] : [{ name: 'code', path: '/Users/du/code' }];
  return {
    path: at,
    roots: [{ name: 'Home', path: '/Users/du' }],
    entries: home ? named : [],
    more: home && !p.query,
    ...(home && !p.query ? { total: 240 } : {}),
  };
};

function mac(offers: boolean) {
  return scripted((m, p) => {
    if (m === 'machine.hello')
      return {
        capabilities: { ...menus.hello.capabilities, methods: [...menus.hello.capabilities.methods, ...(offers ? ['folders.list'] : [])] },
      };
    if (m === 'projects.list') return { projects: [] };
    if (m === 'folders.list') return LIST(p);
    if (m === 'chat.start') return { chatId: 'codex:new' };
    return undefined;
  });
}
const starts = (calls: [string, any][]) => calls.filter(([m]) => m === 'chat.start').map(([, p]) => p);

test('browsing to a folder starts the chat there, with no project and no worktree, and it is offered again', async () => {
  const { runtime, calls } = mac(true);
  const screen = await mount(runtime, fakeMedia().media, {}, SNAP);
  await flush();
  await tap(chip(screen.host, 'Project'));
  await row('Other folder…');
  assert.match(document.body.textContent!, /Showing 1 of 240\. Find one by name\./);
  await row('code, /Users/du/code').catch(() => row('code'));
  await row('Use this folder');
  has(screen.host, /code/);
  await typeIn('fix it');
  await tap(button(screen.host, 'Start chat')!);
  const [start] = starts(calls);
  assert.deepEqual([start.folder, start.projectId, start.worktree], ['/Users/du/code', undefined, undefined]);
  assert.deepEqual(recentFolders('p'), ['/Users/du/code']);
});

test('a Mac without the method shows no project chip when it has no projects', async () => {
  const { runtime } = mac(false);
  const screen = await mount(runtime, fakeMedia().media, {}, SNAP);
  await flush();
  assert.equal(chip(screen.host, 'Project'), undefined);
});

test('options can arrive before a pair is selected without exposing a previously paired Mac’s recents', async () => {
  const { runtime } = mac(true);
  runtime.snapshot = () => ({ ...SNAP, selectedPair: null });
  rememberMacFolder('p', '/Users/du/other-mac');
  const v = await mount(runtime, fakeMedia().media, {}, SNAP);
  await tap(chip(v.host, 'Project'));
  await row('Other folder…');
  assert.doesNotMatch(document.body.textContent ?? '', /other-mac/);
});

test('Android Back dismisses Other folder and Project through the child sheets without leaving New chat', async (t) => {
  const g = globalThis as any;
  const previous = g.__phonePlatform;
  g.__phonePlatform = 'android';
  t.after(() => {
    g.__phonePlatform = previous;
  });
  const { runtime } = mac(true);
  const v = await mount(runtime, fakeMedia().media, {}, SNAP);
  const back = async () => {
    await act(async () => assert.equal(g.__phoneBackListeners.at(-1)(), true));
    await flush();
  };
  await tap(chip(v.host, 'Project'));
  await row('Other folder…');
  await back();
  assert.ok(chip(v.host, 'Project'));
  await tap(chip(v.host, 'Project'));
  await back();
  assert.ok(chip(v.host, 'Project'));
});

async function sheet(recent: string[], load: (p: any) => unknown = LIST) {
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const picked: string[] = [];
  let closed = 0;
  const render = async (source: (p: any) => unknown) => {
    const request = async (m: string, p: any) => (assert.equal(m, 'folders.list'), source(p));
    await act(async () =>
      root.render(
        createElement(OtherFolderSheet, { open: true, close: () => closed++, request, recent, pick: (f: string) => picked.push(f) }),
      ),
    );
  };
  await render(load);
  await flush();
  return { picked, closed: () => closed, render, done: () => act(async () => root.unmount()) };
}

test('a pasted path is asked of the Mac first: its refusal is said; one it opens is picked', async () => {
  const v = await sheet([]);
  await inputText('Paste a path', '~/.ssh');
  await row('Use this path');
  assert.match(document.body.textContent!, /Pick a folder inside your home folder\./);
  assert.deepEqual(v.picked, []);
  await inputText('Paste a path', ' ~/code ');
  await row('Use this path');
  assert.deepEqual([v.picked, v.closed()], [['/Users/du/code'], 1]);
  await v.done();
});

test('folder entry handles load failure and the return key', async () => {
  const v = await sheet([], (p) => {
    if (!p.path) throw new Error('This Mac could not list your home.');
    return LIST(p);
  });
  const enter = async () => {
    const field = document.querySelector<HTMLInputElement>('input[placeholder="Paste a path"]')!;
    field.focus();
    await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await flush();
  };
  assert.match(document.body.textContent ?? '', /This Mac could not list your home/);
  await enter();
  assert.deepEqual(v.picked, [], 'an empty field cannot pick Home');
  await inputText('Paste a path', '~/code');
  await enter();
  assert.deepEqual(v.picked, ['/Users/du/code']);
  await v.done();
});

test('back from a subfolder returns to the home listing without dismissing the picker', async () => {
  const v = await sheet([], (p) =>
    p.path
      ? LIST(p)
      : {
          ...LIST(p),
          entries: [{ name: '/Users/du/code', path: '/Users/du/code' }],
        },
  );
  await row('/Users/du/code');
  assert.match(document.body.textContent ?? '', /Use this folder/);
  await row('Back');
  assert.ok(button(document.body, '/Users/du/code'));
  assert.equal(v.closed(), 0);
  assert.deepEqual(v.picked, []);
  await v.done();
});

test('dismissing the sheet discards a pasted path whose validation has not answered', async () => {
  const pending = deferred<unknown>();
  const recent = '/Users/du/recent';
  const v = await sheet([recent], (p) => (p.path === '~/old' ? pending.promise : LIST(p)));
  await inputText('Paste a path', '~/old');
  await row('Use this path');
  await row('Dismiss');
  // The native exit animation keeps its controls mounted briefly.
  await inputText('Paste a path', '~/late');
  await row('Use this path');
  await row(recent);
  await act(async () => pending.resolve(LIST({ path: '~/old' })));
  assert.deepEqual([v.picked, v.closed()], [[], 1]);
  await v.done();
});

test('a newer paste wins if a previous result returns last', async () => {
  const pending = deferred<unknown>();
  const v = await sheet([], (p) => (p.path === '~/old' ? pending.promise : LIST(p)));
  await inputText('Paste a path', '~/old');
  await row('Use this path');
  await inputText('Paste a path', '~/new');
  await row('Use this path');
  await act(async () => pending.resolve(LIST({ path: '~/old' })));
  assert.deepEqual([v.picked, v.closed()], [['/Users/du/new'], 1]);
  await v.done();
});

test('replacing the connection drops a pending error and leaves the new connection directory choices alone', async () => {
  const pending = deferred<unknown>();
  const v = await sheet([], (p) => (p.path === '~/old' ? pending.promise : LIST(p)));
  await inputText('Paste a path', '~/old');
  await row('Use this path');
  await v.render(LIST);
  await act(async () => pending.reject(new Error('Old computer replied late')));
  assert.doesNotMatch(document.body.textContent!, /Old computer replied late/);
  assert.deepEqual([v.picked, v.closed()], [[], 0]);
  await v.done();
});

test('Home and a listing without a resolved path cannot become a launch folder', async () => {
  const v = await sheet([], (p) => (p.path === '~/unresolved' ? { ...LIST(p), path: null } : LIST(p)));
  await inputText('Paste a path', '~');
  await row('Use this path');
  assert.match(document.body.textContent!, /not the home folder itself/);
  await inputText('Paste a path', '~/unresolved');
  await row('Use this path');
  assert.match(document.body.textContent!, /Couldn't verify this folder/);
  assert.deepEqual(v.picked, []);
  await v.done();
});

test('a crowded folder is narrowed by name on the Mac, and another folder starts unnarrowed', async () => {
  const v = await sheet([]);
  await inputText('Find a folder here', ' zeta ');
  await row('Find');
  assert.match(document.body.textContent!, /zeta/);
  assert.doesNotMatch(document.body.textContent!, /Showing /);
  await row('zeta, /Users/du/zeta').catch(() => row('zeta'));
  assert.equal(document.querySelector('input[placeholder="Find a folder here"]'), null);
  await v.done();
});

test('a recent folder is picked at once, and each computer keeps its newest few', async () => {
  for (let i = 0; i <= RECENT_FOLDERS; i++) rememberMacFolder('p', `/Users/du/${i}`);
  rememberMacFolder('p', '/Users/du/1');
  assert.deepEqual(recentFolders('p').slice(0, 2), ['/Users/du/1', `/Users/du/${RECENT_FOLDERS}`]);
  assert.equal(recentFolders('p').length, RECENT_FOLDERS);
  assert.deepEqual(recentFolders(null), []);
  const v = await sheet(['/Users/du/web']);
  await row('/Users/du/web');
  assert.deepEqual(v.picked, ['/Users/du/web']);
  rememberMacFolder(null, '/Users/du/unowned');
  assert.deepEqual(recentFolders(null), ['/Users/du/unowned']);
  assert.ok(!recentFolders('p').includes('/Users/du/unowned'));
  await v.done();
});
