// Settings → opencode or Antigravity → Terminal chats (src/components/harness/basic/TerminalChats.tsx): the agent's own chats
// no MoPilot chat holds, each with an Add; a list with none shows nothing.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { $, $$, click, flush, mockTsx, mount } from './support/composer-kit.ts';

const toasts: any[] = [];
const navigated: any[] = [];
let reloads = 0;
let listed: Promise<any> | any[] = [];
let adopt: (h: string, id: string) => Promise<any> = async () => ({ key: 'acp:opencode:new' });
const asked: any[] = [];

installNativeStub({
  acp: {
    nativeList: (h: string) => (asked.push(['list', h]), Promise.resolve(listed)),
    adopt: (h: string, id: string) => (asked.push(['adopt', h, id]), adopt(h, id)),
  },
});
mock.module('../src/store/core.ts', { namedExports: { toast: (...a: any[]) => toasts.push(a) } });
mock.module('../src/store/panes.ts', { namedExports: { navigate: (...a: any[]) => navigated.push(a) } });
mock.module('../src/session/harness/acp.ts', { namedExports: { loadAcpThreads: async () => void reloads++ } });
const { createElement: h } = await import('react');
mockTsx(new URL('../src/components/pages/Settings.tsx', import.meta.url), {
  Group: ({ title, children }: any) => h('section', { 'data-group': title }, children),
  Row: ({ title, desc, children }: any) => h('div', { className: 'row' }, h('b', null, title), h('i', null, desc), children),
});
const { TerminalChats, ADOPTABLE } = await import('../src/components/harness/basic/TerminalChats.tsx');

beforeEach(() => {
  toasts.length = navigated.length = asked.length = 0;
  reloads = 0;
  adopt = async () => ({ key: 'acp:opencode:new' });
});

const session = (id: string, title: string | null, cwd: string | null, updatedAt: number) => ({ id, title, cwd, updatedAt });

test('only opencode and Antigravity offer terminal chats', () => {
  assert.deepEqual([...ADOPTABLE].sort(), ['antigravity', 'opencode']);
});

test('a list with none, or one that cannot be read, shows nothing', async () => {
  listed = [];
  const a = await mount(h(TerminalChats, { harness: 'opencode' }));
  await flush();
  assert.equal($('[data-group]'), null);
  await a.unmount();
  listed = Promise.reject(new Error('locked'));
  const b = await mount(h(TerminalChats, { harness: 'opencode' }));
  await flush();
  assert.equal($('[data-group]'), null);
  await b.unmount();
});

test('the chats are listed with their folder and age; Add puts one in the sidebar and offers to open it', async () => {
  listed = [session('s1', 'Fix the bug', '/repo/app', Date.now() - 5 * 60_000), session('s2', null, null, 0)];
  const m = await mount(h(TerminalChats, { harness: 'opencode' }));
  await flush();
  assert.deepEqual(
    $$('.row b').map((e) => e.textContent),
    ['Fix the bug', 'Untitled chat'],
  );
  assert.deepEqual(
    $$('.row i').map((e) => e.textContent),
    ['app · 5m', ''],
  );
  await click($$('button')[0]);
  await flush();
  assert.deepEqual(asked.at(-1), ['adopt', 'opencode', 's1']);
  assert.equal(reloads, 1);
  assert.equal($$('.row').length, 1, 'it leaves the list');
  assert.equal(toasts[0][0], 'Added to your chats');
  toasts[0][2].action.run();
  assert.deepEqual(navigated, [[{ name: 'thread', id: 'acp:opencode:new' }]]);
  await m.unmount();
});

test('a refusal or a failed call says so and keeps the chat listed', async () => {
  listed = [session('s1', 'A', '/r', 1)];
  adopt = async () => ({ error: "Its messages can't be read" });
  const m = await mount(h(TerminalChats, { harness: 'antigravity' }));
  await flush();
  await click($('button'));
  await flush();
  assert.deepEqual(toasts.at(-1), ["Couldn't add it: Its messages can't be read", 'error']);
  adopt = async () => {
    throw new Error('ipc down');
  };
  await click($('button'));
  await flush();
  assert.match(toasts.at(-1)[0], /Couldn't add it: .*ipc down/);
  assert.equal($$('.row').length, 1);
  assert.equal(reloads, 0);
  await m.unmount();
});
