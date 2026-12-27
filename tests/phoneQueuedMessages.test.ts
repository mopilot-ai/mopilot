// Messages the computer has not accepted yet: shown under the chat with what is happening to each, typed offline in the waiting chat, cancelled or sent again from the list.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click, inputText } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { fakeDraft } from './support/phone/drafts';
import { withSelections } from '../shared/selections.mjs';
const appPath = '../mobile/src/MobileApp';
const queuedPath = '../mobile/src/components/QueuedMessages';
const outboxPath = '../mobile/src/outbox';
const linkPath = '../mobile/src/macLink';
const threadPath = '../mobile/src/screens/Thread';
const { MobileApp } = await import(appPath);
const { QueuedMessages, SENDING_MS, SENDING_QUIET_MS } = await import(queuedPath);
const { FILES_LOST, UNSURE } = await import(outboxPath);
const { MacLinkProvider } = await import(linkPath);
const { Thread } = await import(threadPath);

const item = (over: object) => ({
  id: 'a',
  pairId: 'p2',
  chatId: 'c1',
  text: 'hello',
  attachments: [],
  at: 1,
  status: 'queued',
  error: null,
  ...over,
});
const mounted: any[] = [];
async function mount(node: any) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return host;
}
const buttons = (host: HTMLElement) => [...host.querySelectorAll('button')].map((b) => b.textContent);

test('each message says what is happening to it and offers what can still be done', async () => {
  const taps: string[] = [];
  const list = [
    item({ id: 'a', text: 'waits' }),
    item({ id: 'b', text: 'goes now', status: 'sending' }),
    item({ id: 'c', text: 'refused', status: 'failed', error: 'The harness did not accept the message.' }),
  ];
  const state = { phase: 'offline', selectedPair: 'p2', pairs: [{ pairId: 'p2', name: 'Mac two' }], presence: {} };
  const host = await mount(
    createElement(
      MacLinkProvider,
      { state },
      createElement(QueuedMessages, {
        items: list,
        cancel: (id: string) => taps.push(`cancel ${id}`),
        retry: (id: string) => taps.push(`retry ${id}`),
      }),
    ),
  );
  assert.match(host.textContent!, /waits◷Will send when your computer reconnects/);
  assert.match(host.textContent!, /Not sent\. The harness did not accept the message\./);
  assert.deepEqual(buttons(host), ['Cancel', 'Send again', 'Delete'], 'a message in flight cannot be taken back');
  const press = async (label: string) => {
    const el = [...host.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === label);
    await act(async () => el[0].click());
  };
  await press('Cancel this message');
  await press('Send this message again');
  await press('Delete this message');
  assert.deepEqual(taps, ['cancel a', 'retry c', 'cancel c']);
  const none = await mount(createElement(QueuedMessages, { items: [], cancel: () => {}, retry: () => {} }));
  assert.equal(none.textContent, '');
});

test('a message on its way says only its own words at first, then that it is being sent; one behind a refused message says what it waits for', async () => {
  const calls = { cancel: () => {}, retry: () => {} };
  const now = Date.now();
  const at = (state: object, items: object[]) =>
    mount(
      createElement(MacLinkProvider, { state: { pairs: [], presence: {}, ...state } }, createElement(QueuedMessages, { items, ...calls })),
    );
  const online = { phase: 'online', selectedPair: 'p2', pairs: [{ pairId: 'p2' }, { pairId: 'p9' }] };
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  try {
    const host = await at(online, [item({ text: 'hello', at: now }), item({ id: 'b', text: 'next', at: now, status: 'sending' })]);
    assert.equal(host.textContent, 'hellonext', 'most are taken in this time: no line comes and goes');
    await act(async () => mock.timers.tick(SENDING_QUIET_MS));
    assert.equal(host.textContent, 'helloSending · CancelnextSending');
  } finally {
    mock.timers.reset();
  }
  const refused = item({ id: 'r', text: 'refused', status: 'failed', error: 'no', at: now });
  const behind = await at(online, [
    refused,
    item({ id: 'b', text: 'behind', at: now }),
    item({ id: 'c', chatId: 'c2', text: 'other chat', at: 1 }),
  ]);
  assert.match(behind.textContent!, /behind◷Waits for the message above/);
  assert.match(behind.textContent!, /other chatSending/, 'another chat’s refusal holds nothing back here');
  // the messages of every computer, as Settings lists them: one of a computer that is not connected now waits for it
  const mixed = await at(online, [item({ text: 'for the other', pairId: 'p9', at: now })]);
  assert.match(mixed.textContent!, /for the other◷Will send when your computer reconnects/);
});

