// The chat scroll surface's JavaScript side with a stand-in for the native views: their props and events, a pin that comes before its row's mark and another chat starting clean.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));

// what the stand-in native views saw
const seen = { surface: [] as any[], dock: [] as any[], marks: [] as string[], calls: [] as string[] };
let present = true;
const React = require('react');
class FakeSurface extends React.Component<any> {
  pin = async (id: string) => void seen.calls.push(`pin ${id}`);
  toEnd = async () => void seen.calls.push('toEnd');
  scrollTo = async (y: number) => void seen.calls.push(`scrollTo ${y}`);
  // its first layout: the native view says its mode
  componentDidMount() {
    queueMicrotask(() => this.props.onState?.({ nativeEvent: { following: true, away: false, mode: 'following' } }));
  }
  render() {
    seen.surface.push(this.props);
    return createElement('div', { 'data-surface': this.props.chat }, this.props.children);
  }
}
const FakeDock = (props: any) => {
  seen.dock.push(props);
  return createElement('div', { 'data-dock': '' }, props.children);
};
const FakeMark = (props: any) => {
  seen.marks.push(props.markId);
  return createElement('i', { 'data-mark': props.markId });
};
mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, {
  namedExports: {
    requireNativeModule: () => {
      if (!present) throw new Error('no such module');
      return {};
    },
    requireNativeView: (_module: string, view: string) => {
      if (!present) throw new Error('no such view');
      return { ChatSurfaceView: FakeSurface, KeyboardDockView: FakeDock, ChatMarkView: FakeMark }[view];
    },
  },
});
const nativePath = '../mobile/src/chat/chatSurfaceNative';
const hookPath = '../mobile/src/chat/useChatSurface';
const viewPath = '../mobile/src/chat/ChatSurface';
const { nativeChatSurface, setNativeChatSurface } = await import(nativePath);
const { useChatSurface } = await import(hookPath);
const { ChatSurface, KeyboardDock, ChatMark } = await import(viewPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  seen.surface = [];
  seen.dock = [];
  seen.marks = [];
  seen.calls = [];
  present = true;
  setNativeChatSurface(undefined);
});

/** A chat screen of the hook and the surface; `mountSurface` false renders the hook alone, as before the surface is there. */
async function screen(
  options: { chat?: string; waiting?: string; streaming?: boolean; mountSurface?: boolean; onSettled?: () => void } = {},
) {
  const state = {
    controller: undefined as any,
    chat: options.chat ?? 'chat-1',
    waiting: options.waiting ?? '',
    streaming: options.streaming ?? false,
  };
  const App = () => {
    const controller = useChatSurface(state.chat, state.waiting, options.onSettled);
    state.controller = controller;
    if (options.mountSurface === false) return null;
    return createElement(
      ChatSurface,
      { controller, chat: state.chat, topInset: 96, streaming: state.streaming },
      createElement('div', { 'data-list': '' }),
      createElement(ChatMark, { id: 'm1' }),
      createElement(KeyboardDock, {}, createElement('div', { 'data-composer': '' })),
    );
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const render = () => act(async () => root.render(createElement(App)));
  await render();
  return { state, host, render, controller: () => state.controller };
}
const lastSurface = () => seen.surface[seen.surface.length - 1];

test('the surface gets the chat, the header height, the gap, the turn and the switch, and holds the list, the mark and the dock', async () => {
  const s = await screen({ streaming: true });
  assert.equal(lastSurface().chat, 'chat-1');
  assert.equal(lastSurface().topInset, 96);
  assert.equal(lastSurface().streaming, true);
  assert.equal(lastSurface().enabled, true);
  assert.equal(lastSurface().gap, undefined);
  assert.ok(s.host.querySelector('[data-surface="chat-1"] [data-list]'));
  assert.ok(s.host.querySelector('[data-surface] [data-mark="m1"]'));
  assert.ok(s.host.querySelector('[data-surface] [data-dock] [data-composer]'));
  assert.deepEqual(seen.marks, ['m1']);
});

test('a dock with no scope passes none on', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(KeyboardDock, null, createElement('b'))));
  assert.equal(seen.dock[0].scope, undefined);
});

test("a dock's scope reaches the native view: always lifts for any keyboard, no value leaves the native default (focus)", async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(KeyboardDock, { scope: 'always' }, createElement('b'))));
  assert.equal(seen.dock[0].scope, 'always');
});

