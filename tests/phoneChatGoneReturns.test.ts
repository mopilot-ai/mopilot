// A chat the computer once said it does not have (a Mac still starting answers so) comes back by itself: the open page keeps asking, and any sign that the chat exists (a message of it the computer takes, its row in the chat list, the connection coming back) asks at once. A chat that really is gone keeps saying so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
const routePath = '../mobile/src/screens/ChatRoute';
const { ChatRoute } = await import(routePath);
const feedPath = '../mobile/src/presentation/followFeed';
const { FIRST_RETRY_MS, UNANSWERED_RETRY_MS } = await import(feedPath);

const NOTE = "That chat isn't in MoPilot.";
const gone = () => Object.assign(new Error(NOTE), { code: 'gone' });
const snap = {
  rev: 1,
  feedSeq: 0,
  session: { turnStatus: 'completed', cards: [] },
  itemsShape: 'rows',
  items: [{ key: 'a', role: 'assistant', text: 'Back again' }],
};

/** `mac.has`: whether the computer has the chat; `mac.stop`: what chat.stop answers. */
async function mount(held = false) {
  const mac: { has: boolean; hold: boolean; running: boolean; phase: string; fail?: string; release?: (error: Error) => void } = {
    has: false,
    hold: held,
    running: true,
    phase: 'online',
  };
  const calls: string[] = [];
  const listeners = new Set<() => void>();
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1, phase: mac.phase }),
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    onEvent: () => () => {},
    request: async (method: string) => {
      calls.push(method);
      // an answer takes a turn of the loop, as over a connection
      await new Promise((resolve) => setImmediate(resolve));
      if (method === 'chat.follow' && mac.hold) {
        mac.hold = false;
        await new Promise((_, reject) => (mac.release = reject));
      }
      if (method === 'chat.follow' && mac.fail) throw new Error(mac.fail);
      if (['chat.follow', 'chat.send', 'chat.stop'].includes(method)) {
        if (!mac.has) throw gone();
        if (method !== 'chat.follow') return { sent: true };
        return mac.running ? { ...snap, session: { turnStatus: 'running', turn: 'running', cards: [] } } : snap;
      }
      return {};
    },
  };
  withOutbox(runtime, { notify: () => listeners.forEach((fn) => fn()) });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const drafts = fakeDraft('');
  const render = async (row?: string) => {
    await act(async () =>
      root.render(
        createElement(ChatRoute, {
          pair: 'p',
          runtime,
          chatId: 'c',
          back: () => {},
          drafts,
          listed: row,
          changed: () => void (changes += 1),
        }),
      ),
    );
    await settle();
  };
  const settle = async () => {
    for (let i = 0; i < 6; i++) await flush();
  };
  await render();
  const count = (method: string) => calls.filter((c) => c === method).length;
  const follows = () => count('chat.follow');
  /** The connection drops and comes back, as the runtime tells it. */
  const reconnect = async () => {
    for (const phase of ['reconnecting', 'online']) {
      mac.phase = phase;
      await act(async () => listeners.forEach((fn) => fn()));
    }
    await settle();
  };
  let changes = 0;
  const close = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  return {
    mac,
    runtime,
    host,
    calls,
    follows,
    count,
    reconnect,
    changes: () => changes,
    render,
    settle,
    close,
    text: () => host.textContent!,
  };
}

