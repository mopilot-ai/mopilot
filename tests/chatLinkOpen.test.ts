// What this window does with a mopilot://chat/<id> link (src/session/chatLink.ts), on the real window store: the chat it names is shown, also when the link started the app and the lists are still being read, and a link that names nothing says so.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { impl, loadStore, reset, resetAll } from './support/store-harness.ts';
import { resetAttention } from '../src/lib/attention.ts';

const { store: S, resetState } = await loadStore();
const { openChatLink } = await import('../src/session/chatLink.ts');
const { lists } = await import('../src/store/sidebarSnapshot.ts');
const st = () => S.useStore.getState();
const said = () => st().toasts.map((t: { text: string }) => t.text);
const NONE = 'No chat matches that link';
const THREAD_READ = 'api.threadRead';

let asked: string[];
let codexChats: Record<string, unknown>;

beforeEach(() => {
  resetState();
  resetAll();
  resetAttention();
  reset();
  asked = [];
  codexChats = {};
  impl['attention.list'] = async () => [];
  impl[THREAD_READ] = async (id: string) => {
    asked.push(id);
    if (codexChats[id] === undefined) throw new Error('thread not found');
    return { thread: codexChats[id] };
  };
  S.useStore.setState({ toasts: [], threads: { here: { id: 'here' } as any } });
  lists.setState({ pending: [], expected: true });
});

test('a chat this window has, or one that needs the person, is shown at once', async () => {
  await openChatLink('here');
  assert.deepEqual(st().route, { name: 'thread', id: 'here' });
  impl['attention.list'] = async () => [{ chatId: 'late', kind: 'finished', host: null }];
  await openChatLink('late');
  assert.deepEqual(st().route, { name: 'thread', id: 'late' });
  assert.deepEqual(said(), []);
});

test('a link that names nothing says so and opens nothing; what is no id is no link', async () => {
  await openChatLink('claude:made-up');
  assert.deepEqual(said(), [NONE]);
  await openChatLink('made-up');
  assert.deepEqual([said(), asked.at(-1)], [[NONE, NONE], 'made-up'], 'Codex was asked, which lists a page at a time');
  for (const arg of [{ id: 'here' }, '', null]) await openChatLink(arg);
  assert.equal(said().length, 2);
  // another agent's id is not Codex's to look for
  await openChatLink('acp:gemini:gone');
  assert.deepEqual([said().length, asked.at(-1)], [3, 'made-up']);
  assert.deepEqual(st().route, { name: 'home' });
});

test('the link that starts the app waits for the lists, then shows its chat', async () => {
  lists.setState({ pending: ['claude', 'codex'] });
  const opening = openChatLink('claude:late');
  lists.setState({ pending: ['codex'] });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([st().route, said()], [{ name: 'home' }, []]);
  S.useStore.setState((s: any) => ({ threads: { ...s.threads, 'claude:late': { id: 'claude:late' } } }));
  lists.setState({ pending: [] });
  await opening;
  assert.deepEqual(st().route, { name: 'thread', id: 'claude:late' });
  // lists that never answer are not waited for for ever
  lists.setState({ pending: ['claude'] });
  await openChatLink('claude:nowhere', 5);
  assert.deepEqual(said(), [NONE]);
});

test('an older Codex chat than the lists hold is found by asking Codex', async () => {
  codexChats['019a-old'] = { id: '019a-old' };
  await openChatLink('019a-old');
  assert.deepEqual(st().route, { name: 'thread', id: '019a-old' });
  assert.deepEqual(said(), []);
});

test('a person who went on to something else meanwhile stays there', async () => {
  lists.setState({ pending: ['claude'] });
  const waiting = openChatLink('claude:late');
  await new Promise((r) => setTimeout(r, 5));
  S.navigate({ name: 'scheduled' });
  S.useStore.setState((s: any) => ({ threads: { ...s.threads, 'claude:late': { id: 'claude:late' } } }));
  lists.setState({ pending: [] });
  await waiting;
  assert.deepEqual([st().route, said()], [{ name: 'scheduled' }, []]);
  // also while Codex is asked
  let answer = (_: unknown) => {};
  impl[THREAD_READ] = () => new Promise((r) => (answer = r));
  const asking = openChatLink('019a-old');
  await new Promise((r) => setTimeout(r, 5));
  S.navigate({ name: 'projects' });
  answer({ thread: { id: '019a-old' } });
  await asking;
  assert.deepEqual([st().route, said()], [{ name: 'projects' }, []]);
});

test('of two links opened while the lists are read, the newest is shown and the older says nothing', async () => {
  lists.setState({ pending: ['claude', 'codex'] });
  const first = openChatLink('claude:one');
  const second = openChatLink('claude:two');
  await new Promise((r) => setTimeout(r, 5));
  S.useStore.setState((s: any) => ({
    threads: { ...s.threads, 'claude:one': { id: 'claude:one' }, 'claude:two': { id: 'claude:two' } },
  }));
  lists.setState({ pending: [] });
  await Promise.all([first, second]);
  assert.deepEqual([st().route, said()], [{ name: 'thread', id: 'claude:two' }, []]);
});
