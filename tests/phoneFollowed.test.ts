// The chat a screen needs followed (mobile/src/components/Followed.tsx): asked once however many screens need it, shown when answered, let go by the last screen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
const followedPath = '../mobile/src/components/Followed';
const { Followed } = await import(followedPath);

function rig(answer: (method: string) => unknown = () => ({})) {
  const calls: string[] = [];
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1, relinks: 0 }),
    request: async (method: string, params: { chatId: string }) => {
      calls.push(`${method} ${params.chatId}`);
      return answer(method);
    },
  };
  return { runtime, calls };
}
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    render: (next: any) => act(async () => root.render(next)),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const screen = (runtime: any, chatId: string, text: string) =>
  createElement(Followed, { runtime, chatId }, createElement('span', null, text));

test('the chat is followed before its screen shows, and let go when the screen leaves', async () => {
  const r = rig();
  const v = await mount(screen(r.runtime, 'c1', 'terminal'));
  assert.equal(v.host.textContent, 'terminal');
  assert.deepEqual(r.calls, ['chat.follow c1']);
  await v.unmount();
  assert.deepEqual(r.calls, ['chat.follow c1', 'chat.unfollow c1']);
});

test('two screens on one chat follow it once, and only the last to leave lets it go', async () => {
  const r = rig();
  const both = (second: boolean) =>
    createElement('div', null, screen(r.runtime, 'c1', 'one'), second ? screen(r.runtime, 'c1', 'two') : null);
  const v = await mount(both(false));
  await v.render(both(true));
  await flush();
  assert.equal(v.host.textContent, 'onetwo');
  assert.deepEqual(r.calls, ['chat.follow c1'], 'the second screen finds the chat followed');
  await v.render(both(false));
  await flush();
  assert.deepEqual(r.calls, ['chat.follow c1'], 'the first screen still needs it');
  await v.unmount();
  assert.deepEqual(r.calls, ['chat.follow c1', 'chat.unfollow c1']);
});

test('a chat the computer would not follow shows its failure, and the screen under it is not drawn', async () => {
  const r = rig(() => {
    throw new Error('Computer is offline');
  });
  const v = await mount(screen(r.runtime, 'c1', 'terminal'));
  assert.doesNotMatch(v.host.textContent!, /terminal/);
  await v.unmount();
});
