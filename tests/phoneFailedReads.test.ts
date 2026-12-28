// Pages whose first read failed: each says why in the person's words, never in the connection's own, and has a Retry that reads again; the chat's controls and the page of a running task look after themselves.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { fakeMedia, scripted } from './support/phone/m3';
import { momoRuntime, mountMomo, openPart, snapshotOf } from './support/phone/momo-kit';
import { button, mount as mountNewChat } from './support/phone/newchat-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { MacNotificationSettings } = await at('push/MacNotificationSettings');
const { useChatControls } = await at('remote/useChatControls');
const { ownedRequest } = await at('remote/client');
const { FIRST_RETRY_MS } = await at('presentation/followFeed');
const { MobileApp } = await at('MobileApp');

const NONE = "Your computer didn't answer. Try again.";
const lost = () => new Error('Request timed out');
/** Fails the first `times` calls of a method, then answers. */
const after = (times: number, answer: () => unknown) => {
  let calls = 0;
  return () => {
    if (calls++ < times) throw lost();
    return answer();
  };
};
const mounted: any[] = [];
test.afterEach(async () => {
  mock.timers.reset();
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
});
async function show(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return { host, text: () => host.textContent! };
}
const says = (text: string, page: string) => {
  assert.ok(text.includes(NONE), `${page} says why`);
  assert.doesNotMatch(text, /Request timed out/, page);
};
const HELLO = { v: 1, capabilities: { momo: true, momoBrainSet: true, permissionCeiling: 'auto-review' } };

