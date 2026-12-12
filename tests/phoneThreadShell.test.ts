// What the chat screen keeps after its rows moved into the list (#6332): another chat shows none of the rows of the one left (the paged rows are reset before the list fills). The "working in" line's trigger, the step count, is pinned in phoneThreadStore.test.ts: a new step changes it and a word does not.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';

const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);

afterEach(() => document.body.replaceChildren());

function rig(history: Record<string, string>) {
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1, outbox: [] }),
    onEvent: () => () => undefined,
    request: async (method: string, params: any) => {
      return method === 'chat.follow'
        ? {
            rev: 1,
            feedSeq: 0,
            session: { turn: 'running', turnStatus: 'running', cards: [] },
            itemsShape: 'items',
            history: [{ role: 'user', text: history[params.chatId] ?? 'none' }],
            liveTurn: { id: 'one', status: 'inProgress' },
            items: [{ id: 'reply', type: 'agentMessage', text: 'Reply' }],
          }
        : {};
    },
  };
  withOutbox(runtime);
  return { runtime };
}
const draw = (runtime: unknown, chatId: string) =>
  createElement(Thread, { key: chatId, runtime, chatId, back: () => undefined, drafts: fakeDraft('') });

test('A: another chat shows none of the rows of the one left', async () => {
  const r = rig({ a: 'First chat message', b: 'Second chat message' });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(draw(r.runtime, 'a')));
  await flush();
  await flush();
  assert.match(host.textContent!, /First chat message/);
  await act(async () => root.render(draw(r.runtime, 'b')));
  await flush();
  await flush();
  assert.doesNotMatch(host.textContent!, /First chat message/, 'nothing of the chat left');
  assert.match(host.textContent!, /Second chat message/);
  await act(async () => root.unmount());
});
