// Where a plain click on a local file goes (src/session/open.ts openMessagePath): a page in the browser tab, a file with no
// preview in Finder, everything else in the file pane; Cmd-click, remote chats and missing files keep their routes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { remoteCwd } from '../src/lib/remotePaths.ts';

const calls: unknown[][] = [];
(globalThis as any).__openCalls = calls;
const stub = (source: string) => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true });
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/src/session/open.ts')) {
      if (['../lib/paths', '../lib/platform', '../store/split'].includes(specifier)) return next(specifier + '.ts', context);
      if (specifier === '../lib/native')
        return stub(
          'export const native = { browser: { allowLocalPage: async p => { if (globalThis.__allowFails) throw new Error("main down"); return globalThis.__allowNull ? null : globalThis.__needsServer ? { needsServer: true } : "file://" + p; } }, shell: { reveal: p => (globalThis.__openCalls.push(["reveal", p]), Promise.resolve()), openPath: p => (globalThis.__openCalls.push(["finder", p]), ""), openExternal: u => (globalThis.__openCalls.push(["external", u]), Promise.resolve()) } };',
        );
      // main's answer as a fake: an absolute path joins nothing, a trailing slash is a folder, a path in __gone is not
      // there, and one in __shown is a script or an app
      if (specifier === '../lib/messagePaths')
        return stub(
          'export const lookupMessagePath = async (p, cwd) => { const abs = /^\\//.test(p) ? p : cwd + "/" + p; if ((globalThis.__gone ?? []).includes(abs)) return null; const at = abs.replace(/\\/+$/, ""); return { path: at, kind: at === abs ? "file" : "dir", opens: !(globalThis.__shown ?? []).includes(at) }; };',
        );
      if (specifier === '../store/core')
        return stub(
          'export const useStore = { getState: () => ({ prefs: { openDestination: "finder" }, route: globalThis.__route ?? { name: "thread", id: "t" } }) }; export const toast = (...a) => globalThis.__openCalls.push(["toast", ...a]); export const toastFailure = (what) => (e) => globalThis.__openCalls.push(["toast", `${what}: ${e.message}`, "error"]);',
        );
      if (specifier === '../store/panes')
        return stub(
          'export const openPaneTab = (kind, tab) => globalThis.__openCalls.push([kind, tab]); export const navigate = (r) => globalThis.__openCalls.push(["navigate", r.name]);',
        );
    }
    if (context.parentURL?.endsWith('/src/store/split.ts') && specifier === '../lib/docked') return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { fileOpenRoute, openMessageLink, openMessagePath } = await import('../src/session/open.ts');

test('a plain click routes a file by type: a page in the browser, no preview in Finder, the rest in the file pane', async () => {
  calls.length = 0;
  await openMessagePath('/repo/site/index.html', '/repo');
  await openMessagePath('/repo/a.HTM', '/repo');
  await openMessagePath('/repo/dist/app.zip', '/repo');
  await openMessagePath('/repo/deck.key', '/repo');
  for (const p of ['doc.pdf', 'pic.png', 'README.md', 'src/a.ts', 'clip.mp4', 'sheet.xlsx', 'memo.docx'])
    await openMessagePath(`/repo/${p}`, '/repo');
  assert.deepEqual(calls.slice(0, 4), [
    ['browser', { url: 'file:///repo/site/index.html', title: 'index.html' }],
    ['browser', { url: 'file:///repo/a.HTM', title: 'a.HTM' }],
    ['reveal', '/repo/dist/app.zip'],
    ['reveal', '/repo/deck.key'],
  ]);
  assert.deepEqual(
    calls.slice(4).map((c) => [c[0], (c[1] as any).title]),
    ['doc.pdf', 'pic.png', 'README.md', 'a.ts', 'clip.mp4', 'sheet.xlsx', 'memo.docx'].map((t) => ['file', t]),
  );
});

