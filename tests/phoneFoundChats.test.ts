// The home's search finds chats this phone has not loaded: the computer looks through all of them; one too old to search, or that fails, leaves the chats at hand and the way to load more.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { BY_PROJECT } from './support/phone/home-layout';
import { scripted } from './support/phone/m3';
import { waitFor } from './support/waitFor';

const at = (name: string) => import(`../mobile/src/${name}`);
const { MobileApp } = await at('MobileApp');
const { FIND_AGAIN_MS, FIND_WAIT_MS, FOUND_MAX, useFoundChats, withFound } = await at('useFoundChats');
const { createListStatus } = await at('listStatus');

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u', name: 'Dana' },
  pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
  selectedPair: 'p',
  error: null,
};
const chat = (id: string, title: string, more: object = {}) => ({ id, title, state: 'idle', harness: 'codex', project: 'App', ...more });
/** The page the phone loads, and the older chats only the computer knows. */
const NEW = [chat('n1', 'Fix login'), chat('n2', 'Write docs')];
const OLD = [chat('o1', 'Login of last year'), chat('o2', 'Old login card', { state: 'waiting' })];
type Search = (query: string, limit: number) => unknown;
/** A computer that searches as today's does. */
const searches: Search = (query) => ({
  chats: [...NEW, ...OLD].filter((c) => c.title.toLowerCase().includes(query.toLowerCase())),
  more: false,
  query,
});

/** Real time passes: the search waits for a pause in the typing. */
const pause = async () => {
  await act(() => new Promise((next) => setTimeout(next, 20)));
  await flush();
};
const left: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const leave of left.splice(0)) await leave();
});
async function home(find: Search, more = true) {
  const asked: string[] = [];
  const opened: string[] = [];
  const s = scripted((method: string, params: any) => {
    if (method === 'machine.hello')
      return { capabilities: { methods: ['chats.pin'], renameChats: true, permissionCeiling: 'auto-review' } };
    if (method === 'chats.pin') return { pinned: params.pinned };
    if (method.startsWith('chat.') && params?.chatId) opened.push(params.chatId);
    if (method !== 'chats.recent') return undefined;
    if (!params.query) return { chats: NEW, more };
    asked.push(params.query);
    return find(params.query, params.limit);
  }, online);
  s.runtime.start = async () => {};
  const listeners = new Set<(event: object) => void>();
  s.runtime.onEvent = (listener: any) => (listeners.add(listener), () => listeners.delete(listener));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  left.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(createElement(MobileApp, { runtime: s.runtime, homeLayout: BY_PROJECT })));
  await flush();
  const row = (title: string) => host.querySelector(`button[aria-label="Open chat ${title}"]`) as any;
  return {
    host,
    asked,
    opened,
    row,
    /** The computer says that its list changed. */
    changed: () => act(async () => listeners.forEach((listener) => listener({ ev: 'chats.changed' }))),
    text: () => host.textContent!,
    rows: () =>
      [...host.querySelectorAll('button[aria-label^="Open chat"]')].map((b) => b.getAttribute('aria-label')!.replace('Open chat ', '')),
    loads: () => [...host.querySelectorAll('button')].some((b) => b.textContent === 'Load more chats'),
    /** Until the computer has answered. */
    settled: () =>
      waitFor(() => asked.length > 0 && !host.textContent!.includes('Searching all chats…'), 'the search to be answered', { step: pause }),
  };
}

