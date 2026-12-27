// A phone's Reply on a selection arrives as a quote ahead of the words (#4837): the Mac draws the quote as a quote block and the words under it, and a message that is not shaped so stays as it was.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, stubComponent, render, settle, setStore, resetStore, native, moduleCalls } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/markdown/Markdown.tsx', 'md', { Markdown: stubComponent('Markdown'), CodeBlock: stubComponent('CodeBlock') });
autoMock('src/components/ui/Popover.tsx', 'popover', {
  Tooltip: ({ children }: any) => children,
  MenuItem: ({ onSelect, children }: any) => h('button', { 'data-item': children, onClick: onSelect }, children),
});
autoMock('src/components/ui/FileMenu.tsx', 'menu', {
  useFileMenu: (path: string, { extra }: { extra?: unknown }) => ({
    target: { 'data-menu-for': path },
    menu: h('span', { 'data-menu': path }, extra as any),
  }),
});
autoMock('src/components/thread/PeerMessages.tsx', 'peer', { PeerContext: (await import('react')).createContext([]) });
autoMock('src/session/harness/claude.ts', 'claude', { useCommandProvider: () => null });
autoMock('src/session/open.ts', 'open');
const { UserMessage } = await import('../src/components/thread/view/UserMessage.tsx');
const { resetMessagePaths } = await import('../src/lib/messagePaths.ts');

beforeEach(() => {
  resetStore();
  resetMessagePaths();
  setStore({ threads: { c1: { id: 'c1', cwd: '/repo' } } });
  moduleCalls.length = 0;
  native.fs = { messagePath: async () => null };
});

const message = (text: string) =>
  h(UserMessage, {
    threadId: 'c1',
    turnId: 't1',
    userIndex: 0,
    canEdit: false,
    item: { type: 'userMessage', id: 'u1', content: [{ type: 'text', text }] },
  } as any);

test('a message that starts with a quote draws the quote as a quote block above the words', async () => {
  const v = await render(message('> first line\n> second line\n\nmy answer'));
  await settle();
  const quote = v.$('.user-bubble blockquote.user-quote')!;
  assert.ok(quote, 'a quote block, not raw ">" text');
  assert.equal(quote.textContent, 'first line\nsecond line');
  const bubble = v.$('.user-bubble')!.textContent!;
  assert.ok(bubble.endsWith('my answer'));
  assert.ok(!bubble.includes('>'), 'no ">" character is left in the bubble');
  await v.unmount();
});

test('a message that is not a quote followed by words is plain text as before', async () => {
  const v = await render(message('words > not a quote\n\n> later'));
  await settle();
  assert.equal(v.$('.user-bubble blockquote'), null);
  assert.equal(v.$('.user-bubble')!.textContent, 'words > not a quote\n\n> later');
  await v.unmount();
});

test('with Reply on, a message offers it and a button beside its quote jumps to the source; the quote and its links are not that button', async () => {
  native.flags = { isEnabled: (key: string) => key === 'chat.replyToMessage', onChanged: () => () => {} };
  const asked: any[] = [];
  const heard = (e: Event) => asked.push((e as CustomEvent).detail);
  window.addEventListener('transcript-quote-jump', heard);
  const inserted: any[] = [];
  const insert = (e: Event) => inserted.push((e as CustomEvent).detail);
  window.addEventListener('composer-insert', insert);
  try {
    const v = await render(message('> see https://example.org now\n\nmy answer'));
    await settle();
    const button = v.$('button.user-quote-jump')!;
    assert.equal(button.getAttribute('aria-label'), 'Show quoted message');
    assert.equal(v.$('[role="button"] a'), null, 'no link sits inside something that acts as a button');
    await settle(() => v.$('blockquote.user-quote a')!.click());
    await settle(() => v.$('blockquote.user-quote')!.click());
    assert.deepEqual(asked, []);
    // text selected elsewhere on the page takes nothing from the button
    const selection = window.getSelection;
    window.getSelection = (() => ({ toString: () => 'elsewhere' })) as never;
    try {
      await settle(() => button.click());
    } finally {
      window.getSelection = selection;
    }
    const from = JSON.stringify(['t1', 'u1']);
    assert.deepEqual(asked, [{ threadId: 'c1', from, quote: 'see https://example.org now' }]);
    await settle(() => v.$('[aria-label="Reply"]')!.click());
    assert.equal(inserted[0].text, 'You:\nmy answer');
    assert.equal(inserted[0].quote, true);
    await v.unmount();
  } finally {
    delete (native as any).flags;
    window.removeEventListener('transcript-quote-jump', heard);
    window.removeEventListener('composer-insert', insert);
  }
});

test('each quote of a stack has its own jump; a voice message quotes its spoken words', async () => {
  native.flags = { isEnabled: (key: string) => key === 'chat.replyToMessage', onChanged: () => () => {} };
  const stack = await render(message('> alpha one\n\n> beta two\n\nboth'));
  await settle();
  assert.deepEqual(
    stack.$$('.user-quote-row').map((el) => el.textContent),
    ['alpha one', 'beta two'],
  );
  assert.equal(stack.$$('.user-quote-jump').length, 2);
  await stack.unmount();
  const inserted: any[] = [];
  const insert = (e: Event) => inserted.push((e as CustomEvent).detail);
  window.addEventListener('composer-insert', insert);
  try {
    const voice = await render(message('<realtime_delegation><input>spoken words</input></realtime_delegation>'));
    await settle();
    await settle(() => voice.$('[aria-label="Reply"]')!.click());
    assert.equal(inserted[0].text, 'You:\nspoken words');
    await voice.unmount();
    // the line that says a voice session ended has no words of its own to quote
    const ended = await render(
      message('<realtime_delegation><source>transcript_tail_flush</source><input>tail</input></realtime_delegation>'),
    );
    await settle();
    assert.equal(ended.$('[aria-label="Reply"]'), null);
    await ended.unmount();
  } finally {
    window.removeEventListener('composer-insert', insert);
  }
});

test('with Reply off, a quote is only a quote', async () => {
  native.flags = { isEnabled: () => false, onChanged: () => () => {} };
  const v = await render(message('> a quote\n\nwords'));
  await settle();
  assert.equal(v.$('.user-quote-jump'), null);
  assert.equal(v.$('[aria-label="Reply"]'), null);
  await v.unmount();
});

test("the message's copy button shows its check once the text is copied", async () => {
  native.clipboard = { write: async () => {} };
  const v = await render(message('plain words'));
  const copy = [...v.host.querySelectorAll('button')].find((b) => b.querySelector('.lucide-copy'))!;
  await settle(() => copy.click());
  assert.ok(v.$('.copy-check'));
  await v.unmount();
});