test('a message the computer takes after saying the chat is gone reads the chat again and clears the note', async () => {
  const s = await mount();
  await act(async () => void s.runtime.send('c', 'hello'));
  await s.settle();
  assert.match(s.text(), /That chat isn't in MoPilot\./);
  const said = [...s.host.querySelectorAll<HTMLElement>('[role="alert"]')].find((el) => /isn't in MoPilot/.test(el.textContent!));
  assert.equal(JSON.parse(said!.dataset.style!).textAlign, 'center', 'a quiet sentence in the page, not a line of what failed');
  assert.equal(s.follows(), 1, 'a refused message is no sign that the chat exists');
  const menu = () => s.host.querySelector('[aria-label="Chat menu"]');
  assert.equal(menu(), null, 'nothing in the menu could be done to a chat that is not there');
  s.mac.has = true;
  await click('Send this message again');
  await s.settle();
  assert.equal(s.follows(), 2);
  assert.doesNotMatch(s.text(), /isn't in MoPilot/);
  assert.match(s.text(), /Back again/);
  assert.ok(menu(), 'the menu is back with the chat');
  await s.close();
});

test('cancelling the refused message is no sign: the chat is not read again', async () => {
  const s = await mount();
  await act(async () => void s.runtime.send('c', 'hello'));
  await s.settle();
  await click('Delete');
  await s.settle();
  assert.equal(s.follows(), 1);
  assert.match(s.text(), /That chat isn't in MoPilot\./);
  await s.close();
});

test('the chat list naming the chat, or changing its row, reads a gone chat again; the same row does not', async () => {
  const s = await mount();
  assert.equal(s.follows(), 1);
  // still not there: the note stays, and one sign costs one read
  await s.render('row 1');
  assert.equal(s.follows(), 2);
  assert.match(s.text(), /That chat isn't in MoPilot\./);
  await s.render('row 1');
  await s.render(undefined);
  assert.equal(s.follows(), 2, 'a row that is the same, or leaves, says nothing new');
  s.mac.has = true;
  await s.render('row 2');
  assert.equal(s.follows(), 3);
  assert.doesNotMatch(s.text(), /isn't in MoPilot/);
  assert.match(s.text(), /Back again/);
  // a chat that is there is not read again for its row
  await s.render('row 3');
  assert.equal(s.follows(), 3);
  await s.close();
});

test('a sign that came while the first read was out still counts, though that read then says the chat is gone', async () => {
  const s = await mount(true);
  await s.render('row 1');
  assert.equal(s.follows(), 1);
  s.mac.has = true;
  await act(async () => s.mac.release!(gone()));
  await s.settle();
  assert.equal(s.follows(), 2);
  assert.match(s.text(), /Back again/);
  await s.close();
});

test('a sign from when the chat was there does not take back a later answer that it is gone', async () => {
  const s = await mount();
  s.mac.has = true;
  await s.render('row 1');
  await s.render('row 2');
  const before = s.follows();
  // deleted on the computer, then acted on from the page still open
  s.mac.has = false;
  await click('Stop');
  await s.settle();
  assert.equal(s.follows(), before);
  assert.match(s.text(), /That chat isn't in MoPilot\./);
  // a later sign that it exists takes that answer back, though it came from an action and not from reading the chat
  s.mac.has = true;
  await s.render('row 3');
  assert.equal(s.follows(), before + 1);
  assert.doesNotMatch(s.text(), /isn't in MoPilot/);
  assert.match(s.text(), /Back again/);
  await s.close();
});

test('an open gone page with no list event recovers once the chat exists', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await mount();
  const wait = async (ms: number) => {
    await act(async () => t.mock.timers.tick(ms));
    await s.settle();
  };
  await wait(FIRST_RETRY_MS[0]);
  assert.equal(s.follows(), 2, 'asked again by itself');
  assert.match(s.text(), /That chat isn't in MoPilot\./);
  const menus = s.count('options.get');
  s.mac.has = true;
  await wait(FIRST_RETRY_MS[1]);
  assert.equal(s.follows(), 3);
  assert.doesNotMatch(s.text(), /isn't in MoPilot/);
  assert.match(s.text(), /Back again/);
  assert.ok(s.count('options.get') > menus, 'the menus a gone chat could not give are read again');
  assert.equal(s.changes(), 1, 'a list that does not name the chat yet is read again');
  await s.close();
});

test('a gone chat keeps its note through reads the connection loses, and any other refusal in between does not cost it its menus', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await mount();
  const wait = async (ms: number) => {
    await act(async () => t.mock.timers.tick(ms));
    await s.settle();
  };
  // enough refused reads that a lost connection would no longer be waited out quietly
  for (const ms of FIRST_RETRY_MS) await wait(ms);
  s.mac.fail = 'Request timed out';
  await wait(FIRST_RETRY_MS.at(-1)!);
  assert.match(s.text(), /That chat isn't in MoPilot\./, 'a lost read says nothing of the chat');
  assert.doesNotMatch(s.text(), /reach your computer/);
  s.mac.fail = 'The computer could not read this chat.';
  await wait(UNANSWERED_RETRY_MS);
  assert.match(s.text(), /could not read this chat/);
  const menus = s.count('options.get');
  s.mac.fail = undefined;
  s.mac.has = true;
  await wait(FIRST_RETRY_MS.at(-1)!);
  assert.match(s.text(), /Back again/);
  assert.ok(s.count('options.get') > menus);
  assert.equal(s.changes(), 1);
  await s.close();
});

test('the connection coming back asks for a gone chat at once', async () => {
  const s = await mount();
  s.mac.has = true;
  await s.reconnect();
  assert.equal(s.follows(), 2);
  assert.match(s.text(), /Back again/);
  await s.close();
});

test('a chat with rows on screen that an action said was gone comes back with the next read of it', async () => {
  const s = await mount();
  s.mac.has = true;
  await s.render('row 1');
  // the computer is starting again: the action is refused, then the chat is there once more, and its list row did not change
  s.mac.has = false;
  await click('Stop');
  await s.settle();
  assert.match(s.text(), /That chat isn't in MoPilot\./);
  s.mac.has = true;
  const changes = s.changes();
  await s.reconnect();
  assert.doesNotMatch(s.text(), /isn't in MoPilot/);
  assert.match(s.text(), /Back again/);
  assert.equal(s.changes(), changes, 'a list that names the chat has nothing to catch up on');
  await s.close();
});

test('a sign takes back only a line that says the chat does not exist', async () => {
  const hookPath = '../mobile/src/remote/useGoneChat';
  const { unlessGone } = await import(hookPath);
  assert.deepEqual(
    [unlessGone(NOTE), unlessGone('Your computer is offline.'), unlessGone(null)],
    [null, 'Your computer is offline.', null],
  );
});

test('a page with no rows says the chat is not there in the words of whichever request heard it', async () => {
  const statusPath = '../mobile/src/components/ChatTopStatus';
  const { ChatTopStatus } = await import(statusPath);
  const host = document.createElement('div');
  const root = createRoot(host);
  const page = { error: null, lost: null, unconfirmed: null, loaded: false, displayed: false, saved: false, offline: false, gone: true };
  const says = async (words: object) => {
    await act(async () => root.render(createElement(ChatTopStatus, { ...page, retry: () => {}, ...words })));
    return host.textContent;
  };
  assert.equal(await says({ lost: NOTE, error: 'Models could not be read.' }), NOTE, 'the read of the chat');
  assert.equal(await says({ error: NOTE }), NOTE, 'a message sent before it was read');
  await act(async () => root.unmount());
});