test('a search finds a chat that is not loaded, says while it looks, and leaves the list as it was when it closes', async () => {
  const v = await home(searches);
  assert.deepEqual(v.rows(), ['Fix login', 'Write docs']);
  assert.ok(v.loads());
  await click('Search');
  await inputText('Search chats', 'log');
  await inputText('Search chats', 'login ');
  assert.deepEqual(v.rows(), ['Fix login'], 'what the phone holds is there at once');
  assert.match(v.text(), /Searching all chats…/);
  await v.settled();
  assert.deepEqual(v.asked, ['login'], 'the letters typed meanwhile are one question');
  assert.deepEqual([...v.rows()].sort(), ['Fix login', 'Login of last year', 'Old login card']);
  assert.equal(v.loads(), false, 'the computer looked through all of them');
  await inputText('Search chats', 'login of');
  assert.deepEqual(v.rows(), ['Login of last year'], 'the next letters narrow what was found while they are asked for');
  await click('Cancel');
  assert.deepEqual(v.rows(), ['Fix login', 'Write docs']);
  await click('Search');
  await inputText('Search chats', 'last year');
  assert.deepEqual(v.rows(), [], 'a new search starts from the list');
  assert.doesNotMatch(v.text(), /No chats found/, 'nothing is said to be missing before the computer has looked');
});

test('a found chat opens as a chat, a waiting one too; pinned, the search is asked again', async () => {
  const v = await home(searches);
  await click('Search');
  await inputText('Search chats', 'login');
  await v.settled();
  await act(async () => v.row('Login of last year').__press.onLongPress());
  await flush();
  await click('Pin');
  await waitFor(() => v.asked.length === 2, 'the search to be asked again', { step: pause });
  await act(async () => v.row('Old login card').click());
  await flush();
  assert.ok(v.opened.includes('o2'), 'its page is read: the quick review goes through the loaded chats only');
});

test('a chat only the search found follows its computer too: renamed there, it is listed under its new name', async () => {
  let title = 'Login of last year';
  const v = await home((query) => ({ chats: [chat('o1', title)], more: false, query }));
  await click('Search');
  await inputText('Search chats', 'login');
  await v.settled();
  assert.ok(v.row('Login of last year'));
  title = 'Login, done';
  await v.changed();
  await waitFor(() => !!v.row('Login, done'), 'the new name', { step: pause });
  assert.equal(v.row('Login of last year'), null);
  assert.deepEqual(v.asked, ['login', 'login']);
});

test('a question that is not answered is asked again under its reason, and what was found before stays', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answers = false;
  let asked = 0;
  let words = 'Connection closed';
  const ask = async () => {
    asked++;
    if (!answers) throw new Error(words);
    return { chats: OLD, more: false, query: 'login' };
  };
  const list = createListStatus();
  let seen: any;
  const Probe = () => ((seen = useFoundChats(ask, 'login', list)), null);
  const root = createRoot(document.createElement('div'));
  left.push(async () => act(async () => root.unmount()));
  const pass = (ms: number) => act(async () => t.mock.timers.tick(ms));
  await act(async () => root.render(createElement(Probe)));
  await pass(FIND_WAIT_MS);
  assert.deepEqual([asked, seen.looking, seen.why], [1, true, null], 'the header tells a lost line');
  words = 'Request timed out';
  await pass(FIND_AGAIN_MS);
  assert.deepEqual([asked, seen.looking, seen.why, seen.chats.length], [2, false, "Your computer didn't answer. Try again.", 0]);
  answers = true;
  await pass(FIND_AGAIN_MS);
  assert.deepEqual([asked, seen.looking, seen.why, seen.chats.length], [3, false, null, 2]);
  answers = false;
  await act(async () => list.set({ reading: true }));
  await act(async () => list.set({ reading: false }));
  await pass(FIND_WAIT_MS);
  assert.deepEqual([asked, seen.looking, seen.why, seen.chats.length], [4, false, null, 2]);
});

test('a search that is closed takes its reason with it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ask = async () => {
    throw new Error('Request timed out');
  };
  const seen: (string | null)[] = [];
  const Probe = ({ words }: { words: string }) => (seen.push(useFoundChats(ask, words).why), null);
  const root = createRoot(document.createElement('div'));
  left.push(async () => act(async () => root.unmount()));
  const draw = (words: string) => act(async () => root.render(createElement(Probe, { words })));
  await draw('login');
  await act(async () => t.mock.timers.tick(FIND_WAIT_MS));
  assert.match(seen.at(-1)!, /didn't answer/);
  await draw('');
  await draw('login');
  assert.equal(seen.at(-1), null, 'the same words again start afresh');
});

