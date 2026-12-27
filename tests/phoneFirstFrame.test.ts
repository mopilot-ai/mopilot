// The commit that answers a tap is light (list.md 3.4): closed sheets are built at their first opening, the ring, pill, agent, Changes and task line draw what the chat last showed and are replaced silently by the Mac's answer, and what the first frame does not need waits for the push to end.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { scripted } from './support/phone/m3';
import { fakeCache } from './support/phone/chat-cache-kit';

const p = (name: string) => `../mobile/src/${name}`;
const { OnFirstOpen } = await import(p('components/OnFirstOpen'));
const { ChatPills } = await import(p('components/ChatPills'));
const { RunningTasks } = await import(p('components/RunningTasks'));
const { useUsageRing } = await import(p('components/useUsageRing'));
const { Thread } = await import(p('screens/Thread'));
const { ownedRequest } = await import(p('remote/client'));
const { MacLinkProvider } = await import(p('macLink'));
const { forgetKnown, known, learn } = await import(p('remote/lastKnown'));
const { useKnownChat } = await import(p('remote/useKnownChat'));
const { enableTransitionDeferral, beginTransition, endTransition } = await import(p('transition'));
const { rememberRows, forgetRows } = await import(p('presentation/threadCache'));

let root: any;
let host: HTMLElement;
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = undefined;
  enableTransitionDeferral(false);
  forgetKnown();
  forgetRows();
});
async function show(element: any) {
  if (!root) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root.render(element));
  for (let i = 0; i < 6; i++) await flush();
}
const never = () => new Promise<never>(() => undefined);

test('A: a closed sheet is built when first opened and stays built once opened', async () => {
  let built = 0;
  function Sheet() {
    built++;
    return createElement('p', null, 'sheet');
  }
  const view = (open: boolean) => createElement(OnFirstOpen, { open }, createElement(Sheet));
  await show(view(false));
  assert.equal(built, 0);
  assert.equal(host.textContent, '');
  await show(view(true));
  assert.equal(host.textContent, 'sheet');
  await show(view(false));
  assert.equal(host.textContent, 'sheet', 'closing keeps it, so its motion and back handling run');
});

test('B: the pill draws its last words before the Mac names the controls, and opens nothing until then', async () => {
  let opened = 0;
  const last = { model: 'Opus 5.5', detail: 'High' };
  const pills = { openModel: () => opened++, openPermission: () => opened++ };
  await show(createElement(ChatPills, { controls: null, ...pills, last }));
  assert.match(host.textContent!, /Opus 5\.5/);
  assert.match(host.textContent!, /High/);
  await act(async () => (host.querySelector('button') as HTMLElement).click());
  assert.equal(opened, 0, 'a pick before the Mac answered is not offered, as today');
  const controls: any = {
    options: {
      models: [{ id: 'm', label: 'Sonnet 5', efforts: [] }],
      model: 'm',
      effort: null,
      permissions: [],
      permission: null,
      permissionLabel: null,
      macOnly: [],
      accounts: [],
    },
    harness: null,
    switching: false,
    harnesses: [],
    methods: {},
  };
  await show(createElement(ChatPills, { controls, ...pills, last }));
  assert.match(host.textContent!, /Sonnet 5/);
  assert.doesNotMatch(host.textContent!, /Opus 5\.5/, "the Mac's word replaces the remembered one");
  await act(async () => (host.querySelector('button') as HTMLElement).click());
  assert.equal(opened, 1);
  await show(createElement(ChatPills, { controls: null, ...pills }));
  assert.equal(host.textContent, '', 'nothing remembered, nothing drawn');
});

const now = Date.now();
const win = (used: number, resetsAt: number | null) => ({ label: 'w', usedPercent: used, resetsAt, at: now, stale: false });
const state = { phase: 'online', selectedPair: 'p', generation: 1, pairs: [{ pairId: 'p', name: 'Mac' }], presence: {}, user: null };
function Ring(props: any) {
  const ring = useUsageRing(props);
  return createElement('div', null, ring.button, ring.sheet);
}
const ringMac = (glance: () => unknown) => async (m: string) =>
  m === 'machine.hello' ? { capabilities: { methods: ['usage.glance'] } } : m === 'usage.glance' ? { glance: await glance() } : undefined;

