// A message that never left the phone matches nothing the computer has, however alike the words: not an older one in its queue, not one typed there meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
import { reconcileSent, settled, waitingForRecord, withSent } from '../mobile/src/presentation/sentMessages';
import type { Thread } from '../mobile/src/presentation/thread';

// held in a variable, as the phone tests do, so the root type check does not follow into the React Native sources
const pendingPath = '../mobile/src/presentation/useSentMessages';
const marksPath = '../mobile/src/chat/chatMarks';
const pinPath = '../mobile/src/chat/useSentPin';
const { pendingMessages } = await import(pendingPath);
const { createMarks } = await import(marksPath);
const { useSentPin } = await import(pinPath);

const item = (over: object = {}) => ({
  id: 'mine-mine',
  pairId: 'p',
  chatId: 'c',
  text: 'continue',
  attachments: [],
  at: 1,
  status: 'queued' as const,
  error: null,
  ...over,
});
// the chat was opened from what the phone kept, so what the computer's queue held at the tap was not known
const sent = withSent([], [], 'continue', 'mine-mine');
const back = (queue: object[]) => ({ session: { queue }, items: [], history: [] }) as unknown as Thread;
const older = { id: 'older', text: 'continue', mine: true, attached: 0 };
const typed = [{ role: 'user', text: 'continue', key: 'typed-on-the-mac' }];

test('a waiting message stays on screen when the computer comes back with the same words in its queue or its transcript', () => {
  const queue = pendingMessages(sent, back([older]), [], [item()]);
  assert.deepEqual([queue.visibleQueue.length, queue.linked[0].remoteId], [1, undefined], 'the older one is another message');
  assert.equal(pendingMessages(sent, back([]), typed, [item()]).visibleQueue.length, 1, 'so is the one typed there');
  assert.equal(reconcileSent(sent, [older], typed, [item()]), sent);
  assert.equal(settled(sent, typed, [item()]), sent);
  assert.deepEqual(waitingForRecord(sent, typed, [item()]), [], 'the outbox still draws it');
});

test('once it has been on its way the same words are its own again', () => {
  const going = [item({ status: 'sending', attempted: true })];
  assert.equal(pendingMessages(sent, back([older]), [], going).visibleQueue.length, 0);
  assert.equal(pendingMessages(sent, back([]), typed, going).visibleQueue.length, 0);
  // it came back to the queue unanswered: the computer may have it
  assert.equal(pendingMessages(sent, back([older]), [], [item({ attempted: true })]).visibleQueue.length, 0);
  assert.deepEqual(settled(sent, typed), []);
});

test('a message refused before it went out is seen, whatever the computer has: its chat waits for it', () => {
  const refused = [item({ status: 'failed', error: 'The computer did not answer.' })];
  assert.equal(pendingMessages(sent, back([older]), typed, refused).visibleQueue.length, 1);
  const unsure = [item({ status: 'failed', error: 'x', uncertain: true })];
  assert.equal(pendingMessages(sent, back([older]), [], unsure).visibleQueue.length, 0, 'one that may have arrived is matched');
});

test("the computer's row with the same words takes neither the waiting message's mark nor its pin", async () => {
  const marks = createMarks();
  marks.sent('mine-mine');
  marks.update(sent, typed, [item()]);
  assert.equal(marks.record({ key: 'typed-on-the-mac' }, false), undefined, 'the list would go to that row');
  marks.update(sent, typed, []);
  assert.equal(marks.record({ key: 'typed-on-the-mac' }, false), 'mine-mine', 'once the outbox let it go the record is its own');
  const calls: string[] = [];
  const page = {
    pin: () => calls.push('pin'),
    pinRow: () => calls.push('pin row'),
    jump: () => calls.push('end'),
    left: () => false,
    holdsPin: () => true,
  };
  let place!: (id: string, mark: string) => void;
  const Page = ({ rows, queued }: any) => ((place = useSentPin(page, true, sent, rows, [], queued)), null);
  const root = createRoot(document.createElement('div'));
  const draw = (rows: object[], queued: object[]) => act(async () => root.render(createElement(Page, { rows, queued })));
  await draw([], [item()]);
  place('mine-mine', 'mine-mine');
  await draw(typed, [item()]);
  assert.deepEqual(calls, ['end'], 'its own record has not come');
  await draw(typed, []);
  assert.deepEqual(calls, ['end', 'pin row']);
  await act(async () => root.unmount());
});
