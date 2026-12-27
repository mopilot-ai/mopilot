// A turn the phone joined while it was running ends as any other: with Copy reply and Retry under it, in the place that was there while it ran.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';

import { fakeDraft } from './support/phone/drafts';
const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);

test('a reply from a turn joined mid-run ends with Copy reply and Retry', async () => {
  let listener: (e: any) => void = () => {};
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: (f: any) => ((listener = f), () => {}),
    request: async (method: string) =>
      method === 'chat.follow'
        ? {
            rev: 1,
            feedSeq: 0,
            session: { turn: 'running', cards: [] },
            itemsShape: 'rows',
            items: [
              { role: 'user', text: 'Write a haiku.' },
              { role: 'assistant', text: 'Quiet morning code.' },
            ],
          }
        : {},
  };
  withOutbox(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  assert.equal(host.querySelector('button[aria-label="Retry"]'), null, 'nothing is offered while the turn runs');
  await act(async () => listener({ kind: 'event', chatId: 'c', ev: 'session.patch', rev: 2, patch: { turn: 'idle' } }));
  await flush();
  assert.doesNotMatch(host.textContent!, /Thinking|\d+s/);
  assert.ok(host.querySelector('button[aria-label="Copy reply"]'));
  assert.ok(host.querySelector('button[aria-label="Retry"]'), 'Retry is offered');
  await act(async () => root.unmount());
  host.remove();
});

test('a chat opened with its turn already over offers the same', async () => {
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) =>
      method === 'chat.follow'
        ? {
            rev: 1,
            feedSeq: 0,
            session: { turn: 'idle', cards: [] },
            itemsShape: 'rows',
            items: [
              { role: 'user', text: 'Hi' },
              { role: 'assistant', text: 'Hello.' },
            ],
          }
        : {},
  };
  withOutbox(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  assert.ok(host.querySelector('button[aria-label="Copy reply"]'));
  assert.ok(host.querySelector('button[aria-label="Retry"]'));
  await act(async () => root.unmount());
  host.remove();
});

test('the place under the last message stays when the turn ends: it is not taken away for a commit and drawn again (a dip of the chat at the end of every reply, #4826)', async () => {
  let listener: (e: any) => void = () => {};
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: (f: any) => ((listener = f), () => {}),
    request: async (method: string) =>
      method === 'chat.follow'
        ? {
            rev: 1,
            feedSeq: 0,
            session: { turn: 'running', cards: [] },
            itemsShape: 'rows',
            items: [
              { role: 'user', text: 'Write a haiku.' },
              { role: 'assistant', text: 'Quiet morning code.' },
            ],
          }
        : {},
  };
  withOutbox(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  // empty while the reply grows, and as high as ever
  const place = [...host.querySelectorAll('[data-style]')].find(
    (n) => JSON.parse(n.getAttribute('data-style')!).minHeight === 48 && !n.textContent,
  );
  assert.ok(place, 'the place is there while the turn runs');
  // every commit's mutations: the place must never leave the page, or the transcript is a line shorter for a frame
  const removed: string[] = [];
  const watch = new MutationObserver((records) => {
    for (const r of records) for (const n of r.removedNodes) if (n === place || (n as Element).contains?.(place)) removed.push('place');
  });
  watch.observe(host, { childList: true, subtree: true });
  await act(async () => listener({ kind: 'event', chatId: 'c', ev: 'session.patch', rev: 2, patch: { turn: 'idle' } }));
  await flush();
  watch.disconnect();
  assert.deepEqual(removed, [], 'it stays mounted from the turn running to the turn ended');
  assert.ok(place.querySelector('button[aria-label="Copy reply"]'), 'and holds what is offered then');
  await act(async () => root.unmount());
  host.remove();
});
