// The recent-chats switcher: visit order, holding the modifier, what may be listed, and the list on screen.
import { window } from './support/dom.ts';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { installNative } = await import('../src/lib/native.ts');
const { fakeNative } = await import('./support/ports/native.ts');
installNative(fakeNative({}));
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { useStore } = await import('../src/store/core.ts');
const s = await import('../src/lib/recentSwitcher.ts');
const { RecentChatSwitcher } = await import('../src/components/RecentChatSwitcher.tsx');

const chat = (id: string, more = {}) => ({ id, name: `Chat ${id}`, preview: '', cwd: '/work/app', updatedAt: 1, turns: [], ...more });
const state = () => s.useRecentSwitcher.getState();
const key = (type: string, name: string) =>
  act(async () => void window.dispatchEvent(new window.KeyboardEvent(type, { key: name, cancelable: true })));
const openChat = () => (useStore.getState().route as { id?: string }).id;
const show = (id: string) => act(async () => useStore.setState({ route: { name: 'thread', id } }));
const press = (dir: 1 | -1, held: string | null = 'Control') => act(async () => s.pressRecent(dir, held));
const wait = () => act(() => new Promise((r) => setTimeout(r, s.SHOW_AFTER_MS + 30)));
const rows = () => [...document.querySelectorAll('.recent-switcher-row')] as HTMLElement[];
const names = () => rows().map((r) => r.querySelector('.recent-switcher-title')!.textContent);

async function mounted(ids: string[], more: Record<string, object> = {}) {
  window.sessionStorage.clear();
  useStore.setState({
    threads: Object.fromEntries(['a', 'b', 'c'].map((id) => [id, chat(id, more[id])])) as never,
    claudeArchived: {},
    momoChats: {},
    botChats: {},
    route: { name: 'home' },
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(createElement(RecentChatSwitcher)));
  for (const id of ids) await show(id);
  return () =>
    act(async () => {
      root.unmount();
      host.remove();
    });
}

test('a quick press flips to the chat visited before, without showing the list', async () => {
  const done = await mounted(['a', 'b']);
  assert.deepEqual(s.visitOrder(), ['b', 'a']);
  await press(1);
  assert.equal(rows().length, 0);
  await key('keyup', 'Shift');
  assert.ok(state().ids, 'another key released changes nothing');
  await key('keyup', 'Control');
  assert.equal(openChat(), 'a');
  assert.equal(state().ids, null);
  await done();
});

test('held: the list shows, Tab and Shift-Tab wrap, Escape keeps the chat, blur cancels', async () => {
  const done = await mounted(['a', 'b', 'c']);
  await press(1);
  await wait();
  assert.deepEqual(names(), ['Chat c', 'Chat b', 'Chat a']);
  assert.equal(rows()[1].getAttribute('aria-selected'), 'true');
  assert.equal(rows()[0].querySelector('.recent-switcher-project')!.textContent, 'app');
  await press(1);
  assert.equal(rows()[2].getAttribute('aria-selected'), 'true');
  await press(1);
  assert.equal(rows()[0].getAttribute('aria-selected'), 'true');
  await press(-1);
  assert.equal(rows()[2].getAttribute('aria-selected'), 'true');
  await key('keydown', 'x');
  await key('keydown', 'Escape');
  assert.equal(rows().length, 0);
  await key('keyup', 'Control');
  assert.equal(openChat(), 'c');
  await press(-1);
  assert.equal(state().at, 2);
  await act(async () => void window.dispatchEvent(new window.Event('blur')));
  assert.equal(state().ids, null);
  assert.equal(openChat(), 'c');
  await done();
});

test('a click opens; a context menu from a Control-click does nothing more', async () => {
  const done = await mounted(['a', 'b', 'c']);
  await press(1);
  await wait();
  await act(async () => void rows()[2].dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }) as never));
  await act(async () => void rows()[2].dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }) as never));
  assert.equal(openChat(), 'a');
  assert.equal(rows().length, 0);
  s.commitRecent();
  assert.equal(openChat(), 'a');
  await done();
});