test("the state the surface reports drives the jump disc and the reader's place; a card that needs an answer marks the disc", async () => {
  const s = await screen();
  const store = s.controller().store;
  assert.equal(store.get(), 'none');
  assert.equal(s.controller().left(), false);
  await act(async () => lastSurface().onState({ nativeEvent: { following: false, away: true, mode: 'free' } }));
  assert.equal(store.get(), 'away');
  assert.equal(s.controller().left(), true);
  s.state.waiting = 'card-1';
  await s.render();
  assert.equal(store.get(), 'answer');
  await act(async () => lastSurface().onState({ nativeEvent: { following: true, away: false, mode: 'following' } }));
  assert.equal(store.get(), 'none');
  assert.equal(s.controller().left(), false);
});

test("settled runs the screen's own release, the latest one given", async () => {
  const calls: string[] = [];
  const s = await screen({ onSettled: () => void calls.push('first') });
  await act(async () => lastSurface().onSettled());
  assert.deepEqual(calls, ['first']);
  const none = await screen();
  await act(async () => lastSurface().onSettled());
  assert.deepEqual(calls, ['first']);
  assert.ok(s && none);
});

test('pin, toEnd and scrollTo reach the native surface', async () => {
  const s = await screen();
  await act(async () => {
    s.controller().pin('m1');
    s.controller().toEnd();
    s.controller().scrollTo(420);
  });
  assert.deepEqual(seen.calls, ['pin m1', 'toEnd', 'scrollTo 420']);
});

test("a pin that comes before the surface (and so before the row's mark) waits and goes through once it is mounted", async () => {
  const s = await screen({ mountSurface: false });
  await act(async () => {
    s.controller().pin('m1');
    s.controller().toEnd();
  });
  assert.deepEqual(seen.calls, []);
  // the surface appears: the commands go in the order they were given
  const App2 = () => createElement(ChatSurface, { controller: s.controller(), chat: 'chat-1', topInset: 0, streaming: false });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(App2)));
  assert.deepEqual(seen.calls, ['pin m1', 'toEnd']);
  // unmounting keeps nothing to run twice
  await act(async () => root.unmount());
  mounted.pop();
  host.remove();
  await act(async () => s.controller().toEnd());
  assert.deepEqual(seen.calls, ['pin m1', 'toEnd']);
});

test('another chat starts at its end: the disc is gone, the place is the end, and commands waiting for the last chat are dropped', async () => {
  const s = await screen({ mountSurface: false });
  await act(async () => s.controller().pin('old'));
  s.state.chat = 'chat-2';
  await s.render();
  const store = s.controller().store;
  assert.equal(store.get(), 'none');
  await act(async () => s.controller().toEnd());
  // only the new chat's command is waiting
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () =>
    root.render(createElement(ChatSurface, { controller: s.controller(), chat: 'chat-2', topInset: 0, streaming: false })),
  );
  assert.deepEqual(seen.calls, ['toEnd']);
});

test("the reader's away state is cleared when the chat changes", async () => {
  const s = await screen();
  await act(async () => lastSurface().onState({ nativeEvent: { following: false, away: true, mode: 'free' } }));
  assert.equal(s.controller().store.get(), 'away');
  s.state.chat = 'chat-2';
  await s.render();
  assert.equal(s.controller().store.get(), 'none');
  assert.equal(s.controller().left(), false);
  assert.equal(lastSurface().chat, 'chat-2');
});

test('a surface set to none is none, and one left unset is looked for again', async () => {
  setNativeChatSurface(null);
  assert.equal(nativeChatSurface(), null);
  setNativeChatSurface(undefined);
  assert.notEqual(nativeChatSurface(), null);
});

test('a build without the native module draws plain views with the same children, and a mark draws nothing', async () => {
  present = false;
  setNativeChatSurface(undefined);
  assert.equal(nativeChatSurface(), null);
  const s = await screen();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () =>
    root.render(
      createElement(
        ChatSurface,
        { controller: s.controller(), chat: 'chat-1', topInset: 0, streaming: false },
        createElement('div', { 'data-list': '' }, createElement(ChatMark, { id: 'm1' })),
        createElement(KeyboardDock, null, createElement('div', { 'data-bar': '' })),
      ),
    ),
  );
  assert.ok(host.querySelector('[data-list]') && host.querySelector('[data-bar]'), 'the list and the dock are there');
  assert.equal(host.querySelector('[data-list]')!.childElementCount, 0, 'no mark');
  assert.deepEqual([seen.surface.length, seen.dock.length, seen.marks.length], [0, 0, 0]);
});