test('C: the ring draws its last figure until the Mac answers, never one whose window has reset, and learns the answer', async () => {
  let release: (v: unknown) => void = () => undefined;
  const s = scripted(
    ringMac(() => new Promise((r) => (release = r))),
    state,
  );
  const request = ownedRequest(s.runtime, state);
  const learned: unknown[] = [];
  const last = { windows: [win(61, Math.round(now / 1000) + 3600), win(99, Math.round(now / 1000) - 5)] };
  await show(
    createElement(Ring, { request, online: true, target: { chatId: 'c' }, macName: 'Mac', last, learned: (v: unknown) => learned.push(v) }),
  );
  assert.ok(host.querySelector('button[aria-label="View usage, 61% used"]'), 'the window past its reset is not drawn; the other is');
  await act(async () => (host.querySelector('button') as HTMLElement).click());
  assert.doesNotMatch(host.textContent!, /Usage/, "the sheet needs the Mac's reading");
  const answer = { harness: 'claude', label: 'Claude Code', account: 'Work', computer: null, windows: [win(30, null)] };
  await act(async () => release(answer));
  for (let i = 0; i < 6; i++) await flush();
  assert.ok(host.querySelector('button[aria-label="View usage, 30% used"]'));
  assert.deepEqual(learned.at(-1), { windows: [{ usedPercent: 30, resetsAt: null, at: now, stale: false }] });
});

test('D: an answer of no ring takes the remembered ring away; an offline Mac draws none', async () => {
  const s = scripted(
    ringMac(() => null),
    state,
  );
  const request = ownedRequest(s.runtime, state);
  const learned: unknown[] = [];
  const last = { windows: [win(61, null)] };
  const props = { request, target: { chatId: 'c' }, macName: 'Mac', last, learned: (v: unknown) => learned.push(v) };
  await show(createElement(Ring, { ...props, online: true }));
  assert.equal(host.querySelector('button'), null);
  assert.equal(learned.at(-1), null);
  await show(createElement(Ring, { ...props, online: false }));
  assert.equal(host.querySelector('button'), null);
});

const taskMac = (tasks: unknown[]) => async (m: string) =>
  m === 'machine.hello' ? { capabilities: { runningTasks: true } } : m === 'chat.tasks' ? { now, tasks } : {};

test("E: the task line draws from memory at once, opens nothing, is dropped when old, and the Mac's answer replaces it", async () => {
  const learned: any[] = [];
  const memory = { count: 2, title: 'Review', startedAt: now - 72_000, ahead: 0, at: Date.now() - 1000 };
  const slow = async (m: string) => (m === 'machine.hello' ? never() : {});
  await show(createElement(RunningTasks, { request: slow, chatId: 'c', on: true, last: memory, learned: (v: unknown) => learned.push(v) }));
  const line = host.querySelector('button')!;
  assert.match(line.textContent!, /^2 running›?$/);
  await act(async () => line.click());
  assert.doesNotMatch(host.textContent!, /Stop ends only/, 'its tasks are not read yet');
  await show(
    createElement(RunningTasks, {
      request: slow,
      chatId: 'c',
      on: true,
      last: { ...memory, at: Date.now() - 6 * 60_000, startedAt: undefined },
    }),
  );
  assert.equal(host.querySelector('button'), null, 'a line from an earlier visit is not believed');
  await show(createElement(RunningTasks, { request: slow, chatId: 'c', on: true, last: { ...memory, startedAt: undefined } }));
  assert.match(host.querySelector('button')!.textContent!, /^2 running›?$/);
  const answered = taskMac([{ id: 't', kind: 'agent', title: 'Build', stoppable: true }]);
  await show(
    createElement(RunningTasks, { request: answered, chatId: 'c', on: true, last: memory, learned: (v: unknown) => learned.push(v) }),
  );
  await act(async () => new Promise((r) => setTimeout(r, 10)));
  for (let i = 0; i < 4; i++) await flush();
  assert.match(host.querySelector('button')!.textContent!, /1 running/);
  assert.equal(learned.at(-1).title, 'Build');
  await show(
    createElement(RunningTasks, { request: taskMac([]), chatId: 'c', on: true, last: memory, learned: (v: unknown) => learned.push(v) }),
  );
  await act(async () => new Promise((r) => setTimeout(r, 10)));
  for (let i = 0; i < 4; i++) await flush();
  assert.equal(host.querySelector('button'), null, 'the Mac says none: the line goes');
  assert.equal(learned.at(-1), null);
});

test('F: a computer that lists no tasks answers the strip too: the remembered line goes', async () => {
  const memory = { count: 1, title: 'Old', ahead: 0, at: Date.now() };
  const none = async (m: string) => (m === 'machine.hello' ? { capabilities: {} } : {});
  await show(createElement(RunningTasks, { request: none, chatId: 'c', on: true, last: memory }));
  assert.equal(host.querySelector('button'), null);
});

