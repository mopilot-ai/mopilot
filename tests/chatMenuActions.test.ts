// The chat actions every surface shares (src/session/chatMenuActions.ts): pin, unread, fork, archive, Copy link and Regenerate title, with why a title can't be written again and what each failure leaves behind.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, mockSource, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
import { chatLink } from '../shared/deepLink.mjs';

const store = fakeStore<any>({ pinned: {}, unread: {}, threads: { a: { id: 'a' } }, runtime: {} });
const calls: any[][] = [];
const record =
  (name: string) =>
  async (...args: any[]) =>
    void calls.push([name, ...args]);
let machine = false;
let write: (id: string, prompt: string) => Promise<{ name: string }> = async () => ({ name: 'New title' });
let renameFails = false;
mockSource('src/lib/hostChats.ts', { onMachineNow: () => machine });
stubStore({
  renameThread: async (id: string, name: string) => {
    calls.push(['rename', id, name]);
    if (renameFails) throw new Error('refused');
  },
  setState: store.setState,
  getState: store.getState,
  toast: (...a: any[]) => calls.push(['toast', ...a]),
  toastFailure: (what: string) => (e: any) => calls.push(['failure', what, e?.message]),
  archiveThread: record('archive'),
  forkThread: async (id: string) => {
    calls.push(['fork', id]);
    if (id === 'broken') throw new Error('no fork');
  },
});
installNativeStub({
  chats: { writeTitle: (id: string, p: string) => (calls.push(['write', id, p]), write(id, p)) },
  clipboard: { write: async (t: string) => void calls.push(['clip', t]) },
});
const actions = await import('../src/session/chatMenuActions.ts');
const { copyChatLink } = await import('../src/session/copyChatLink.ts');

const message = (text: string) => ({ type: 'userMessage', content: [{ type: 'text', text }] });
const withTurns = (id: string, ...items: unknown[][]) =>
  store.setState({ runtime: { [id]: { turns: items.map((i, n) => ({ id: `t${n}`, items: i })) } } });

beforeEach(() => {
  calls.length = 0;
  machine = false;
  renameFails = false;
  write = async () => ({ name: 'New title' });
  store.reset({ pinned: {}, unread: {}, threads: { a: { id: 'a' } }, runtime: {} });
});

test('pin toggles, mark unread sets, fork and archive say why they failed', async () => {
  actions.pinChat('a');
  assert.deepEqual(store.getState().pinned, { a: true });
  actions.pinChat('a');
  assert.deepEqual(store.getState().pinned, { a: false });
  actions.markChatUnread('a');
  assert.deepEqual(store.getState().unread, { a: true });
  await actions.forkChat('a');
  await actions.forkChat('broken');
  await actions.archiveChat('a');
  assert.deepEqual(calls, [
    ['fork', 'a'],
    ['fork', 'broken'],
    ['failure', "Couldn't fork the chat", 'no fork'],
    ['archive', 'a'],
  ]);
});

test('Copy link puts the chat link on the clipboard and says so', async () => {
  copyChatLink('acp:x:1');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [
    ['clip', chatLink('acp:x:1')],
    ['toast', 'Copied chat link'],
  ]);
});

test('a title is written again from the first message with text, however the chat is loaded', async () => {
  assert.equal(actions.regenerateTitleBlocked('a'), 'No message to name');
  const picture = { type: 'image', url: 'data:' };
  const first = { ...message('Fix the login redirect'), content: [picture, ...message('Fix the login redirect').content] };
  withTurns('a', [{ type: 'agentMessage' }, message('  ')], [first, message('later')]);
  assert.equal(actions.regenerateTitleBlocked('a'), null);
  await actions.regenerateChatTitle('a');
  assert.deepEqual(calls, [
    ['toast', 'Writing a new title…'],
    ['write', 'a', 'Fix the login redirect'],
    ['rename', 'a', 'New title'],
  ]);
});

test("a chat this window has not opened is titled from its row's first message", async () => {
  store.setState({ threads: { a: { id: 'a', preview: 'Port the exporter to Rust' } } });
  assert.equal(actions.regenerateTitleBlocked('a'), null);
  await actions.regenerateChatTitle('a');
  assert.deepEqual(calls.slice(1), [
    ['write', 'a', 'Port the exporter to Rust'],
    ['rename', 'a', 'New title'],
  ]);
});

test('a name typed while the title is being written stays', async () => {
  store.setState({ threads: { a: { id: 'a', name: 'Old', preview: 'hello' } } });
  write = async () => {
    store.setState({ threads: { a: { id: 'a', name: 'Typed by hand', preview: 'hello' } } });
    return { name: 'Written' };
  };
  await actions.regenerateChatTitle('a');
  assert.equal(calls.filter(([k]) => k === 'rename').length, 0);
});

test('a chat on a machine or a terminal chat says why, and no agent is asked', async () => {
  withTurns('a', [message('hello')]);
  machine = true;
  assert.equal(actions.regenerateTitleBlocked('a'), 'Not on a machine chat');
  await actions.regenerateChatTitle('a');
  machine = false;
  assert.equal(actions.regenerateTitleBlocked('terminal:t1'), 'This chat has no agent');
  assert.deepEqual(calls, [['toast', "Couldn't regenerate the title: not on a machine chat", 'error']]);
});

test('a writer that fails, or a rename that is refused, leaves the name and says why', async () => {
  withTurns('a', [message('hello')]);
  write = async () => {
    throw new Error('No title came back.');
  };
  await actions.regenerateChatTitle('a');
  write = async () => ({ name: 'Fresh' });
  renameFails = true;
  await actions.regenerateChatTitle('a');
  assert.deepEqual(
    calls.filter(([k, , tone]) => k === 'toast' && tone === 'error'),
    [
      ['toast', "Couldn't regenerate the title: No title came back.", 'error'],
      ['toast', "Couldn't regenerate the title: refused", 'error'],
    ],
  );
});

test('a second click while the title is being written waits for it; a chat closed meanwhile is not named', async () => {
  withTurns('a', [message('hello')]);
  let release: () => void = () => undefined;
  write = () => new Promise((r) => (release = () => r({ name: 'Slow' })));
  const first = actions.regenerateChatTitle('a');
  await actions.regenerateChatTitle('a');
  assert.equal(calls.filter(([k]) => k === 'write').length, 1);
  store.setState({ threads: {} });
  release();
  await first;
  assert.equal(calls.filter(([k]) => k === 'rename').length, 0);
  // the lock is let go: a later request writes again
  store.setState({ threads: { a: { id: 'a' } } });
  write = async () => ({ name: 'Again' });
  await actions.regenerateChatTitle('a');
  assert.deepEqual(calls.at(-1), ['rename', 'a', 'Again']);
});
