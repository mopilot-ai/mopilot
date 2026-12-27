// Settings > About's developer row that goes back to the older chat follower: only in a build with the native chat surface, only for developers, and it says which one the next chat takes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const nativePath = '../mobile/src/chat/chatSurfaceNative';
const { setNativeChatSurface } = await import(nativePath);
const Plain = ({ children }: any) => createElement('div', null, children);
// before the switch is loaded: whether the build has the surface is read once
setNativeChatSurface({ Surface: Plain, Dock: Plain, Mark: Plain });
const screenPath = '../mobile/src/screens/AboutPerf';
const switchPath = '../mobile/src/chat/scrollPath';
const { AboutPerf } = await import(screenPath);
const { nativeChatScroll } = await import(switchPath);

test('a developer turns the native chat scroll off and on again for the chats opened next; nobody else sees the row', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = async (developer: boolean) => {
    await act(async () => root.render(createElement(AboutPerf, { developer })));
    await flush();
  };
  const row = () => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes('Native chat scroll'));
  await show(false);
  assert.equal(row(), undefined);
  await show(true);
  assert.match(row()!.textContent!, /Native chat scroll.*On/);
  assert.equal(nativeChatScroll(), true);
  await act(async () => row()!.click());
  assert.match(row()!.textContent!, /Off/);
  assert.equal(nativeChatScroll(), false, 'the next chat takes the older follower');
  await act(async () => row()!.click());
  assert.equal(nativeChatScroll(), true);
  await act(async () => root.unmount());
});
