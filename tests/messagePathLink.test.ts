// src/components/markdown/MessagePathLink.tsx: inline code becomes a path link (icon, accent text, the path menu) only once
// main finds a file or folder there; a click opens what is there, a Cmd-click a file's app, and plain code stays plain.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { remoteCwd } from '../src/lib/remotePaths.ts';
import { autoMock, render, settle, callsTo, moduleCalls, native } from './support/thread-kit.ts';

autoMock('src/session/open.ts', 'open');
autoMock('src/components/ui/FileMenu.tsx', 'menu', {
  useFileMenu: (path: string, { kind }: { kind?: string }) => ({
    target: { 'data-menu-for': path, 'data-menu-kind': kind ?? '', onContextMenu: () => moduleCalls.push(['menu:open', [path]]) },
    menu: h('span', { 'data-menu': path }),
  }),
});
const { InlineCodePath } = await import('../src/components/markdown/MessagePathLink.tsx');
const { resetMessagePaths } = await import('../src/lib/messagePaths.ts');

const answers: Record<string, any> = {
  '~/Downloads/MoPilot_film_v2/': { path: '/Users/me/Downloads/MoPilot_film_v2', kind: 'dir' },
  'MoPilot_film_9x16.mp4': { path: '/repo/MoPilot_film_9x16.mp4', kind: 'file' },
  'src/a.ts': { path: '/repo/src/a.ts', kind: 'file' },
};
native.fs = { messagePath: async (p: string) => answers[p] ?? null };
beforeEach(() => {
  resetMessagePaths();
  moduleCalls.length = 0;
});
const show = async (text: string) => {
  const v = await render(h(InlineCodePath, { text, cwd: '/repo' }));
  await settle();
  return v;
};

test('a folder that is there: a link with its icon and the text as written, the full path as its title; a click opens it', async () => {
  const v = await show('~/Downloads/MoPilot_film_v2/');
  const link = v.$('a.md-path')!;
  assert.equal(link.getAttribute('href'), '~/Downloads/MoPilot_film_v2/');
  assert.equal(link.title, '/Users/me/Downloads/MoPilot_film_v2');
  assert.equal(link.querySelector('svg')!.getAttribute('data-kind'), 'folder', 'the folder icon starts the link');
  assert.equal(link.querySelector('code')!.textContent, '~/Downloads/MoPilot_film_v2/');
  await settle(() => link.click());
  assert.deepEqual(callsTo('open:openMessagePath'), [
    ['~/Downloads/MoPilot_film_v2/', '/repo', { line: undefined, endLine: undefined }, false],
  ]);
  // the menu is the folder's: the shared path menu (FileMenu) adds Open folder and no default-app or contents items
  assert.equal(link.getAttribute('data-menu-kind'), 'dir');
  await v.unmount();
});

test("a file: its line goes to the opener, a Cmd-click asks for the file's app, the shared path menu is the file's", async () => {
  const v = await show('src/a.ts:12');
  const link = v.$('a.md-path')!;
  assert.equal(link.getAttribute('data-menu-for'), '/repo/src/a.ts');
  assert.equal(link.querySelector('svg')!.getAttribute('data-kind'), 'typescript', 'a reply path link starts with the type icon');
  assert.equal(link.title, '/repo/src/a.ts', 'its tooltip is the full path');
  await settle(() => link.dispatchEvent(new (link.ownerDocument.defaultView as any).MouseEvent('click', { bubbles: true, metaKey: true })));
  assert.deepEqual(callsTo('open:openMessagePath'), [['src/a.ts', '/repo', { line: 12, endLine: undefined }, true]]);
  assert.equal(link.getAttribute('data-menu-kind'), 'file', 'the menu offers the file items; the link adds none of its own');
  await v.unmount();
});

test('a cited range goes to the opener whole, so the file pane marks every line of it', async () => {
  const v = await show('src/a.ts#L5-L20');
  await settle(() => v.$('a.md-path')!.click());
  assert.deepEqual(callsTo('open:openMessagePath').at(-1), ['src/a.ts', '/repo', { line: 5, endLine: 20 }, false]);
  await v.unmount();
});

test('a bare file name in the chat folder is a link; code that names nothing there, or is no path, stays plain', async () => {
  const film = await show('MoPilot_film_9x16.mp4');
  assert.equal(film.$('a.md-path code')!.textContent, 'MoPilot_film_9x16.mp4');
  await film.unmount();
  for (const text of ['src/missing.ts', 'npm run build']) {
    const v = await show(text);
    assert.equal(v.$('a'), null, text);
    assert.equal(v.$('code')!.className, 'inline-code');
    await v.unmount();
  }
});

