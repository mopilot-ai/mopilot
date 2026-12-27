// A shared item's receipt follows its own new-chat start, even after the phone's composer is closed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred } from './support/async-scenarios';
import { act, click, flush, inputText } from './support/phone/component-kit';
import { fakeMedia, menus } from './support/phone/m3';
import { chip, row, tap } from './support/phone/newchat-kit';
import { mount } from './support/phone/newChatSheet';

const { clearHandoff, handOff, heldHandoff } = await import(new URL('../mobile/src/share/handoff.ts', import.meta.url).href);
const { forgetShareStart, shareStartMessage } = await import(new URL('../mobile/src/share/startReceipt.ts', import.meta.url).href);

const prompt = 'Describe a task';
const draft = (host: HTMLElement) => host.querySelector<HTMLInputElement>(`input[placeholder="${prompt}"]`)?.value;

test('a late start receipt only consumes its own share and still lists the chat', async () => {
  const first = deferred<{ chatId: string }>();
  const sent: string[] = [];
  const v = await mount(
    (method) => {
      if (method === 'machine.hello') {
        return { capabilities: { ...menus.hello.capabilities, methods: [...menus.hello.capabilities.methods, 'folders.list'] } };
      }
      if (method === 'folders.list') return { path: '/Users/test/project', roots: [], entries: [] };
      if (method === 'chat.start') return first.promise;
      return undefined;
    },
    { media: fakeMedia().media },
  );
  const firstShare = { owner: 'u', text: 'First share', files: [], sent: () => void sent.push('first') };
  const nextShare = { owner: 'u', text: 'Next share', files: [], sent: () => void sent.push('next') };
  try {
    handOff(firstShare);
    await click('Start a new chat');
    assert.equal(draft(v.host), firstShare.text);
    await tap(chip(v.host, 'Project'));
    await row('Other folder…');
    await inputText('Paste a path', '/Users/test/project');
    await row('Use this path');
    await click('Start chat');
    await click('Swipe back');
    await click('Swipe back');
    assert.equal(heldHandoff('u'), null, 'native dismissal returns ownership to the queue');
    assert.deepEqual(sent, []);
    handOff(nextShare);
    await act(async () => first.resolve({ chatId: 'first-share' }));
    await flush();
    assert.deepEqual(sent, ['first']);
    assert.equal(heldHandoff('u'), nextShare, 'the old receipt does not consume a new selection');
    assert.ok(v.host.querySelector('button[aria-label^="Open chat First share"]'));
    assert.equal(v.host.querySelector('[data-screen="chat:first-share"]'), null);
    const picks = v.s.calls.find(([name]) => name === 'chat.start')?.[1];
    assert.deepEqual([picks?.text, picks?.folder], ['First share', '/Users/test/project']);
  } finally {
    clearHandoff();
  }
});

test('dismissing and sending shared drafts do not change the ordinary draft or seed any other share', async () => {
  const v = await mount((method) => (method === 'chat.start' ? { chatId: 'next' } : undefined), { media: fakeMedia().media });
  const item = (text: string) => ({ owner: 'u', text, files: [], sent: () => {} });
  try {
    await click('Start a new chat');
    await inputText(prompt, 'Private draft');
    await click('Swipe back');
    handOff(item('Abandoned share'));
    await click('Start a new chat');
    assert.equal(draft(v.host), 'Abandoned share');
    await click('Swipe back');
    handOff(item('Next share'));
    await click('Start a new chat');
    assert.equal(draft(v.host), 'Next share');
    await click('Start chat');
    await click('Back to chats');
    await click('Start a new chat');
    assert.equal(draft(v.host), 'Private draft');
  } finally {
    clearHandoff();
  }
});

test('retrying an unconfirmed shared start after reconnect reuses its upload and start IDs', async () => {
  const lost = deferred<{ chatId: string }>();
  let starts = 0;
  const v = await mount((method) => (method === 'chat.start' ? (++starts === 1 ? lost.promise : { chatId: 'recovered' }) : undefined), {
    media: fakeMedia().media,
  });
  let receipts = 0;
  handOff({
    owner: 'u',
    itemId: 'same-upload',
    text: 'Read this',
    files: [{ name: 'notes.txt', mime: 'text/plain', base64: 'QUJD' }],
    sent: () => void receipts++,
  });
  try {
    await click('Start a new chat');
    await click('Start chat');
    await v.change({ phase: 'offline', generation: 2, selectedPair: null });
    await act(async () => lost.reject(new Error('Connection closed')));
    await v.change({ phase: 'online', generation: 3, selectedPair: 'p' });
    assert.match(v.host.textContent!, /Start not confirmed/);
    assert.equal(draft(v.host), 'Read this');
    await click('Start chat');
    const starts = v.s.calls.filter(([name]) => name === 'chat.start').map(([, p]) => p);
    assert.equal(starts.length, 2);
    assert.equal(starts[0].startId, starts[1].startId);
    assert.deepEqual(starts[0].attachments, ['0123456789abcdef']);
    assert.deepEqual(starts[1].attachments, starts[0].attachments);
    assert.equal(v.s.calls.filter(([name]) => name === 'chat.attach').length, 1);
    assert.equal(receipts, 1);
  } finally {
    clearHandoff();
    forgetShareStart('u', 'same-upload');
  }
});

test('a start refusal is retryable, but a receipt cut off by switching connections is not a refusal', async () => {
  for (const patch of [{}, { selectedPair: 'other' }, { generation: 2 }]) {
    const reply = deferred<{ chatId: string }>();
    const v = await mount((method) => (method === 'chat.start' ? reply.promise : undefined), { media: fakeMedia().media });
    handOff({ owner: 'u', itemId: 'cutoff', text: 'Share', files: [], sent: () => assert.fail('never acknowledged') });
    try {
      await click('Start a new chat');
      await click('Start chat');
      v.s.state.snap = { ...v.s.state.snap, ...patch };
      if (Object.keys(patch).length) {
        await act(async () => reply.resolve({ chatId: 'on-the-old-link' }));
        assert.match(shareStartMessage('u', 'cutoff')!, /Start not confirmed/);
      } else {
        await act(async () => reply.reject(new Error('Agent declined the start')));
        assert.equal(shareStartMessage('u', 'cutoff'), null);
        assert.match(v.host.textContent!, /Agent declined the start/);
      }
    } finally {
      clearHandoff();
      forgetShareStart('u', 'cutoff');
    }
  }
});
