// What the rebuilt composer keeps from the classic one: an agent its machine cannot run moves nothing, logins say their state, the pill dims while a pick saves, attached pictures swipe, a queued message can be selected and pins under the heading, and the field grows over the app's transition.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Fragment } from 'react';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { mount, named, tap } from './support/phone/composerV2Kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

const sheetsPath = '../mobile/src/ui/composer/ChatModelSheetsV2';
const shimPath = '../mobile/src/components/ChatModelSheet';
const viewPath = '../mobile/src/ui/composer/ModelSheet';
const queuePath = '../mobile/src/ui/composer/QueuedMessagesV2';
const originPath = '../mobile/src/sendOrigin';
const composerPath = '../mobile/src/ui/composer/Composer';
const phone = mockPhoneUi('v2');
const { ChatModelSheetsV2 } = await import(sheetsPath);
const { ChatModelPill } = await import(shimPath);
const { ModelSheet } = await import(viewPath);
const { QueuedCardText } = await import('../mobile/vendor/orca/composer/queued/QueuedCardText' as string);
const { QueuedMessagesV2 } = await import(queuePath);
const { watchSentTop } = await import(originPath);
const { Composer } = await import(composerPath);

const bare = {
  draft: '',
  setDraft: () => {},
  placeholder: 'Message',
  focusKey: 'k',
  autoFocus: false,
  running: false,
  disabled: true,
  stopDisabled: true,
  send: () => {},
};

after(() => phone.set('classic'));

const controls = (over: Record<string, unknown> = {}) => ({
  harness: { id: 'claude', label: 'Claude Code' },
  harnesses: [
    { id: 'claude', label: 'Claude Code' },
    { id: 'codex', label: 'Codex', unavailable: true, detail: 'Not signed in' },
    { id: 'acp:x', label: 'Gemini', unavailable: true },
  ],
  switching: false,
  methods: { agent: true, account: false, pick: null, permit: null },
  options: {
    models: [{ id: 'm', label: 'M', efforts: [] }],
    model: 'm',
    effort: null,
    permissions: [],
    permission: null,
    accounts: [],
  },
  ...over,
});

test('an agent its machine cannot run says why, in the machine’s words, and moves nothing', async () => {
  const sent: string[] = [];
  const failed: string[] = [];
  const closed: unknown[] = [];
  const view = await mount(
    createElement(ChatModelSheetsV2, {
      request: (async (method: string) => (sent.push(method), {})) as any,
      chatId: 'c',
      controls: controls() as any,
      reload: () => {},
      failed: (m: string) => failed.push(m),
      sheet: 'model',
      setSheet: (next: unknown) => closed.push(next),
    }),
  );
  await tap(named(view.host, 'Codex, Not signed in'));
  await tap(named(view.host, 'Gemini, Gemini is not ready on this machine.'));
  assert.deepEqual(failed, ['Not signed in', 'Gemini is not ready on this machine.']);
  assert.deepEqual(sent, []);
  assert.deepEqual(closed, []);
});

test('a login says it is at its limit, and the default names the login serving only while the chat is on it', async () => {
  const sheet = (value: string | null) =>
    createElement(ModelSheet, {
      open: true,
      onClose: () => {},
      models: [],
      model: null,
      effort: null,
      permissions: [],
      permission: null,
      targets: [],
      accounts: { list: [{ id: 'w', label: 'Work', limited: true }], value, serving: 'Home', pick: () => {} },
      onPickModel: () => {},
      onPickEffort: () => {},
      onPickPermission: () => {},
      onSwitch: () => {},
    });
  const view = await mount(sheet(null));
  assert.ok(named(view.host, 'Automatic, Now on Home'));
  assert.ok(named(view.host, 'Work, At its limit'));
  await view.render(sheet('w'));
  assert.ok(named(view.host, 'Automatic'));
});

test('the pill is quieter while the Mac has not answered a pick', async () => {
  const dim = async (saving: boolean) => {
    const view = await mount(createElement(ChatModelPill, { controls: controls({ saving }) as any, open: () => {} }));
    return JSON.parse((view.host.firstElementChild as HTMLElement).dataset.style!).opacity;
  };
  assert.equal(await dim(true), 0.6);
  assert.equal(await dim(false), 1);
});

test('a queued message can be selected, and the pin counts the heading whichever place is heard last', async () => {
  const tops: number[] = [];
  const stop = watchSentTop((y: number) => tops.push(y));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(QueuedMessagesV2, {
        items: [{ id: 'send-1', pairId: 'p', chatId: 'c', text: 'hi', attachments: [], at: 1, status: 'queued', error: null }] as any,
        cancel: () => {},
        retry: () => {},
      }),
    ),
  );
  await flush();
  const measured = [...host.querySelectorAll('*')].filter((n: any) => n.__onLayout) as any[];
  const at = (el: any, y: number) => act(async () => el.__onLayout({ nativeEvent: { layout: { y, height: 10 } } }));
  // the list, the box under the heading, then the card: the card heard first, the heading last
  const [list, box, card] = measured;
  await at(list, 100);
  await at(card, 5);
  await at(box, 30);
  assert.equal(tops.at(-1), 135);
  assert.ok(host.querySelector('[data-selectable="true"]'), 'the words can be held and copied');
  stop();
  await act(async () => root.unmount());
  host.remove();
});

test('a tap opens a clipped queued message although its words can be held: iOS gives a native button no touch over selectable text', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let toggled = 0;
  await act(async () =>
    root.render(createElement(QueuedCardText, { text: 'a long message', lines: 1, expanded: false, onToggle: () => toggled++ })),
  );
  const probe = [...host.querySelectorAll('span')].find((s: any) => s.__onTextLayout) as any;
  await act(async () => probe.__onTextLayout({ nativeEvent: { lines: [{}, {}] } }));
  const words = host.querySelector('[data-selectable="true"]')!;
  const opener = words.closest('button') as any;
  assert.ok(opener, 'a clipped message opens on a tap');
  // the phone's native button (the one that animates its press) loses the touch to the text; React Native's own pressable does not
  assert.equal(opener.getAttribute('data-press-ms'), null, 'not the native button');
  assert.equal(typeof opener.__press.onLongPress, 'function', 'a hold offers Copy and does not also toggle');
  opener.__press.onLongPress();
  assert.equal(toggled, 0);
  await act(async () => opener.click());
  assert.equal(toggled, 1);
  await act(async () => root.unmount());
  host.remove();
});

test('an empty tray takes no room above the field, and what it holds is spaced like the rest of the pill', async () => {
  const draw = (tray: unknown) => mount(createElement(Composer, { ...bare, tray: tray as any }));
  const pill = (host: HTMLElement) => host.querySelector('input')!.closest('[data-style*="boxShadow"]') as HTMLElement;
  // the chat always hands over a fragment, with nothing in it when there is no quote and no file
  const empty = await draw(createElement(Fragment, null, null, null));
  assert.equal(pill(empty.host).children.length, 1, 'the field is the only thing in the pill');
  const held = await draw(
    createElement(Fragment, null, createElement('i', { 'data-quote': true }), createElement('i', { 'data-file': true })),
  );
  assert.equal(pill(held.host).children.length, 3, 'quote and file are the pill’s own children, so its gap spaces them');
  assert.match(pill(held.host).getAttribute('data-style')!, /"gap":8/);
});
