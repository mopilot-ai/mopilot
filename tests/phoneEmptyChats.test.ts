// An empty chat list teaches the next step (EXPO_PUBLIC_MOPILOT_EMPTY_STATE): "Nothing running yet.", the computer's name and New chat while it is connected. Off, away, or with a failed read, the list says what it said before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const listPath = '../mobile/src/screens/ChatList';
const { ChatList } = await import(listPath);

async function mount(props: object) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(ChatList, { chats: [], failed: false, busy: false, open: () => {}, ...props })));
  await flush();
  return {
    host,
    text: () => host.textContent!,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function flag(t: { after: (fn: () => void) => void }, on: boolean) {
  const was = process.env.EXPO_PUBLIC_MOPILOT_EMPTY_STATE;
  process.env.EXPO_PUBLIC_MOPILOT_EMPTY_STATE = on ? '1' : '';
  t.after(() => {
    process.env.EXPO_PUBLIC_MOPILOT_EMPTY_STATE = was;
  });
}

test('on, an empty list names the computer and New chat starts one', async (t) => {
  flag(t, true);
  let started = 0;
  const v = await mount({ next: { computer: 'Studio Mac', newChat: () => started++ } });
  assert.match(v.text(), /Nothing running yet\.Start a task on Studio Mac\.New chat/);
  await act(async () =>
    (
      (v.host.querySelector('button[aria-label="New chat"]') as HTMLElement | null) ??
      [...v.host.querySelectorAll('button')].find((b) => b.textContent === 'New chat')!
    ).click(),
  );
  assert.equal(started, 1);
  await v.done();
});

test('a computer with no name is "your computer", and one that cannot start a chat offers no button', async (t) => {
  flag(t, true);
  const v = await mount({ next: {} });
  assert.match(v.text(), /Start a task on your computer\./);
  assert.equal(
    [...v.host.querySelectorAll('button')].some((b) => b.textContent === 'New chat'),
    false,
  );
  await v.done();
});

test('a failed refresh of a previously empty list does not offer an empty-state action', async (t) => {
  flag(t, true);
  const v = await mount({ failed: true, next: { computer: 'Studio Mac', newChat: () => {} } });
  try {
    assert.match(v.text(), /Could not load chats/);
    assert.doesNotMatch(v.text(), /Nothing running yet|New chat/);
  } finally {
    await v.done();
  }
});

for (const [name, on, props] of [
  ['the flag is off', false, { next: { computer: 'Studio Mac' } }],
  ['the computer is away', true, {}],
] as const)
  test(`while ${name} the list says what it said before`, async (t) => {
    flag(t, on);
    const v = await mount(props);
    assert.match(v.text(), /No recent chats on this computer\./);
    assert.doesNotMatch(v.text(), /Nothing running yet/);
    await v.done();
  });

test('the home offers the next step only while the computer is connected', async (t) => {
  flag(t, true);
  const appPath = '../mobile/src/MobileApp';
  const { MobileApp } = await import(appPath);
  const { scripted } = await import('./support/phone/m3');
  const online = {
    phase: 'online',
    generation: 1,
    user: { id: 'u', name: 'Dana' },
    pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
    selectedPair: 'p',
    error: null,
  };
  const s = scripted((m: string) => (m === 'chats.recent' ? { chats: [] } : undefined), online as never);
  s.runtime.start = async () => {};
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(MobileApp, { runtime: s.runtime })));
  await flush();
  assert.match(host.textContent!, /Start a task on Studio Mac\./);
  await act(async () => root.unmount());
  host.remove();
});