test('the notification settings: the reason and Retry, then the card without the reason', async () => {
  const settings = after(1, () => ({ titlesInPush: false, mode: 'unfocused', kinds: {}, momoQuietHours: null, quietHours: null }));
  const { runtime } = scripted((method) =>
    method === 'machine.hello' ? { capabilities: { pushSettings: true } } : method === 'push.settings.get' ? settings() : undefined,
  );
  const v = await show(createElement(MacNotificationSettings, { runtime }));
  says(v.text(), 'the settings');
  await click('Retry');
  assert.match(v.text(), /Notifications from your computer/);
  assert.doesNotMatch(v.text(), /didn't answer/);
});

test('the notification settings that are read again say that they load', async () => {
  let calls = 0;
  const { runtime } = scripted((method) => {
    if (method === 'machine.hello') return { capabilities: { pushSettings: true } };
    if (method === 'push.settings.get') {
      if (calls++) return new Promise(() => {});
      throw lost();
    }
    return undefined;
  });
  const v = await show(createElement(MacNotificationSettings, { runtime }));
  await click('Retry');
  assert.equal(v.text(), 'Loading…');
});

/** MoMo on a computer where the named calls fail as often as asked. */
function momo(over: Record<string, any> = {}) {
  const brain = { harness: 'claude', account: null, model: 'opus', modelLabel: 'Opus', effort: 'high' };
  return momoRuntime({
    'machine.hello': () => ({ ...HELLO, capabilities: { ...HELLO.capabilities, methods: ['momo.prefs.get', 'momo.memory.writeDoc'] } }),
    'momo.chat.follow': () => snapshotOf(),
    'momo.chat.unfollow': () => ({}),
    'momo.brain.get': () => ({ brain }),
    'momo.routines.list': () => ({ proposals: [], routines: [] }),
    'momo.sources.status': () => ({ calendar: true, reminders: true }),
    'momo.prefs.get': () => ({ paused: false, proactivity: 'default', quietHours: null, levels: [{ id: 'default' }] }),
    'momo.memory.docs': () => ({ aboutYou: 'I like tea.', persona: 'Warm', unreadable: [] }),
    'momo.memory.list': () => ({ facts: [{ id: 'f1', text: 'Likes tea' }], now: 1 }),
    'momo.memory.search': () => ({ facts: [], now: 1 }),
    'options.get': () => ({
      models: [{ id: 'opus', label: 'Opus', efforts: [{ id: 'high', label: 'High' }] }],
      model: 'opus',
      permission: { rows: [], value: null },
    }),
    ...over,
  });
}
const openPage = async () => {
  const name = [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).find((l) => l?.endsWith('MoMo’s page'));
  await click(name!);
};

test('MoMo’s chat: the reason in plain words, and Retry takes it away while the chat is read again', async () => {
  let calls = 0;
  const m = momo({
    'momo.chat.follow': () => {
      if (calls++) return new Promise(() => {});
      throw lost();
    },
  });
  const v = await mountMomo(m);
  says(v.text(), 'the chat');
  await click('Retry');
  assert.doesNotMatch(v.text(), /didn't answer/, 'the tap is seen');
  assert.equal(m.count('momo.chat.follow'), 2);
  await v.unmount();
});

test('MoMo’s memory: Retry reads it, and the same words searched again are asked again', async () => {
  const m = momo({ 'momo.memory.list': after(1, () => ({ facts: [{ id: 'f1', text: 'Likes tea' }], now: 1 })) });
  const v = await mountMomo(m);
  await openPart('Memory');
  says(v.text(), 'the memory');
  await click('Retry');
  assert.match(v.text(), /Likes tea/);
  await inputText('Search memory', 'plan');
  await click('Search');
  await click('Search');
  assert.equal(m.count('momo.memory.search'), 2);
  await v.unmount();
});

test('MoMo’s page: its settings, About you and the efforts each say why, and Retry reads them', async () => {
  const m = momo({
    'momo.prefs.get': after(1, () => ({ paused: false, proactivity: 'default', quietHours: null, levels: [{ id: 'default' }] })),
    'momo.memory.docs': after(1, () => ({ aboutYou: 'I like tea.', persona: 'Warm', unreadable: [] })),
    'options.get': after(1, () => ({
      models: [{ id: 'opus', label: 'Opus', efforts: [{ id: 'high', label: 'High' }] }],
      model: 'opus',
      permission: { rows: [], value: null },
    })),
  });
  const v = await mountMomo(m);
  await openPage();
  says(v.text(), 'the page');
  await click('Retry');
  assert.doesNotMatch(v.text(), /didn't answer/);
  await click('About you');
  says(v.text(), 'About you');
  await click('Retry');
  assert.equal((document.querySelector('[placeholder="What MoMo should know about you"]') as HTMLInputElement).value, 'I like tea.');
  const back = async () => {
    const all = [...document.querySelectorAll('button[aria-label="Back"]')];
    await act(async () => (all.at(-1) as HTMLElement).click());
    await flush();
  };
  await back();
  await click('Brain, Opus');
  await click('Effort, High');
  says(v.text(), 'the efforts');
  await click('Retry');
  assert.doesNotMatch(v.text(), /didn't answer/);
  assert.match(v.text(), /High/);
  await v.unmount();
});

test('New chat: a model list that failed has a Retry beside its reason', async () => {
  let fails = true;
  const { runtime, calls } = scripted((method) => {
    if (method === 'options.get' && fails) throw lost();
    return undefined;
  });
  const v = await mountNewChat(runtime, fakeMedia().media);
  says(v.host.textContent!, 'New chat');
  fails = false;
  const before = calls.filter(([m]) => m === 'options.get').length;
  await click('Retry');
  assert.equal(calls.filter(([m]) => m === 'options.get').length, before + 1);
  assert.doesNotMatch(v.host.textContent!, /didn't answer/);
  assert.equal(button(v.host, 'Retry'), undefined);
});

test('New chat that could not begin has the same Retry', async () => {
  let fails = true;
  const { runtime } = scripted((method) => {
    if (method === 'harnesses.list' && fails) throw lost();
    return undefined;
  });
  const v = await mountNewChat(runtime, fakeMedia().media);
  says(v.host.textContent!, 'New chat');
  fails = false;
  await click('Retry');
  assert.doesNotMatch(v.host.textContent!, /didn't answer/);
  assert.equal(button(v.host, 'Retry'), undefined);
});

test('the home’s list, and more of it: a read that nobody answered is worded for the person', async () => {
  const chat = (id: string) => ({ id, title: id, state: 'idle', harness: 'codex', project: 'App' });
  let list: 'none' | 'first' = 'none';
  const s = scripted(
    (method, params) => {
      if (method !== 'chats.recent') return undefined;
      if (list === 'none' || params.offset) throw lost();
      return { chats: [chat('a')], more: true };
    },
    {
      phase: 'online',
      generation: 1,
      user: { id: 'u' },
      pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
      selectedPair: 'p',
      error: null,
    },
  );
  s.runtime.start = async () => {};
  const first = await show(createElement(MobileApp, { runtime: s.runtime }));
  says(first.text(), 'the list');
  const old = mounted.pop();
  await act(async () => old.root.unmount());
  old.host.remove();
  list = 'first';
  const second = await show(createElement(MobileApp, { runtime: s.runtime }));
  assert.doesNotMatch(second.text(), /didn't answer/);
  await click('Load more chats');
  says(second.text(), 'the rest of the list');
});

test('the chat’s controls: a first read that failed is made again by itself, one that is refused is not', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  for (const [error, reads] of [
    [lost(), 3],
    [Object.assign(new Error('Update MoPilot'), { code: 'unsupported' }), 1],
    [Object.assign(new Error('That chat is gone'), { code: 'gone' }), 1],
    [new Error("That chat isn't in MoPilot."), 1],
    [new Error('Connection closed'), 3],
  ] as const) {
    let failing = 2;
    const { runtime, calls } = scripted((method) => {
      if (method === 'machine.hello') return { capabilities: { methods: ['options.get'], permissionCeiling: 'auto-review' } };
      if (method === 'options.get' && failing-- > 0) throw error;
      return undefined;
    });
    const request = ownedRequest(runtime);
    let seen: any;
    const Probe = () => ((seen = useChatControls(request, 'c')), null);
    await show(createElement(Probe));
    const pass = async (ms: number) => {
      await act(async () => mock.timers.tick(ms));
      await flush();
    };
    await pass(1000);
    assert.equal(seen.controls, null);
    for (const ms of FIRST_RETRY_MS) await pass(ms);
    assert.equal(calls.filter(([m]) => m === 'options.get').length, reads, (error as Error).message);
    assert.equal(!!seen.controls, reads === 3);
    if (reads !== 3) continue;
    // with the controls here, a read again that fails leaves them as they are and is not chased
    failing = 9;
    await act(async () => seen.reload());
    await pass(1000);
    for (const ms of FIRST_RETRY_MS) await pass(ms);
    assert.equal(calls.filter(([m]) => m === 'options.get').length, reads + 1);
    assert.ok(seen.controls);
  }
});

test('the chat’s controls: a first read that fails after the chat was left is not made again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let fail: (e: Error) => void = () => {};
  const { runtime, calls } = scripted((method) => {
    if (method === 'machine.hello') return { capabilities: { methods: ['options.get'], permissionCeiling: 'auto-review' } };
    if (method === 'options.get') return new Promise((_, no) => (fail = no));
    return undefined;
  });
  const request = ownedRequest(runtime);
  const Probe = () => (useChatControls(request, 'left'), null);
  await show(createElement(Probe));
  await act(async () => mock.timers.tick(1000));
  await flush();
  assert.equal(calls.filter(([m]) => m === 'options.get').length, 1);
  const { root, host } = mounted.pop();
  await act(async () => root.unmount());
  host.remove();
  fail(lost());
  await flush();
  mock.timers.tick(60_000);
  await flush();
  assert.equal(calls.filter(([m]) => m === 'options.get').length, 1);
});