test('archived chats drop out while the list is open; MoMo and temporary chats never show', async () => {
  const done = await mounted(['a', 'b', 'c']);
  await press(1);
  await wait();
  await act(async () => useStore.setState({ claudeArchived: { b: 1 } as never }));
  assert.deepEqual(names(), ['Chat c', 'Chat a']);
  await press(1);
  await act(async () => useStore.setState({ claudeArchived: { a: 1, b: 1, c: 1 } as never }));
  assert.equal(rows().length, 0);
  await press(1);
  assert.equal(state().ids, null, 'nothing left to step through');
  await done();
  const again = await mounted(['a', 'b', 'c'], { a: { ephemeral: true } });
  await act(async () => useStore.setState({ momoChats: { b: 'x' } as never }));
  await press(1);
  assert.equal(state().ids, null, 'one chat left opens nothing');
  await again();
});

test('from a page that is no chat, and with no key held', async () => {
  const done = await mounted(['a', 'b']);
  await act(async () => useStore.setState({ route: { name: 'home' } }));
  await press(1, null);
  assert.equal(openChat(), 'b');
  await act(async () => useStore.setState({ route: { name: 'home' } }));
  await press(-1, null);
  assert.equal(openChat(), 'a');
  await press(1, null);
  assert.equal(openChat(), 'b');
  await done();
  s.pressRecent(1, null);
  s.commitRecent();
});

test('a row names the folder of its chat, and nothing for a chat with none', async () => {
  const done = await mounted(['a', 'b'], { a: { cwd: '' } });
  await press(1);
  await wait();
  assert.equal(rows()[1].querySelector('.recent-switcher-project'), null);
  await act(async () => useStore.setState({ savedProjects: [{ id: 'p', name: 'Saved app', roots: [{ path: '/work/app' }] }] as never }));
  assert.equal(rows()[0].querySelector('.recent-switcher-project')!.textContent, 'Saved app');
  await act(async () => useStore.setState({ savedProjects: [] }));
  await act(async () => s.closeRecent());
  await done();
});

test('a visit order that cannot be read or kept is empty, never an error', () => {
  window.sessionStorage.setItem('mopilot.visitOrder', '{"not":"a list"}');
  assert.deepEqual(s.visitOrder(), []);
  window.sessionStorage.setItem('mopilot.visitOrder', '[');
  assert.deepEqual(s.visitOrder(), []);
  const real = window.sessionStorage.setItem.bind(window.sessionStorage);
  Object.defineProperty(window.sessionStorage, 'setItem', {
    configurable: true,
    value: () => {
      throw new Error('full');
    },
  });
  s.visit('z');
  Object.defineProperty(window.sessionStorage, 'setItem', { configurable: true, value: real });
});

test('a chat of its own folder or the home folder names no project; a worktree chat names its repo', async () => {
  useStore.setState({ home: '/Users/sam', savedProjects: [] });
  const done = await mounted(['a', 'b', 'c'], {
    a: { cwd: '/Users/sam/Documents/MoPilot/2026-01-02/gamma-question' },
    b: { cwd: '/Users/sam' },
    c: { cwd: '/Users/sam/.codex/worktrees/1a2b/app' },
  });
  await press(1);
  await wait();
  const project = (title: number) => rows()[title].querySelector('.recent-switcher-project')?.textContent;
  assert.deepEqual([project(1), project(2)], [undefined, undefined]);
  await act(async () => useStore.setState({ savedProjects: [{ id: 'p', name: 'Saved app', roots: [{ path: '/work/app' }] }] as never }));
  assert.equal(project(0), 'Saved app');
  await act(async () => useStore.setState({ savedProjects: [] }));
  await act(async () => s.closeRecent());
  await done();
});

test('the list is a child of the body that the browser pane hides its page for, and only the pick is highlighted', async () => {
  const { OVERLAY_SELECTOR } = await import('../src/lib/browserView.ts');
  const done = await mounted(['a', 'b']);
  await press(1);
  await wait();
  const list = document.querySelector('.recent-switcher')!;
  assert.equal(list.parentElement, document.body);
  assert.ok(list.matches(OVERLAY_SELECTOR));
  const css = readFileSync(new URL('../src/styles/app/moving-around.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.recent-switcher-row:hover/);
  await act(async () => s.closeRecent());
  await done();
});
