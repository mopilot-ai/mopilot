// A chat read again (back from the background, the Mac reconnecting, the live watch's safety net) must not take the older messages out from under a reader who scrolled up to them (#5686): their pages stay, each message once and in the same element, and a reader at the end still gets the new snapshot as it was.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { heldIds, withoutHeld } from '../mobile/src/presentation/heldRows';

const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);
const g = globalThis as any;

const mounted: any[] = [];
afterEach(async () => {
  for (const old of mounted.splice(0)) await act(async () => old.unmount());
});

/** `snapshot()` is what the next read of the chat answers with. */
function rig(snapshot: () => object[], complete = false, historyState?: () => object) {
  const listeners = { current: (_e: any) => {} };
  let generation = 1;
  let live = false;
  let unfollows = 0;
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation }),
    onEvent: (f: any) => ((listeners.current = f), () => {}),
    request: async (method: string) => {
      if (method === 'chat.unfollow') unfollows++;
      if (method === 'chat.follow')
        return {
          rev: 1,
          feedSeq: 0,
          session: { turn: live ? 'running' : 'idle', cards: [] },
          itemsShape: live ? 'items' : 'rows',
          items: live ? [] : snapshot(),
          history: live ? snapshot() : [],
          ...historyState?.(),
        };
      if (method === 'messages.image') return generation === 1 ? { data: 'QUJD' } : {};
      if (method === 'chat.read')
        return {
          chatId: 'c',
          rows: [
            { id: 'r8', role: 'user', text: 'older question' },
            { id: 'r9', role: 'assistant', text: 'older answer' },
          ],
          more: !complete,
        };
      return {};
    },
  };
  withOutbox(runtime);
  return {
    runtime,
    listeners,
    unfollows: () => unfollows,
    reconnect: () => {
      generation++;
      live = true;
    },
  };
}
const newest = [
  { id: 'r10', role: 'user', text: 'newest question' },
  { id: 'r11', role: 'assistant', text: 'newest answer' },
];
const older = [
  { id: 'r8', role: 'user', text: 'older question' },
  { id: 'r9', role: 'assistant', text: 'older answer' },
];
async function open(snapshot: () => object[], complete = false, historyState?: () => object) {
  g.__scrolledToEnd = [];
  document.body.replaceChildren();
  const { runtime, listeners, reconnect, unfollows } = rig(snapshot, complete, historyState);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ unmount: () => root.unmount() });
  const drafts = fakeDraft('');
  const render = async (offline = false, chatId = 'c') => {
    await act(async () => root.render(createElement(Thread, { runtime, chatId, back: () => {}, drafts, offline })));
    await flush();
  };
  await render();
  const ev = () => g.__scrollEvents;
  const report = (y: number) =>
    act(async () =>
      ev().onScroll({ nativeEvent: { contentOffset: { y }, contentSize: { height: 3000 }, layoutMeasurement: { height: 600 } } }),
    );
  const node = (text: string) => [...host.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === text) ?? null;
  const count = (text: string) => host.textContent!.split(text).length - 1;
  // the chat is read again: a gap in the live events makes the phone read it from the start
  const readAgain = async () => {
    await act(async () => listeners.current({ kind: 'event', chatId: 'c', ev: 'items.append', feedSeq: 1, live: false, items: [] }));
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 400)));
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    await flush();
  };
  return { host, ev, report, node, count, readAgain, render, reconnect, unfollows };
}

test('a disconnect and a shorter follow keep already loaded history and its photo in place', async () => {
  let rows: object[] = [{ id: 'pic', role: 'user', text: 'Photo already sent', images: 1 }, ...newest];
  const t = await open(() => rows, true);
  await click('Load earlier messages');
  const photo = t.node('Photo already sent');
  assert.ok(photo);
  const image = () => t.host.querySelector('img[src="data:image/jpeg;base64,QUJD"]');
  const thumbnail = image();
  assert.ok(thumbnail, 'initial thumbnail is rendered');
  assert.ok(t.node('older question'));
  await click('Open picture');
  const viewer = () => document.querySelector('button[aria-label="Close image"]');
  assert.ok(viewer(), 'the attached image opened in the viewer');
  t.reconnect();
  await t.render(true);
  assert.ok(viewer(), 'the open viewer survives a lost connection');
  assert.equal(t.node('Photo already sent'), photo);
  assert.equal(image(), thumbnail, 'a replacement transport alone does not blank a decoded thumbnail');
  assert.ok(t.node('older question'), 'disconnect does not swap the transcript for a text-only stub');
  rows = newest;
  await t.render();
  assert.ok(viewer(), 'the viewer is still open after the new transport has followed the chat');
  assert.equal(t.node('Photo already sent'), photo, 'the new tail overlaps and does not evict the older photo message');
  assert.equal(t.count('Photo already sent'), 1);
  assert.equal(image(), thumbnail, 'the same photo tile survives a live-items snapshot');
  assert.ok(t.node('older question'));
  assert.match(t.host.textContent!, /This is the start of the chat/);
  assert.doesNotMatch(t.host.textContent!, /Load earlier messages/);
  await t.render(true, 'other');
  assert.equal(t.node('Photo already sent'), null, 'another chat cannot inherit the offline snapshot');
  assert.equal(image(), null);
});

