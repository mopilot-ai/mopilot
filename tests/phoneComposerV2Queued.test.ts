// The rebuilt "Up next" list (plan R6): edit then save, edit then cancel, remove, retry, take back, the status lines, a message that went out while it was being edited, today's QueuedMessages props through the v2 shim, and the outbox putting a send in the list in the same frame, exactly once.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { waitFor } from './support/waitFor';
import { mockPhoneUi } from './support/phone/phoneUiMock';

const editorPath = '../mobile/src/ui/composer/QueuedEditor';
const rowsPath = '../mobile/src/ui/composer/queuedRows';
const shimPath = '../mobile/src/components/QueuedMessages';
const originPath = '../mobile/src/sendOrigin';
const outboxPath = '../mobile/src/outbox';
const textPath = '../mobile/vendor/orca/composer/queued/QueuedCardText';
const phone = mockPhoneUi();
const { QueuedEditor } = await import(editorPath);
const { queuedRows, queuedStatusLine } = await import(rowsPath);
const { QueuedMessages } = await import(shimPath);
const { watchSentTop } = await import(originPath);
const { createOutbox, UNSURE } = await import(outboxPath);
const { QueuedCardText } = await import(textPath);

after(() => phone.set('classic'));

const mounted: any[] = [];
async function mount(node: any) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    render: async (next: any) => {
      await act(async () => root.render(next));
      await flush();
    },
  };
}
const button = (host: HTMLElement, label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
const tap = async (el: Element | null) => {
  assert.ok(el, 'a control to tap');
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const typeInto = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const editorField = (host: HTMLElement) => host.querySelector('input[aria-label="Edit this message"]') as HTMLInputElement | null;

const row = (over: object = {}) => ({
  id: 'a',
  text: 'first',
  line: 'first',
  pictures: [],
  images: 0,
  attachments: 0,
  state: 'queued',
  statusLine: 'Will send when your Mac reconnects',
  edit: 'inline',
  retry: false,
  remove: true,
  ...over,
});
function calls() {
  const log: string[] = [];
  let accept = true;
  return {
    log,
    refuse: () => (accept = false),
    props: {
      onEdit: (id: string) => log.push(`edit ${id}`),
      onSave: (id: string, text: string) => (log.push(`save ${id} ${text}`), accept),
      onCancel: (id: string) => log.push(`cancel ${id}`),
      onRemove: (id: string) => log.push(`remove ${id}`),
      onRetry: (id: string) => log.push(`retry ${id}`),
    },
  };
}

test('the list says Up next, draws nothing without messages, and each card offers what it can still do', async () => {
  const c = calls();
  const rows = [
    row({ id: 'a' }),
    row({ id: 'b', text: 'going', line: 'going', state: 'sending', statusLine: 'Sending…', edit: null, remove: false }),
    row({ id: 'c', text: 'refused', line: 'refused', state: 'failed', statusLine: 'Not sent: no', edit: null, retry: true }),
    row({ id: 'd', text: '', line: '2 pictures', images: 2, state: 'queued', edit: 'takeBack' }),
  ];
  const v = await mount(createElement(QueuedEditor, { rows, ...c.props }));
  assert.match(v.host.textContent!, /Up next/);
  assert.match(v.host.textContent!, /Will send when your Mac reconnects/);
  assert.match(v.host.textContent!, /Sending…/);
  assert.match(v.host.textContent!, /Not sent: no/);
  assert.ok(v.host.querySelector('[aria-label="2 pictures"]'), 'a message of pictures counts them');
  assert.equal(
    button(v.host, 'Cancel this message') && v.host.querySelectorAll('button[aria-label="Cancel this message"]').length,
    3,
    'a message in flight cannot be taken out',
  );
  assert.equal(v.host.querySelectorAll('button[aria-label="Retry sending"]').length, 1);
  assert.equal(v.host.querySelectorAll('button[aria-label="Edit this message"]').length, 2);
  await tap(button(v.host, 'Retry sending'));
  assert.deepEqual(c.log, ['retry c']);
  const one = await mount(createElement(QueuedEditor, { rows: [row({ images: 1, pictures: [] })], ...c.props }));
  assert.ok(one.host.querySelector('[aria-label="1 picture"]'));
  const none = await mount(createElement(QueuedEditor, { rows: [], ...c.props }));
  assert.equal(none.host.textContent, '');
});

test('edit then save rewrites the message; a refused save keeps the editor open', async () => {
  const c = calls();
  const v = await mount(createElement(QueuedEditor, { rows: [row(), row({ id: 'b', text: 'second', line: 'second' })], ...c.props }));
  assert.equal(editorField(v.host), null);
  await tap(v.host.querySelectorAll('button[aria-label="Edit this message"]')[0]);
  const field = editorField(v.host)!;
  assert.equal(field.value, 'first', 'the editor starts from the message’s words');
  assert.ok(button(v.host, 'Save this message'));
  assert.equal(button(v.host, 'Retry sending'), null, 'no other action while editing');
  await typeInto(field, 'first, changed');
  c.refuse();
  await tap(button(v.host, 'Save this message'));
  assert.ok(editorField(v.host), 'the queue did not take it: the editor stays');
  assert.deepEqual(c.log, ['edit a', 'save a first, changed']);
  const d = calls();
  const again = await mount(createElement(QueuedEditor, { rows: [row()], ...d.props }));
  await tap(button(again.host, 'Edit this message'));
  await typeInto(editorField(again.host)!, 'better');
  await tap(button(again.host, 'Save this message'));
  assert.deepEqual(d.log, ['edit a', 'save a better']);
  assert.equal(editorField(again.host), null, 'saved: the editor closes');
});

test('edit then cancel leaves the message as it was; an empty message cannot be saved unless it has files', async () => {
  const c = calls();
  const v = await mount(createElement(QueuedEditor, { rows: [row()], ...c.props }));
  await tap(button(v.host, 'Edit this message'));
  await typeInto(editorField(v.host)!, 'thrown away');
  await tap(button(v.host, 'Discard changes'));
  assert.deepEqual(c.log, ['edit a', 'cancel a']);
  assert.equal(editorField(v.host), null);
  assert.match(v.host.textContent!, /first/);
  await tap(button(v.host, 'Edit this message'));
  await typeInto(editorField(v.host)!, '   ');
  assert.equal(button(v.host, 'Save this message')!.disabled, true);
  const files = await mount(createElement(QueuedEditor, { rows: [row({ attachments: 1 })], ...c.props }));
  await tap(button(files.host, 'Edit this message'));
  await typeInto(editorField(files.host)!, '');
  assert.equal(button(files.host, 'Save this message')!.disabled, false, 'a message of files may go without words');
});

test('remove takes the message out; take back hands it to the composer without an editor', async () => {
  const c = calls();
  const v = await mount(createElement(QueuedEditor, { rows: [row({ id: 'x', edit: 'takeBack' })], ...c.props }));
  await tap(button(v.host, 'Edit this message'));
  assert.equal(editorField(v.host), null);
  await tap(button(v.host, 'Cancel this message'));
  assert.deepEqual(c.log, ['edit x', 'remove x']);
});

test('a message that went out while it was being edited loses the editor, and its words are not changed', async () => {
  const c = calls();
  const v = await mount(createElement(QueuedEditor, { rows: [row()], ...c.props }));
  await tap(button(v.host, 'Edit this message'));
  await typeInto(editorField(v.host)!, 'too late');
  assert.ok(editorField(v.host));
  await v.render(
    createElement(QueuedEditor, { rows: [row({ state: 'sending', statusLine: 'Sending…', edit: null, remove: false })], ...c.props }),
  );
  assert.equal(editorField(v.host), null, 'the edit has nowhere to land');
  assert.equal(button(v.host, 'Save this message'), null);
  assert.match(v.host.textContent!, /first/);
  assert.doesNotMatch(v.host.textContent!, /too late/);
  assert.equal(c.log.filter((l) => l.startsWith('save')).length, 0);
});

test('a long message opens in place on tap, one card at a time', async () => {
  const c = calls();
  const rows = [row({ id: 'a', line: 'long one' }), row({ id: 'b', line: 'long two' })];
  const v = await mount(createElement(QueuedEditor, { rows, ...c.props }));
  const clip = async () => {
    // the native text reports its lines: more than shown means it is clipped
    const spans = [...v.host.querySelectorAll('span')].filter((s: any) => s.__onTextLayout) as any[];
    await act(async () => spans.forEach((s) => s.__onTextLayout({ nativeEvent: { lines: [{}, {}, {}] } })));
  };
  assert.equal(
    v.host.querySelectorAll('button[data-testid="queued-card-text"], [aria-description="Shows the whole message"]').length,
    0,
    'whole messages are not buttons',
  );
  await clip();
  const opener = () =>
    [...v.host.querySelectorAll('button')].filter((b) => b.getAttribute('aria-description') === 'Shows the whole message');
  assert.equal(opener().length, 2);
  await tap(opener()[0]);
  assert.equal(
    [...v.host.querySelectorAll('button')].filter((b) => b.getAttribute('aria-description') === 'Shows less of the message').length,
    1,
  );
  await tap(opener()[0]);
  assert.equal(opener().length, 1, 'the second card opens and the first folds');
  const folded = [...v.host.querySelectorAll('button')].find((b) => b.getAttribute('aria-description') === 'Shows less of the message')!;
  await tap(folded);
  assert.equal(opener().length, 2, 'tapping an open card folds it');
  const text = await mount(createElement(QueuedCardText, { text: 'x', lines: 1, expanded: true, onToggle: () => c.log.push('toggle') }));
  await tap([...text.host.querySelectorAll('button')].find((b) => b.getAttribute('aria-description') === 'Shows less of the message')!);
  assert.deepEqual(c.log.slice(-1), ['toggle']);
  // a narrow phone shows two lines of a message, not one
  (globalThis as any).__phoneWidth = 320;
  try {
    const narrow = await mount(createElement(QueuedEditor, { rows: [row({ line: 'a b c d' })], ...c.props }));
    const probe = [...narrow.host.querySelectorAll('span')].find((s: any) => s.__onTextLayout) as any;
    await act(async () => probe.__onTextLayout({ nativeEvent: { lines: [{}, {}] } }));
    assert.equal(
      [...narrow.host.querySelectorAll('button')].some((b) => b.getAttribute('aria-description') === 'Shows the whole message'),
      false,
      'two lines fit on a narrow phone, so nothing is clipped',
    );
  } finally {
    delete (globalThis as any).__phoneWidth;
  }
});

const item = (over: object = {}) => ({
  id: 'send-1',
  pairId: 'p',
  chatId: 'c',
  text: 'hello',
  attachments: [] as string[],
  at: 1,
  status: 'queued',
  error: null,
  ...over,
});

test('status lines: waiting, sending, not confirmed and not sent, with the reason', () => {
  assert.equal(queuedStatusLine(item(), 'Next'), 'Next');
  assert.equal(queuedStatusLine(item({ status: 'sending' }), 'Next'), 'Sending…');
  assert.equal(queuedStatusLine(item({ status: 'failed', error: 'Refused.' }), 'Next'), 'Not sent: Refused.');
  assert.equal(queuedStatusLine(item({ status: 'failed', error: 'Gone.', uncertain: true }), 'Next'), 'Not confirmed: Gone.');
  assert.equal(queuedStatusLine(item({ status: 'failed', error: UNSURE }), 'Next'), `Not confirmed: ${UNSURE}`);
  assert.equal(queuedStatusLine(item({ status: 'failed', error: null }), 'Next'), 'Not sent: ');
});

test('which actions each message gets: the Mac’s queue, read-only lists and messages that may already be at the computer', () => {
  const o = { queuedLine: 'Waiting', canEdit: true, readOnly: false };
  const [waiting, flying, refused, final, tried] = queuedRows(
    [
      item(),
      item({ id: 'b', status: 'sending' }),
      item({ id: 'c', status: 'failed', error: 'no' }),
      item({ id: 'd', status: 'failed', error: 'no', final: true }),
      item({ id: 'e', attempted: true }),
    ],
    o,
  );
  assert.deepEqual([waiting.edit, waiting.retry, waiting.remove], ['inline', false, true]);
  assert.deepEqual([flying.edit, flying.retry, flying.remove], [null, false, false]);
  assert.deepEqual([refused.edit, refused.retry, refused.remove], [null, true, true]);
  assert.deepEqual([final.retry, final.remove], [false, true], 'only Cancel is left');
  assert.equal(tried.edit, null, 'a message that has been in flight is never rewritten');
  const [back, noFiles] = queuedRows([item(), item({ id: 'f', attachments: ['u'] })], {
    ...o,
    canEdit: false,
    takeBack: true,
    canTakeBack: (id: string) => id === 'a' || id === 'send-1',
  });
  assert.equal(back.edit, 'takeBack');
  assert.equal(noFiles.edit, null, 'a message with files cannot come back');
  const [free] = queuedRows([item()], { ...o, canEdit: false, takeBack: true });
  assert.equal(free.edit, 'takeBack', 'every message can come back without a say');
  const [shown] = queuedRows([item({ status: 'failed', error: 'x' })], { ...o, readOnly: true });
  assert.deepEqual([shown.edit, shown.retry, shown.remove], [null, false, false]);
  // the words, or a count for a message of pictures or files
  const lines = queuedRows(
    [
      item({ text: '  ', images: 1 }),
      item({ id: 'g', text: '', images: 3 }),
      item({ id: 'h', text: '', attachments: ['u'] }),
      item({ id: 'i', text: '', attachments: ['u', 'v'] }),
      item({ id: 'j', text: '', images: 2, pictures: ['file:///a'] }),
      item({ id: 'k', text: 'words', images: 2 }),
    ],
    { ...o, picturesFor: (id: string) => (id === 'k' ? ['file:///k'] : undefined) },
  );
  assert.deepEqual(
    lines.map((l: any) => l.line),
    ['1 picture', '3 pictures', '1 attachment', '2 attachments', '0 attachments', 'words'],
  );
  assert.deepEqual(
    lines.map((l: any) => l.images),
    [1, 3, 0, 0, 0, 0],
    'a message with previews counts none',
  );
  assert.deepEqual(lines[5].pictures, ['file:///k']);
});

test('today’s QueuedMessages props through the v2 shim: statuses, edit in place, take back, read-only, pictures and the pin', async () => {
  phone.set('v2');
  try {
    const taps: string[] = [];
    const pins: number[] = [];
    const stop = watchSentTop((y: number) => pins.push(y));
    const base = {
      cancel: (id: string) => taps.push(`cancel ${id}`),
      retry: (id: string) => taps.push(`retry ${id}`),
      edit: (id: string, text: string) => (taps.push(`edit ${id} ${text}`), text !== 'no'),
    };
    const list = [
      item({ id: 'a', text: 'waits' }),
      item({ id: 'b', text: 'refused', status: 'failed', error: 'The harness did not accept the message.' }),
    ];
    const v = await mount(createElement(QueuedMessages, { items: list, ...base }));
    assert.match(v.host.textContent!, /Up next/);
    assert.match(v.host.textContent!, /Will send when your computer reconnects/);
    assert.match(v.host.textContent!, /Not sent: The harness did not accept the message\./);
    await tap(button(v.host, 'Retry sending'));
    await tap(v.host.querySelectorAll('button[aria-label="Cancel this message"]')[0]);
    assert.deepEqual(taps, ['retry b', 'cancel a']);
    // edit in place: the queue's refusal keeps the editor, its acceptance closes it
    await tap(button(v.host, 'Edit this message'));
    await typeInto(editorField(v.host)!, 'no');
    await tap(button(v.host, 'Save this message'));
    assert.ok(editorField(v.host));
    await typeInto(editorField(v.host)!, 'yes');
    await tap(button(v.host, 'Save this message'));
    assert.equal(editorField(v.host), null);
    assert.deepEqual(taps.slice(-2), ['edit a no', 'edit a yes']);
    await tap(button(v.host, 'Edit this message'));
    await tap(button(v.host, 'Discard changes'));
    assert.equal(editorField(v.host), null);

    // the Mac's queue: Edit takes the message back, a message with files stays
    const back: string[] = [];
    const queue = await mount(
      createElement(QueuedMessages, {
        items: [item({ id: 'q1', text: 'next' }), item({ id: 'q2', text: '', attachments: ['u'] })],
        cancel: () => {},
        retry: () => {},
        queuedLine: 'Next in line',
        takeBack: (id: string) => back.push(id),
        canTakeBack: (id: string) => id === 'q1',
      }),
    );
    assert.match(queue.host.textContent!, /Next in line/);
    assert.equal(queue.host.querySelectorAll('button[aria-label="Edit this message"]').length, 1);
    await tap(button(queue.host, 'Edit this message'));
    assert.deepEqual(back, ['q1']);

    // MoMo's queue is only shown
    const shown = await mount(createElement(QueuedMessages, { items: list, readOnly: true, pins: false, rises: false, ...base }));
    assert.match(shown.host.textContent!, /waits/);
    assert.equal(shown.host.querySelectorAll('button').length, 0);

    // pictures the phone still holds show above the words
    const pics = await mount(
      createElement(QueuedMessages, {
        items: [item({ id: 'p1', text: 'look', pictures: ['file:///a.jpg'] }), item({ id: 'p2', text: 'plain' })],
        picturesFor: (id: string) => (id === 'p2' ? ['file:///b.jpg'] : undefined),
        ...base,
      }),
    );
    assert.deepEqual(
      [...pics.host.querySelectorAll('img')].map((i) => i.getAttribute('src')),
      ['file:///a.jpg', 'file:///b.jpg'],
    );

    // the newest card tells the chat's pin where it sits: the list's place plus the cards' place plus its own
    const placed = await mount(createElement(QueuedMessages, { items: [item({ id: 'z1' }), item({ id: 'z2', text: 'newest' })], ...base }));
    const layouts = [...placed.host.querySelectorAll('div')].filter((d: any) => d.__onLayout) as any[];
    const at = (el: any, y: number) => act(async () => el.__onLayout({ nativeEvent: { layout: { y } } }));
    pins.length = 0;
    // outermost first: the list, then the cards' box, then the cards (the older one has no listener)
    await at(layouts[0], 100);
    assert.deepEqual(pins, [], 'nothing until the newest card is placed');
    await at(layouts[1], 20);
    await at(layouts[layouts.length - 1], 50);
    assert.deepEqual(pins, [170]);
    const unpinned = await mount(createElement(QueuedMessages, { items: [item({ id: 'z3' })], pins: false, ...base }));
    pins.length = 0;
    const own = [...unpinned.host.querySelectorAll('div')].filter((d: any) => d.__onLayout) as any[];
    for (const el of own) await at(el, 10);
    assert.deepEqual(pins, [], 'a copy of the list elsewhere does not pin');
    // emptied: its place is forgotten
    const emptied = await mount(createElement(QueuedMessages, { items: [item({ id: 'z4' })], ...base }));
    await emptied.render(createElement(QueuedMessages, { items: [], ...base }));
    assert.equal(emptied.host.textContent, '');
    stop();
  } finally {
    phone.set('classic');
  }
});

test('classic mode keeps today’s bubbles', async () => {
  const v = await mount(createElement(QueuedMessages, { items: [item()], cancel: () => {}, retry: () => {} }));
  assert.doesNotMatch(v.host.textContent!, /Up next/);
  assert.ok(button(v.host, 'Cancel this message'));
});

// The outbox already gives a v2 list what it needs: `add` puts the message in `onChange`'s list, status queued, before it returns and before anything is awaited.
function outboxRig() {
  let n = 0;
  let rows: any[] = [];
  const seen: any[][] = [];
  const sends: { item: any; ok(): void; fail(error: Error): void }[] = [];
  const box = createOutbox({
    online: () => true,
    ready: async () => true,
    idempotent: () => true,
    lost: () => false,
    newId: () => `send-${++n}-test`,
    now: () => n,
    onChange: (next: any[]) => {
      rows = next;
      seen.push(next.map((i) => `${i.id}:${i.status}`));
    },
    send: (it: any) => new Promise((resolve, reject) => sends.push({ item: it, ok: () => resolve({}), fail: reject })),
  });
  const wait = async (check: () => boolean) => {
    await waitFor(check, 'the outbox settled');
  };
  return { box, sends, seen, rows: () => rows, wait };
}

test('a send is in the list in the same frame, pending, before anything is awaited', async () => {
  const r = outboxRig();
  const id = r.box.add({ pairId: 'p', chatId: 'c', text: 'hello', attachments: [] });
  // synchronously: the list already holds it, waiting
  assert.deepEqual(r.seen, [[`${id}:queued`]]);
  assert.equal(r.rows()[0].text, 'hello');
  const [row] = queuedRows(r.rows(), { queuedLine: 'Next', canEdit: true, readOnly: false });
  assert.deepEqual([row.id, row.state, row.statusLine], [id, 'queued', 'Next']);
  await r.wait(() => r.sends.length === 1);
  assert.equal(r.rows()[0].status, 'sending');
  r.sends[0].ok();
  await r.wait(() => r.rows().length === 0);
});

test('two quick sends with the first tap held are two distinct sends, each reaching the computer once', async () => {
  const r = outboxRig();
  const first = r.box.add({ pairId: 'p', chatId: 'c', text: 'same words', attachments: [] });
  const second = r.box.add({ pairId: 'p', chatId: 'c', text: 'same words', attachments: [] });
  assert.notEqual(first, second, 'each tap has its own send id');
  assert.equal(r.rows().length, 2, 'both are in the list at once, the first still held');
  await r.wait(() => r.sends.length === 1);
  assert.equal(r.sends[0].item.id, first);
  // the first is still in flight: the second waits behind it, and nothing is sent twice
  await flush();
  assert.equal(r.sends.length, 1);
  assert.deepEqual(
    r.rows().map((i: any) => i.status),
    ['sending', 'queued'],
  );
  r.sends[0].ok();
  await r.wait(() => r.sends.length === 2);
  assert.equal(r.sends[1].item.id, second);
  r.sends[1].ok();
  await r.wait(() => r.rows().length === 0);
  assert.deepEqual(
    r.sends.map((s) => s.item.id),
    [first, second],
    'exactly one send per tap',
  );
  // a refused first send held back the second until it is sent again, still once each
  const held = outboxRig();
  const a = held.box.add({ pairId: 'p', chatId: 'c', text: 'x', attachments: [] });
  const b = held.box.add({ pairId: 'p', chatId: 'c', text: 'x', attachments: [] });
  await held.wait(() => held.sends.length === 1);
  held.sends[0].fail(new Error('refused'));
  await held.wait(() => held.rows()[0]?.status === 'failed');
  assert.equal(held.sends.length, 1, 'the second does not overtake the refused first');
  assert.equal(held.box.retry(a), true);
  await held.wait(() => held.sends.length === 2);
  held.sends[1].ok();
  await held.wait(() => held.sends.length === 3);
  assert.deepEqual(
    held.sends.map((s) => s.item.id),
    [a, a, b],
  );
});