test('a connection that takes longer than a minute is told; files that are gone are named, with the words still sendable; nothing is offered where nothing can be changed', async () => {
  const taps: string[] = [];
  const calls = { cancel: (id: string) => taps.push(`cancel ${id}`), retry: (id: string) => taps.push(`retry ${id}`) };
  const connecting = { phase: 'connecting', selectedPair: 'p2', pairs: [{ pairId: 'p2' }], presence: {} };
  const at = (items: object[], props: object = {}) =>
    mount(createElement(MacLinkProvider, { state: connecting }, createElement(QueuedMessages, { items, ...calls, ...props })));
  const long = await at([item({ text: 'old', at: Date.now() - SENDING_MS - 1 })]);
  assert.match(long.textContent!, /old◷Will send when your computer reconnects · Cancel/);
  const soon = await at([item({ text: 'new', at: Date.now() - SENDING_QUIET_MS - 1 })]);
  assert.match(soon.textContent!, /newSending · Cancel/);
  const gone = await at([item({ text: 'see this', status: 'failed', error: FILES_LOST })]);
  assert.match(gone.textContent!, /Files are no longer available · Send without · Delete/);
  await act(async () => (gone.querySelector('button[aria-label="Send this message without its files"]') as HTMLElement).click());
  assert.deepEqual(taps, ['retry a']);
  const unsure = await at([item({ status: 'failed', error: UNSURE, final: true })]);
  assert.match(unsure.textContent!, /Send not confirmed\. Check the chat\. · Delete/);
  const shown = await at([item({ text: 'held' })], { readOnly: true, queuedLine: 'Sends after this reply' });
  assert.equal(shown.textContent, 'held◷Sends after this reply');
});

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u' },
  pairs: [{ pairId: 'p2', macId: 'm2', name: 'Mac two' }],
  selectedPair: 'p2',
  safetyNumber: null,
  pendingPair: false,
  error: null,
};

