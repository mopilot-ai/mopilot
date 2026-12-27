// The one file: address a browser tab may show: a local .html file the user clicked, handed out by main (localPages.cjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setup } from './support/browser-view-fixture.ts';

const require = createRequire(import.meta.url);
const { allowLocalPage, isPaneAddress } = require('../electron/capabilities/browser/localPages.cjs');
const { register } = require('../electron/app/ipc/browserData.cjs');
const { registerPaneNavigation } = require('../electron/capabilities/browser/paneNavigation.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-pages-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const page = path.join(dir, 'a b.html');
fs.writeFileSync(page, '<p>hi</p>');
fs.writeFileSync(path.join(dir, 'x.txt'), 'x');
fs.mkdirSync(path.join(dir, 'd.html'));
const isFile = (f: string) => fs.statSync(f).isFile();

test('only an existing absolute .html/.htm file is allowed, and only its own address then loads', () => {
  const other = pathToFileURL(path.join(dir, 'x.txt')).href;
  assert.equal(isPaneAddress(pathToFileURL(page).href), false, 'not before the click');
  assert.equal(allowLocalPage(page, isFile), pathToFileURL(page).href);
  for (const bad of [path.join(dir, 'x.txt'), path.join(dir, 'd.html'), path.join(dir, 'gone.html'), 'rel.html', 7, null])
    assert.equal(allowLocalPage(bad, isFile), null);
  assert.equal(isPaneAddress(pathToFileURL(page).href), true);
  assert.equal(isPaneAddress(pathToFileURL(page).href + '#top'), true);
  assert.equal(isPaneAddress(other), false);
  assert.equal(isPaneAddress('file:///etc/passwd'), false);
  assert.equal(isPaneAddress('https://a.test/'), true);
  assert.equal(isPaneAddress('javascript:alert(1)'), false);
  assert.equal(isPaneAddress(undefined), false);
});

test("a page whose scripts come from its dev server's root is refused as needing that server, and its address never loads", () => {
  const read = (f: string) => fs.readFileSync(f, 'utf8');
  const entry = path.join(dir, 'entry.html');
  // a Vite entry, as this repository's own index.html is: /src/launch.ts is the server's root, the disk's root as a file
  fs.writeFileSync(entry, '<div id="root">Opening…</div>\n<script type="module" src="/src/launch.ts"></script>');
  assert.deepEqual(allowLocalPage(entry, isFile, read), { needsServer: true });
  assert.equal(isPaneAddress(pathToFileURL(entry).href), false);
  // a relative or file: <base> leaves root paths on the disk
  for (const base of ['./', 'file:///x/']) {
    const f = path.join(dir, 'disk-base.html');
    fs.writeFileSync(f, `<base href="${base}"><script type="module" src="/src/main.ts"></script>`);
    assert.deepEqual(allowLocalPage(f, isFile, read), { needsServer: true }, base);
  }
  for (const [name, html] of [
    ['rel.html', '<script src="./app.js"></script><script src="app.js"></script>'],
    ['cdn.html', '<script src="//cdn.test/x.js"></script><script src="https://unpkg.test/y.js"></script>'],
    ['inline.html', '<script>document.body.textContent = "/x"</script><link rel="stylesheet" href="/s.css">'],
    ['based.html', '<base href="http://localhost:5173/"><script type="module" src="/src/main.ts"></script>'],
  ]) {
    const f = path.join(dir, name);
    fs.writeFileSync(f, html);
    assert.equal(allowLocalPage(f, isFile, read), pathToFileURL(f).href, name);
  }
  // a read that fails says nothing about the page: it loads as before
  const failing = path.join(dir, 'unread.html');
  fs.writeFileSync(failing, '<p>x</p>');
  assert.equal(
    allowLocalPage(failing, isFile, () => {
      throw new Error('EACCES');
    }),
    pathToFileURL(failing).href,
  );
});

test("the IPC refuses this repository's own index.html (the app's shell, which never starts from file:)", () => {
  const handlers = new Map<string, (...a: any[]) => unknown>();
  register({ handle: (c: string, f: (...a: any[]) => unknown) => handlers.set(c, f) } as any, { data: {}, broadcastAll() {} } as any);
  const shell = path.resolve(import.meta.dirname, '..', 'index.html');
  assert.deepEqual(handlers.get('browser:allowLocalPage')!({}, shell), { needsServer: true });
  assert.equal(isPaneAddress(pathToFileURL(shell).href), false);
});

test('the IPC answers the address; a tab loads it, and any other file: address is still refused', () => {
  const handlers = new Map<string, (...a: any[]) => unknown>();
  register({ handle: (c: string, f: (...a: any[]) => unknown) => handlers.set(c, f) } as any, { data: {}, broadcastAll() {} } as any);
  assert.equal(handlers.get('browser:allowLocalPage')!({}, page), pathToFileURL(page).href);
  assert.equal(handlers.get('browser:allowLocalPage')!({}, '/etc/passwd'), null);
  const { views, sender } = setup();
  const href = pathToFileURL(page).href;
  const e = views.bind('p-local', sender, { url: href });
  assert.ok(e && 'id' in e);
  assert.equal(views.bind('p-other', sender, { url: 'file:///etc/passwd' }), null);
  const entry = views.create();
  views.nav(entry.id, sender, 'load', href);
  assert.throws(() => views.nav(entry.id, sender, 'load', 'file:///etc/passwd'), /http and https/);
});

test('the legacy guest navigation loads the allowed page and refuses other files', () => {
  const handlers = new Map<string, (...a: any[]) => any>();
  const loaded: string[] = [];
  const wc = { emit() {}, loadURL: (u: string) => loaded.push(u) };
  registerPaneNavigation(
    { handle: (c: string, f: any) => handlers.set(c, f) } as any,
    {
      page: () => wc,
      create() {},
      chatOf: (c: unknown) => c,
      ownerOf() {},
    } as any,
  );
  const nav = handlers.get('browser:navigateGuest')!;
  nav({ sender: {} }, 1, 'loadURL', pathToFileURL(page).href);
  assert.throws(() => nav({ sender: {} }, 1, 'loadURL', 'file:///etc/passwd'), /http and https/);
  assert.deepEqual(loaded, [pathToFileURL(page).href]);
});

test('the legacy guest navigation: a download is no failed load, any other rejection is', async () => {
  const handlers = new Map<string, (...a: any[]) => any>();
  let answer = 'ERR_FAILED (-2) loading';
  const wc = { emit() {}, loadURL: () => Promise.reject(new Error(answer)) };
  registerPaneNavigation(
    { handle: (c: string, f: any) => handlers.set(c, f) } as any,
    { page: () => wc, create() {}, chatOf: (c: unknown) => c, ownerOf() {} } as any,
  );
  const nav = handlers.get('browser:navigateGuest')!;
  const { noteDownload } = require('../electron/capabilities/browser/downloadNavigations.cjs');
  noteDownload(wc, ['https://a.test/file.bin']);
  assert.equal(await nav({ sender: {} }, 1, 'loadURL', 'https://a.test/file.bin'), undefined);
  answer = 'ERR_CONNECTION_REFUSED (-102)';
  await assert.rejects(nav({ sender: {} }, 1, 'loadURL', 'https://a.test/'), /REFUSED/);
});