test('the older rows a reader paged back to stay, once each and in the same elements, when the chat is read again while they are away from the end', async () => {
  let rows: object[] = newest;
  const t = await open(() => rows);
  await click('Load earlier messages');
  assert.ok(t.node('older question'));
  // the reader scrolls up from the end
  await t.report(2400);
  await act(async () => t.ev().onScrollBeginDrag());
  await t.report(1800);
  await act(async () => t.ev().onScrollEndDrag({ nativeEvent: { velocity: { y: 0 } } }));
  const question = t.node('older question');
  const answer = t.node('older answer');
  // the read again reaches back over the rows they paged (it asks for as many as are on screen)
  rows = [...older, ...newest];
  await t.readAgain();
  assert.equal(t.count('older question'), 1, 'one copy of each message');
  assert.equal(t.count('older answer'), 1);
  assert.equal(t.node('older question'), question, 'the same element: not drawn anew under the reader');
  assert.equal(t.node('older answer'), answer);
  const text = t.host.textContent!;
  assert.ok(text.indexOf('older answer') < text.indexOf('newest question'), 'in order');
  assert.match(text, /Load earlier messages/, 'the page cursor and what is still above are kept');
});

test('a fast reconnect that skips the offline frame still follows again without unfollowing the replacement transport', async () => {
  let rows: object[] = newest;
  const t = await open(() => rows);
  const first = t.node('newest question');
  rows = [...newest, { id: 'r12', role: 'assistant', text: 'answered after replacing the link' }];
  t.reconnect();
  await t.render();
  assert.ok(t.node('answered after replacing the link'));
  assert.equal(t.node('newest question'), first);
  assert.equal(t.unfollows(), 0, 'cleanup for the first connection never reaches its replacement');
});

test('a reconnect with partial empty history keeps a photo, but a complete empty answer from a new history epoch clears it', async () => {
  const photo = { id: 'pic', role: 'user', text: 'My older photo', images: 1 };
  let rows: object[] = [photo];
  let state: object = { historyEpoch: 'original' };
  const t = await open(
    () => rows,
    true,
    () => ({ itemsShape: 'items', items: [], history: rows, ...state }),
  );
  await click('Open picture');
  t.reconnect();
  rows = [];
  state = { historyEpoch: 'original', historyStale: true };
  await t.render();
  assert.ok(t.node('My older photo'));
  assert.ok(document.querySelector('button[aria-label="Close image"]'));
  t.reconnect();
  state = { historyEpoch: 'rewound' };
  await t.render();
  assert.equal(t.node('My older photo'), null);
  assert.equal(document.querySelector('button[aria-label="Close image"]'), null);
});

test('a reader at the end gets the new snapshot, with each message once', async () => {
  let rows: object[] = newest;
  const t = await open(() => rows);
  await click('Load earlier messages');
  await t.report(2400);
  rows = [...older, ...newest];
  await t.readAgain();
  assert.equal(t.count('older question'), 1);
  assert.equal(t.count('older answer'), 1);
  assert.equal(t.count('newest answer'), 1);
});

test('the rows of a read again that the held pages already show are the only ones dropped', () => {
  const held = heldIds([{ id: 'a' }, { id: 7 }, { id: '' }, {}]);
  assert.deepEqual([...held].sort(), ['7', 'a']);
  const rows = [{ id: 'a' }, { id: 7 }, { id: 'b' }, {}].map((r) => ({ role: 'user', text: 't', ...r }));
  assert.deepEqual(
    withoutHeld(rows, held).map((r) => r.id),
    ['b', undefined],
  );
  assert.equal(withoutHeld(rows, new Set()), rows, 'nothing held: nothing dropped');
});