test('in the chat kept open while the computer is away a message can be typed, waits, and can be cancelled', async () => {
  const s = scripted((m) => (m === 'chats.recent' ? { chats: [{ id: 'c1', title: 'Fix the build' }] } : undefined), online);
  s.runtime.start = async () => {};
  const listeners = new Set<() => void>();
  s.runtime.subscribe = (f: () => void) => (listeners.add(f), () => listeners.delete(f));
  const sent: any[] = [];
  const cancelled: string[] = [];
  const retried: string[] = [];
  let queue: any[] = [];
  s.runtime.send = (chatId: string, text: string) => {
    if (text === 'boom') throw new Error('Connect to a computer first');
    if (text === 'plain') throw 'plain failure';
    sent.push([chatId, text]);
    queue = [...queue, item({ id: `q${sent.length}`, chatId, text, pairId: 'p2' })];
    return `q${sent.length}`;
  };
  s.runtime.cancelSend = (id: string) => (cancelled.push(id), true);
  s.runtime.retrySend = (id: string) => (retried.push(id), true);
  const change = async (patch: object) => {
    s.state.snap = { ...s.state.snap, ...patch };
    await act(async () => listeners.forEach((f) => f()));
    await flush();
  };
  const host = await mount(createElement(MobileApp, { runtime: s.runtime }));
  await click('Open chat');
  await change({
    phase: 'offline',
    presence: { p2: { state: 'gone' } },
    reconnect: { pairId: 'p2', attempt: 0, nextAt: null },
    outbox: [],
  });
  assert.ok(host.querySelector('button[aria-label*="Runs on"][aria-label$=", Offline"]'), 'the chat says its Mac is away');
  assert.equal(host.querySelector('button[aria-label="Send message"]')!.hasAttribute('disabled'), true, 'nothing to send yet');
  await inputText('Message this chat', 'boom');
  await click('Send message');
  assert.match(host.textContent!, /Couldn't reach your computer/);
  await inputText('Message this chat', 'plain');
  await click('Send message');
  assert.match(host.textContent!, /plain failure/);
  await inputText('Message this chat', 'typed offline');
  await click('Send message');
  assert.deepEqual(sent, [['c1', 'typed offline']]);
  assert.equal((host.querySelector('input') as HTMLInputElement).value, '', 'the draft went into the queue');
  await change({ outbox: queue });
  assert.match(host.textContent!, /Will send when your computer reconnects/);
  assert.match(host.textContent!, /typed offline/);
  // another chat's queued message is not shown here
  await change({ outbox: [...queue, item({ id: 'z', chatId: 'c9', text: 'elsewhere' })] });
  assert.doesNotMatch(host.textContent!, /elsewhere/);
  await click('Cancel');
  assert.deepEqual(cancelled, ['q1']);
  // one the computer refused can be sent again from here too
  await change({ outbox: [item({ id: 'r1', text: 'refused one', status: 'failed', error: 'no' })] });
  await click('Send again');
  assert.deepEqual(retried, ['r1']);
  // back online the thread shows the same messages until the computer takes them
  await change({
    phase: 'online',
    generation: 3,
    selectedPair: 'p2',
    reconnect: null,
    outbox: [item({ id: 'q1', text: 'typed offline', status: 'failed', error: 'refused' })],
  });
  assert.match(host.textContent!, /Not sent\. refused/);
  assert.doesNotMatch(host.textContent!, /No messages yet/);
  await click('Send again');
  assert.deepEqual(retried, ['r1', 'q1']);
  await click('Delete');
  assert.deepEqual(cancelled, ['q1', 'q1'], 'the thread cancels too');
});

test('the thread keeps the draft and shows why when the message cannot even be queued', async () => {
  const s = scripted(() => undefined, online);
  s.runtime.send = () => {
    throw new Error('Connect to a computer first');
  };
  let draft = 'unsent';
  let cleared = '';
  const host = await mount(
    createElement(Thread, {
      runtime: s.runtime,
      chatId: 'c1',
      back: () => {},
      drafts: fakeDraft(draft, { set: (t: string) => (draft = t), clear: (t: string) => (cleared = t) }),
    }),
  );
  await click('Send');
  assert.match(host.textContent!, /Couldn't reach your computer/);
  assert.equal(cleared, '', 'the draft stays');
  const text = (s.runtime.send = () => {
    throw 'plain failure';
  });
  assert.ok(text);
  await click('Send');
  assert.match(host.textContent!, /plain failure/);
});

test('after the app was closed the unsent messages are on the home screen, and one that is too old can only be cancelled', async () => {
  const s = scripted(() => undefined, {
    ...online,
    phase: 'ready',
    selectedPair: null,
    outbox: [
      item({ id: 'a', text: 'typed yesterday' }),
      item({ id: 'b', text: 'a week old', status: 'failed', error: 'This message waited longer than a week.', final: true }),
      item({ id: 'c', text: 'maybe sent', status: 'failed', error: 'The app closed while this was sending.' }),
    ],
  });
  s.runtime.start = async () => {};
  const taps: string[] = [];
  s.runtime.cancelSend = (id: string) => (taps.push(`cancel ${id}`), true);
  s.runtime.retrySend = (id: string) => (taps.push(`retry ${id}`), true);
  const host = await mount(createElement(MobileApp, { runtime: s.runtime }));
  assert.match(host.textContent!, /Unsent messages/);
  assert.match(host.textContent!, /Will send when your computer reconnects/);
  assert.match(host.textContent!, /typed yesterday/);
  assert.deepEqual(
    buttons(host).filter((b) => b === 'Send again'),
    ['Send again'],
    'only where sending again is safe',
  );
  const press = async (label: string, n: number) =>
    act(async () => [...host.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === label)[n].click());
  await press('Delete this message', 0);
  await press('Send this message again', 0);
  assert.deepEqual(taps, ['cancel b', 'retry c']);
});

test('Edit on a queued message shows without a canTakeBack check, and takes the message back', async () => {
  const taps: string[] = [];
  const host = await mount(
    createElement(QueuedMessages, {
      items: [item({ id: 'a', text: 'waits' })],
      cancel: () => {},
      retry: () => {},
      takeBack: (id: string) => taps.push(`take ${id}`),
    }),
  );
  assert.deepEqual(buttons(host), ['Edit', 'Cancel']);
  await act(async () => (host.querySelector('button[aria-label="Edit this message"]') as HTMLElement).click());
  assert.deepEqual(taps, ['take a']);
});

test('Edit and Cancel stay side by side: alone on the next line Cancel took the taps meant for Edit, and the message was gone', async () => {
  const host = await mount(
    createElement(QueuedMessages, {
      items: [item({ id: 'a', text: 'waits' })],
      queuedLine: 'Sends after this reply',
      cancel: () => {},
      retry: () => {},
      takeBack: () => {},
    }),
  );
  const group = host.querySelector('button[aria-label="Cancel this message"]')!.parentElement as any;
  assert.deepEqual(buttons(group), ['Edit', 'Cancel']);
  assert.doesNotMatch(group.textContent, /Sends after/, 'the words stand outside the group, so the line breaks before both');
  assert.equal(JSON.parse(group.dataset.style).rowGap, 26, 'two lines of actions are as far apart as both reach');
  // the dot between the words and the actions is seen only where they share a line
  const dot = () => JSON.parse(group.firstElementChild.dataset.style).opacity;
  const place = (y: number) => act(async () => group.__onLayout({ nativeEvent: { layout: { x: 0, y, width: 90, height: 19 } } }));
  assert.equal(dot(), 0);
  await place(0);
  assert.equal(dot(), 1);
  await place(19);
  assert.equal(dot(), 0);
});

test('a message sent again with what it quotes is changed by its words alone, and goes out with its quotes', async () => {
  const raw = withSelections('Tidy this up', [{ text: 'The reply said this', annotation: 'Shorter' }]);
  const edits: string[] = [];
  const list = (text: string) =>
    createElement(QueuedMessages, {
      items: [item({ text })],
      cancel: () => {},
      retry: () => {},
      edit: (_id: string, to: string) => (edits.push(to), true),
    });
  const host = await mount(list(raw));
  await click('Edit this message');
  const field = () => host.querySelector('input[aria-label="Edit this message"]') as HTMLInputElement;
  assert.equal(field().value, 'Tidy this up', 'not the text the app put around them');
  await inputText('Edit this message', 'Tidy that up');
  await click('Save this message');
  assert.deepEqual(edits, [withSelections('Tidy that up', [{ text: 'The reply said this', annotation: 'Shorter' }])]);
});

test('a message whose words are being changed is held until they are saved, given up or the page is left, and the one behind says what it waits for', async () => {
  const held: string[] = [];
  const edits: string[] = [];
  const shown: string[] = [];
  const props = {
    cancel: () => {},
    retry: () => {},
    hold: (id: string, on: boolean) => held.push(`${id} ${on}`),
    onEdit: (one: { id: string }, again: boolean) => shown.push(`${one.id}${again ? ' again' : ''}`),
    edit: (id: string, text: string) => (edits.push(`${id} ${text}`), true),
  };
  const items = [item({ text: 'first' }), item({ id: 'b', text: 'second' })];
  const at = (list: object[]) =>
    createElement(
      MacLinkProvider,
      { state: { ...online, phase: 'offline', presence: {} } },
      createElement(QueuedMessages, { items: list, ...props }),
    );
  const host = await mount(at(items));
  assert.doesNotMatch(host.textContent!, /Waits for the message above/);
  await click('Edit this message');
  assert.deepEqual(held, ['a true']);
  assert.deepEqual(shown, ['a'], 'the page brings it into view');
  const pushed = (y: number) =>
    act(async () => (host.querySelector('[data-style]') as any).__onLayout({ nativeEvent: { layout: { y, height: 90 } } }));
  await pushed(100);
  assert.equal(shown.length, 1, 'the list itself follows a small push');
  await pushed(700);
  await pushed(760);
  assert.deepEqual(shown, ['a', 'a again'], 'what joined above took it out of sight: it is brought back, once');
  assert.match(host.textContent!, /second◷Waits for the message above/);
  await inputText('Edit this message', 'first, better');
  await click('Save this message');
  assert.deepEqual([edits, held], [['a first, better'], ['a true', 'a false']], 'saved first, then let go');
  await click('Edit this message');
  await click('Discard changes');
  assert.deepEqual(held.slice(2), ['a true', 'a false']);
  await pushed(2000);
  assert.deepEqual(shown, ['a', 'a again', 'a'], 'with nothing being changed the page is left where it is');
  // it went out all the same (another page's Send): the edit has nowhere to land, and nothing stays held
  await click('Edit this message');
  await act(async () => mounted[0].root.render(at([item({ text: 'first', status: 'sending' }), items[1]])));
  assert.deepEqual(held.slice(4), ['a true', 'a false']);
  await act(async () => mounted[0].root.render(at(items)));
  await act(async () => mounted[0].root.unmount());
  assert.equal(held.at(-1), 'a false', 'leaving the page lets it go');
});
