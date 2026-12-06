// Acknowledged phone chat starts remain visible while the Mac's authoritative list catches up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, flush, click, inputText } from './support/phone/component-kit';
import { fakeMedia } from './support/phone/m3';
import { mount } from './support/phone/newChatSheet';

test('two accepted new chats appear immediately on Home while the computer still lists neither', async () => {
  let count = 0;
  let listed: { id: string; title: string }[] | undefined;
  const v = await mount(
    (method) =>
      method === 'chat.start' ? { chatId: `new-${++count}` } : method === 'chats.recent' && listed ? { chats: listed } : undefined,
    { media: fakeMedia().media },
  );
  for (const title of ['First new chat', 'Second new chat']) {
    await click('New session');
    await inputText('Describe a task or ask a question', title);
    await click('Start chat');
    await click('Back to chats');
    assert.ok(v.host.querySelector(`button[aria-label^="Open chat ${title}"]`));
  }
  assert.ok(v.host.querySelector('button[aria-label^="Open chat First new chat"]'));
  listed = [{ id: 'new-1', title: 'Mac title' }];
  await v.change({ generation: 2 });
  assert.equal(v.host.querySelectorAll('button[aria-label^="Open chat Mac title"]').length, 1);
  assert.doesNotMatch(v.host.textContent!, /First new chat/);
  assert.match(v.host.textContent!, /Second new chat/);
  listed = [];
  await v.change({ generation: 3 });
  assert.doesNotMatch(
    v.host.textContent!,
    /Mac title|First new chat/,
    'a provisional row is retired after the first authoritative listing',
  );
  await v.change({ user: { id: 'other' }, generation: 4 });
  assert.doesNotMatch(v.host.textContent!, /First new chat|Second new chat/);
});

test('a start accepted after the composer closes is listed without taking the user off Home', async () => {
  let answer!: (value: unknown) => void;
  const v = await mount((m) => (m === 'chat.start' ? new Promise((resolve) => (answer = resolve)) : undefined), {
    media: fakeMedia().media,
  });
  await click('New session');
  await inputText('Describe a task or ask a question', 'Started while away');
  await click('Start chat');
  await click('Swipe back');
  await click('Swipe back');
  assert.equal(v.host.querySelector('[data-screen="newChat"]'), null);
  await act(async () => answer({ chatId: 'started-when-away' }));
  await flush();
  assert.ok(v.host.querySelector('button[aria-label^="Open chat Started while away"]'));
  assert.equal(v.host.querySelector('[data-screen="chat:started-when-away"]'), null);
});