test("a click's lookup is the link's own: a file gone by the click turns the link back into plain code", async () => {
  const { lookupMessagePath } = await import('../src/lib/messagePaths.ts');
  const v = await show('MoPilot_film_9x16.mp4');
  delete answers['MoPilot_film_9x16.mp4'];
  await settle(() => v.$('a.md-path')!.click());
  // the real opener (src/session/open.ts) asks main again with what the click passed: the path as written
  const [text, cwd] = callsTo('open:openMessagePath')[0];
  await settle(() => lookupMessagePath(text, cwd));
  assert.equal(v.$('a'), null);
  assert.equal(v.$('code')!.textContent, 'MoPilot_film_9x16.mp4');
  answers['MoPilot_film_9x16.mp4'] = { path: '/repo/MoPilot_film_9x16.mp4', kind: 'file' };
  await v.unmount();
});

const showLink = async (href: string | undefined, cwd = '/repo') => {
  const { MessageLink } = await import('../src/components/markdown/MessagePathLink.tsx');
  const v = await render(h(MessageLink, { href, cwd, children: 'words' }));
  await settle();
  return v;
};

test('a Markdown link to a file that is there: the path menu on a right-click, with the file items; a click opens it as a link', async () => {
  const v = await showLink('src/a.ts#L12');
  const link = v.$('a')!;
  assert.equal(link.getAttribute('href'), 'src/a.ts#L12');
  assert.equal(link.title, 'src/a.ts#L12');
  assert.equal(link.textContent, 'words');
  assert.equal(link.getAttribute('data-menu-for'), '/repo/src/a.ts');
  await settle(() => link.click());
  const [href, cwd, , asUrl] = callsTo('open:openMessageLink')[0];
  assert.deepEqual([href, cwd, asUrl], ['src/a.ts#L12', '/repo', true]);
  assert.equal(link.getAttribute('data-menu-kind'), 'file');
  await v.unmount();
});

test('a Markdown link to a folder has the folder path menu', async () => {
  const v = await showLink('~/Downloads/MoPilot_film_v2/');
  assert.equal(v.$('a')!.getAttribute('data-menu-for'), '/Users/me/Downloads/MoPilot_film_v2');
  assert.equal(v.$('a')!.getAttribute('data-menu-kind'), 'dir');
  await v.unmount();
});

test('a web link, a file that is not there, a link on a machine and a link without an address have no path menu; the link stays the same element', async () => {
  const asked: string[] = [];
  const real = native.fs.messagePath;
  native.fs.messagePath = async (p: string) => (asked.push(p), real(p));
  for (const [href, cwd] of [
    ['https://example.com/src/a.ts', '/repo'],
    ['src/missing.ts', '/repo'],
    ['src/a.ts', remoteCwd('m1', '/repo')],
    [undefined, '/repo'],
  ] as const) {
    const v = await showLink(href, cwd);
    const link = v.$('a')!;
    assert.equal(link.getAttribute('data-menu-for'), null, String(href));
    assert.equal(v.$('[data-menu]'), null, String(href));
    await settle(() => link.click());
    await v.unmount();
  }
  // only the local path was looked up; the link with no address opens nothing
  assert.deepEqual(asked, ['src/missing.ts']);
  assert.deepEqual(
    callsTo('open:openMessageLink').map((c) => c[0]),
    ['https://example.com/src/a.ts', 'src/missing.ts', 'src/a.ts'],
  );
  native.fs.messagePath = real;
});

test('a link whose file appears gets the menu on the element it already was', async () => {
  const { lookupMessagePath } = await import('../src/lib/messagePaths.ts');
  const v = await showLink('later.md');
  const link = v.$('a')!;
  assert.equal(link.getAttribute('data-menu-for'), null);
  answers['later.md'] = { path: '/repo/later.md', kind: 'file' };
  await settle(() => lookupMessagePath('later.md', '/repo'));
  assert.equal(v.$('a'), link);
  assert.equal(link.getAttribute('data-menu-for'), '/repo/later.md');
  delete answers['later.md'];
  await v.unmount();
});

test('a link with a hover card of its own has no tooltip over it', async () => {
  const v = await showLink('https://github.com/a/b/pull/1');
  assert.equal(v.$('a')!.title, '');
  await v.unmount();
});