test('an answer that comes after a newer one, or after the search was closed, changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const out: { good: (page: object) => void; bad: (e: Error) => void }[] = [];
  const ask = () => new Promise((good, bad) => out.push({ good, bad }));
  const list = createListStatus();
  let seen: any;
  const Probe = ({ words }: { words: string }) => ((seen = useFoundChats(ask, words, list)), null);
  const root = createRoot(document.createElement('div'));
  left.push(async () => act(async () => root.unmount()));
  const draw = (words: string) => act(async () => root.render(createElement(Probe, { words })));
  const pass = (ms: number) => act(async () => t.mock.timers.tick(ms));
  const found = () => seen.chats.map((c: { id: string }) => c.id);
  const answer = (n: number, id: string) => act(async () => out[n].good({ chats: [chat(id, 'Login')], more: false, query: 'login' }));
  await draw('login');
  await pass(FIND_WAIT_MS);
  for (const reading of [true, false]) await act(async () => list.set({ reading }));
  await pass(FIND_WAIT_MS);
  assert.equal(out.length, 2, 'the list was read again while the first question was out');
  await answer(1, 'new');
  await answer(0, 'old');
  assert.deepEqual(found(), ['new']);
  for (const reading of [true, false]) await act(async () => list.set({ reading }));
  await pass(FIND_WAIT_MS);
  await draw('');
  await act(async () => out[2].bad(new Error('timeout')));
  await pass(FIND_AGAIN_MS);
  assert.deepEqual([out.length, found()], [3, []], 'a closed search is not asked again');
});

test('an older computer leaves the chats at hand and the way to load more; one that does not answer is not taken for one without the chat', async () => {
  const older = await home(() => ({ chats: NEW, more: true }));
  await click('Search');
  await inputText('Search chats', 'last year');
  await older.settled();
  assert.match(older.text(), /No chats found/);
  assert.ok(older.loads());
  await left.pop()!();
  const failing = await home(() => {
    throw new Error('Request timed out');
  });
  await click('Search');
  await inputText('Search chats', 'docs');
  await waitFor(() => failing.asked.length > 0, 'the search to be asked', { step: pause });
  assert.deepEqual(failing.rows(), ['Write docs']);
  assert.ok(failing.loads());
  assert.match(failing.text(), /Your computer didn't answer\. Try again\./);
  assert.doesNotMatch(failing.text(), /No chats found|Searching all chats…/, 'no answer is not "no chats"');
  await inputText('Search chats', 'zzz');
  await waitFor(() => failing.asked.includes('zzz') && !failing.text().includes('Searching all chats…'), 'the next words fail too', {
    step: pause,
  });
  assert.deepEqual(failing.rows(), []);
  assert.doesNotMatch(failing.text(), /No chats found/);
});

test('more matches than one answer holds are said; a list that holds every chat asks nothing', async () => {
  let limit = 0;
  const many = await home((query, n) => {
    limit = n;
    return { chats: OLD, more: true, query };
  });
  await click('Search');
  await inputText('Search chats', 'l');
  await many.settled();
  assert.equal(limit, FOUND_MAX);
  assert.match(many.text(), /More chats match\. Keep typing\./);
  await left.pop()!();
  const all = await home(searches, false);
  await click('Search');
  await inputText('Search chats', 'zzz');
  assert.match(all.text(), /No chats found/);
  assert.deepEqual(all.asked, []);
});

test('a chat in the list and in what was found is the list’s own; without a list there is nothing to add to', () => {
  const listed = [{ id: 'a', state: 'waiting' }];
  assert.deepEqual(withFound(listed, [{ id: 'a', state: 'running' }, { id: 'b' }]), [...listed, { id: 'b' }]);
  assert.equal(withFound(listed, []), listed);
  assert.equal(withFound(null, listed), null);
});