const chatControls = (over: any = {}): any => ({
  options: {
    models: [{ id: 'm', label: 'Opus 5.5', efforts: [{ id: 'h', label: 'High' }] }],
    model: 'm',
    effort: 'h',
    permissions: [],
    permission: 'default',
    permissionLabel: 'Ask first',
    macOnly: [],
    accounts: [],
  },
  harness: { id: 'claude', label: 'Claude Code' },
  switching: false,
  harnesses: [],
  methods: {},
  ...over,
});

test('G: the chat learns what the Mac read, not what the person picked or a move waits for, and keeps it with the rows when left', async () => {
  const { cache, disk } = fakeCache();
  const key = '["u","p","c"]';
  rememberRows(key, [{ key: 'a', role: 'user', text: 'hi' }]);
  const out: any = {};
  function Probe(props: any) {
    Object.assign(out, useKnownChat(key, cache, props.controls, props.lines));
    return null;
  }
  const props = (controls: any, lines?: any) => createElement(Probe, { controls, lines });
  await show(props(chatControls({ saving: true }), undefined));
  assert.equal(known(key), undefined, 'a pick on its way is not the chat');
  await show(props(chatControls({ switching: true }), null));
  assert.equal(known(key), undefined);
  await show(props(chatControls(), { files: 1, added: 2, removed: 3 }));
  assert.deepEqual(known(key), {
    agent: 'Claude Code',
    pill: { model: 'Opus 5.5', detail: 'High', permission: 'Ask first', permissionId: 'default' },
    changes: { files: 1, added: 2, removed: 3 },
  });
  await show(
    props(chatControls({ harness: null, options: { ...chatControls().options, models: [], model: null, permissionLabel: null } }), null),
  );
  assert.deepEqual(
    known(key),
    { agent: null, pill: null, changes: { files: 1, added: 2, removed: 3 } },
    'a count that could not be read leaves the last one',
  );
  assert.equal(out.last.agent, null);
  await act(async () => root.unmount());
  root = undefined;
  await flush();
  const saved = await cache.loadChat(key);
  assert.deepEqual(saved.known.changes, { files: 1, added: 2, removed: 3 });
  assert.ok(disk.has(key));
  // nothing unsaved, no rows, or no cache: nothing is written
  const before = disk.get(key);
  root = createRoot((host = document.body.appendChild(document.createElement('div'))));
  await act(async () => root.render(createElement(Probe, { controls: null })));
  await act(async () => root.unmount());
  root = undefined;
  assert.equal(disk.get(key), before);
  forgetRows();
  learn(key, { agent: 'Codex' });
  root = createRoot((host = document.body.appendChild(document.createElement('div'))));
  await act(async () => root.render(createElement(Probe, { controls: null })));
  await act(async () => root.unmount());
  root = undefined;
  await flush();
  assert.equal(disk.get(key), before, 'with no rows to keep nothing is written');
});

const followed = {
  rev: 1,
  feedSeq: 0,
  session: { turn: 'idle', turnStatus: 'idle', cards: [] },
  itemsShape: 'items',
  history: [{ role: 'user', text: 'hello' }],
  items: [],
};
function rigRuntime(extra: (m: string, params: any) => unknown = () => ({}), asked: string[] = [], follow: () => unknown = never) {
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1, outbox: [] }),
    onEvent: () => () => undefined,
    request: async (m: string, params: any) => {
      asked.push(m);
      return m === 'chat.follow' ? follow() : extra(m, params);
    },
  };
  withOutbox(runtime);
  return runtime;
}

test('H: the chat screen draws the last pill, agent, ring and task line in its first frame, before the Mac has said anything', async () => {
  const key = '["u","p","c"]';
  learn(key, {
    agent: 'Claude Code',
    ring: { windows: [{ usedPercent: 81, resetsAt: null, at: now, stale: false }] },
    tasks: { count: 3, title: 'Review', ahead: 0, at: Date.now() },
    changes: { files: 2, added: 5, removed: 1 },
    pill: { model: 'Opus 5.5', detail: 'High', permission: 'Ask first' },
  });
  const runtime = rigRuntime(never);
  await show(
    createElement(
      MacLinkProvider,
      { state, runtime },
      createElement(Thread, {
        runtime,
        chatId: 'c',
        historyKey: key,
        back: () => undefined,
        drafts: fakeDraft(''),
        review: () => undefined,
      }),
    ),
  );
  const text = host.textContent!;
  assert.match(text, /Opus 5\.5/);
  assert.match(text, /3 running/);
  await act(async () => (host.querySelector('button[aria-label="Chat menu"]') as HTMLElement).click());
  const entries = [...host.querySelectorAll('[data-menu="Chat menu"] [role="menuitem"]')].map((n) => n.getAttribute('aria-label'));
  assert.ok(entries.includes('Changes, +5 −1'), `the menu says the last Changes: ${entries}`);
  assert.ok(entries.includes('Permissions, Ask first'), 'and the last permission');
  assert.ok(host.querySelector('button[aria-label="View usage, 81% used"]'));
});