test('a page cited at a line is source, a Cmd-click opens the default app, a remote chat and a missing page keep their routes', async () => {
  calls.length = 0;
  await openMessagePath('/repo/index.html', '/repo', { line: 4 });
  await openMessagePath('/repo/index.html', '/repo', {}, true);
  await openMessagePath('/repo/dist/app.zip', '/repo', {}, true);
  (globalThis as any).__gone = ['/repo/gone.html'];
  try {
    await openMessagePath('/repo/gone.html', '/repo');
  } finally {
    delete (globalThis as any).__gone;
  }
  await openMessagePath('/srv/app/index.html', remoteCwd('m1', '/srv/app'));
  await openMessagePath('/repo/src/', '/repo');
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['file', 'finder', 'finder', 'toast', 'file', 'finder'],
  );
  assert.equal((calls[0][1] as any).line, 4);
  assert.equal(fileOpenRoute('/a/b.html'), 'browser');
  for (const name of ['/a/b.rtf', '/a/b.odt', '/a/b.ods', '/a/b.epub', '/a/b.db']) assert.equal(fileOpenRoute(name), 'pane');
});

test('a page that needs its dev server opens as source in the file pane and says why, never as a dead page', async () => {
  calls.length = 0;
  (globalThis as any).__needsServer = true;
  try {
    await openMessagePath('index.html', '/repo');
  } finally {
    delete (globalThis as any).__needsServer;
  }
  assert.deepEqual(calls, [
    ['toast', "index.html loads its scripts from a dev server, so it can't open as a page from the disk. Showing its source.", 'info'],
    ['file', { path: '/repo/index.html', line: 1, endLine: undefined, cwd: '/repo', title: 'index.html' }],
  ]);
});

test('a page main refuses opens in the file pane, and one it fails on says why', async () => {
  calls.length = 0;
  (globalThis as any).__allowNull = true;
  try {
    await openMessagePath('/repo/index.html', '/repo');
  } finally {
    delete (globalThis as any).__allowNull;
  }
  (globalThis as any).__allowFails = true;
  try {
    await openMessagePath('/repo/index.html', '/repo');
  } finally {
    delete (globalThis as any).__allowFails;
  }
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['file', 'toast'],
  );
  assert.equal(calls[1][1], "Couldn't open index.html: main down");
});

test('where no side pane stands, a link and a file open outside and a file on a machine brings Home with it', async () => {
  calls.length = 0;
  Object.assign(globalThis, { __route: { name: 'momo' }, __shown: ['/repo/setup.command', '/repo/out/MyApp.app'] });
  try {
    openMessageLink('https://example.com/a', '/repo');
    openMessageLink('https://example.com/b', '/repo', { metaKey: true, ctrlKey: true });
    for (const p of ['README.md', 'index.html', 'dist/app.zip', 'setup.command', 'out/MyApp.app/', 'src/'])
      await openMessagePath(`/repo/${p}`, '/repo');
    await openMessagePath('/srv/app/a.ts', remoteCwd('m1', '/srv/app'));
  } finally {
    delete (globalThis as any).__route;
    delete (globalThis as any).__shown;
  }
  assert.deepEqual(
    calls.map((c) => (typeof c[1] === 'string' ? c.slice(0, 2) : [c[0]])),
    [
      ['external', 'https://example.com/a'],
      ['external', 'https://example.com/b'],
      ['finder', '/repo/README.md'],
      ['finder', '/repo/index.html'],
      ['reveal', '/repo/dist/app.zip'],
      // a script or an app would run: it is shown where it is
      ['reveal', '/repo/setup.command'],
      ['reveal', '/repo/out/MyApp.app'],
      ['finder', '/repo/src'],
      ['file'],
      ['navigate', 'home'],
    ],
  );
});

test('Quick Chat has nothing beside its chat: a link opens outside, and a file on a machine says where it opens', async () => {
  calls.length = 0;
  (globalThis as any).location = { hash: '#mini' };
  try {
    openMessageLink('https://example.com/a', '/repo');
    await openMessagePath('/srv/app/a.ts', remoteCwd('m1', '/srv/app'));
  } finally {
    delete (globalThis as any).location;
  }
  openMessageLink('https://example.com/a', '/repo');
  assert.deepEqual(
    calls.map((c) => c.slice(0, 2)),
    [
      ['external', 'https://example.com/a'],
      ['toast', 'That file is on another machine. Open this chat in the app to see it.'],
      ['browser', { url: 'https://example.com/a', title: 'https://example.com/a' }],
    ],
  );
});