test('I: reads the first frame does not need wait for the push to end, then run', async () => {
  enableTransitionDeferral(true);
  beginTransition();
  const asked: string[] = [];
  const runtime = rigRuntime(
    (m) => (m === 'machine.hello' ? { capabilities: { methods: ['usage.glance'], runningTasks: true } } : {}),
    asked,
    () => followed,
  );
  await show(
    createElement(
      MacLinkProvider,
      { state, runtime },
      createElement(Thread, { runtime, chatId: 'c', back: () => undefined, drafts: fakeDraft(''), review: () => undefined }),
    ),
  );
  assert.deepEqual(
    asked.filter((m) => m !== 'chat.follow' && m !== 'machine.hello'),
    [],
    'no usage, controls, changes or tasks read during the push',
  );
  await act(async () => endTransition());
  for (let i = 0; i < 6; i++) await flush();
  for (const m of ['usage.glance', 'chat.tasks']) assert.ok(asked.includes(m), `${m} is read once the screen has appeared`);
});

test('E2: leaving the chat stamps the task line as seen now, so a quick return still believes it', async () => {
  const learned: any[] = [];
  await show(
    createElement(RunningTasks, {
      request: taskMac([{ id: 't', kind: 'agent', title: 'Build', stoppable: true }]),
      chatId: 'c',
      on: true,
      learned: (v: unknown) => learned.push(v),
    }),
  );
  await act(async () => new Promise((r) => setTimeout(r, 10)));
  for (let i = 0; i < 4; i++) await flush();
  const seen = learned.length;
  assert.ok(seen >= 1);
  await act(async () => root.unmount());
  root = undefined;
  assert.equal(learned.length, seen + 1);
  assert.equal(learned.at(-1).title, 'Build');
  assert.ok(learned.at(-1).at >= learned[0].at);
});

test('J: a chat opened from the sealed copy draws what its header and pill last showed, once the copy is read', async () => {
  const { cache } = fakeCache();
  const key = '["u","p","c"]';
  await cache.save(key, [{ key: 'a', role: 'user', text: 'hi' }], null, false, {
    agent: 'Codex',
    pill: { model: 'GPT 5.5', detail: 'Low' },
  });
  const runtime = rigRuntime(never);
  await show(
    createElement(
      MacLinkProvider,
      { state, runtime },
      createElement(Thread, { runtime, chatId: 'c', historyKey: key, rowCache: cache, back: () => undefined, drafts: fakeDraft('') }),
    ),
  );
  assert.match(host.textContent!, /GPT 5\.5/);
  assert.equal(known(key)?.agent, 'Codex');
});

test('K: a chat left while the sealed copy is still being read takes nothing from it; a computer that answers after the strip is gone changes nothing', async () => {
  const { cache } = fakeCache();
  const key = '["u","p","c"]';
  await cache.save(key, [{ key: 'a', role: 'user', text: 'hi' }], null, false, { agent: 'Codex' });
  let release: (v: unknown) => void = () => undefined;
  const slow = { ...cache, loadChat: () => new Promise((resolve) => (release = resolve)) };
  const runtime = rigRuntime(never);
  await show(
    createElement(
      MacLinkProvider,
      { state, runtime },
      createElement(Thread, { runtime, chatId: 'c', historyKey: key, rowCache: slow, back: () => undefined, drafts: fakeDraft('') }),
    ),
  );
  await act(async () => root.unmount());
  root = undefined;
  await act(async () => release({ rows: [], changes: null, known: { agent: 'Codex' } }));
  assert.equal(known(key), undefined);
  let hello: (v: unknown) => void = () => undefined;
  const late = async (m: string) => (m === 'machine.hello' ? new Promise((resolve) => (hello = resolve)) : {});
  await show(createElement(RunningTasks, { request: late, chatId: 'c', on: true }));
  await act(async () => root.unmount());
  root = undefined;
  await act(async () => hello({ capabilities: { runningTasks: true } }));
});

test('L: a sealed copy that cannot be written leaves the chat as it was', async () => {
  const key = '["u","p","c"]';
  rememberRows(key, [{ key: 'a', role: 'user', text: 'hi' }]);
  learn(key, { agent: 'Codex' });
  const refusing = { save: async () => Promise.reject(new Error('disk full')) };
  function Probe() {
    useKnownChat(key, refusing as any, null, undefined);
    return null;
  }
  await show(createElement(Probe));
  await act(async () => root.unmount());
  root = undefined;
  await flush();
});
