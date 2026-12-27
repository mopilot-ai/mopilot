// The place under a chat's last message as the person sees it in the followed chat: what the agent does while nothing above shows it, then Copy, Retry and Changes; for a turn that stopped, the way on.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { fakeDraft } from './support/phone/drafts';
const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);
const feedPath = '../mobile/src/presentation/followFeed';
const { FRAME_MS } = await import(feedPath);

/** The timer before any test fakes it. */
const realSetTimeout = globalThis.setTimeout;
const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  mock.timers.reset();
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});

type Rig = ReturnType<typeof scripted> & { host: HTMLElement; emit: (e: any) => Promise<void>; render: (props?: any) => Promise<void> };
async function mount(follow: any, handler: (m: string, p: any) => unknown = () => undefined, props: any = {}): Promise<Rig> {
  const rig = scripted((m, p) => (m === 'chat.follow' ? follow : handler(m, p)));
  // the app's runtime keeps every listener, and the screen and the chip's refresh each add one
  const listeners = new Set<(e: any) => void>();
  rig.runtime.onEvent = (f: any) => (listeners.add(f), () => listeners.delete(f));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const render = async (more: any = {}) =>
    act(async () =>
      root.render(
        createElement(Thread, {
          runtime: rig.runtime,
          chatId: 'c',
          back: () => {},
          drafts: fakeDraft(''),
          ...props,
          ...more,
        }),
      ),
    );
  await render();
  await flush();
  // an event is shown at once when the feed was quiet and with the ones right after it when the 16 ms frame window ends: the test waits that out, so each emit is on screen when it returns
  const frame = async () => {
    // a test that fakes the clock's timers moves the window with it; one that does not waits it out for real
    try {
      mock.timers.tick(FRAME_MS + 4);
    } catch {
      // timers are not faked here
    }
    await new Promise((resolve) => realSetTimeout(resolve, FRAME_MS + 4));
  };
  return {
    ...rig,
    host,
    render,
    emit: (e) =>
      act(async () => {
        listeners.forEach((l) => l({ kind: 'event', chatId: 'c', ...e }));
        await frame();
      }),
  };
}
const text = (host: HTMLElement) => host.textContent!;
const button = (host: HTMLElement, label: RegExp) =>
  [...host.querySelectorAll('button[role="button"]')].find((b) => label.test(b.getAttribute('aria-label') ?? ''));
const press = async (b: Element | undefined) => {
  assert.ok(b, 'a button to press');
  await act(async () => (b as HTMLElement).click());
};
const history = [
  { role: 'user', text: 'Clean up the build output' },
  { role: 'step', text: 'Read /repo/a.ts' },
  { role: 'step', text: 'Read /repo/b.ts' },
  { role: 'step', text: 'Ran npm test' },
  { role: 'assistant', text: 'All clean.' },
];
const idle = { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: history };

test('the steps between two pieces of text are one line, which opens the sheet that lists them; the turn says nothing of itself', async () => {
  const { host } = await mount(idle);
  assert.ok(button(host, /^Read 2 files, ran 1 command$/));
  assert.match(text(host), /All clean\./);
  assert.doesNotMatch(text(host), /Read \/repo\/a\.ts|Worked/);
  await press(button(host, /^Read 2 files/));
  assert.match(text(host), /3 steps/);
  assert.match(text(host), /Read \/repo\/a\.ts/);
  assert.match(text(host), /Ran npm test/);
});

const running = (items: object[]) => ({
  rev: 1,
  feedSeq: 0,
  session: { turn: 'running', cards: [] },
  itemsShape: 'items',
  history: [{ role: 'user', text: 'Go' }],
  liveTurn: { id: 't1', status: 'running' },
  items,
});

test('a running step says what runs, between steps the agent thinks, and a time shows only from ten seconds and only for what the phone saw begin', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const step = (id: string, command: string, status: string) => ({ id, type: 'commandExecution', command, status });
  const { host, emit } = await mount(running([step('a', 'npm test', 'inProgress')]));
  assert.equal(button(host, /^Running npm test$/)!.getAttribute('aria-busy'), 'true');
  assert.doesNotMatch(text(host), /Thinking/, 'the step says what is done');
  await act(async () => mock.timers.tick(30_000));
  assert.doesNotMatch(text(host), /\d+s/, 'the phone did not see that step begin');
  await emit({ ev: 'items.update', feedSeq: 1, item: step('a', 'npm test', 'completed') });
  if (!/Thinking/.test(text(host))) await emit({ ev: 'items.append', feedSeq: 2, live: true, items: [step('a', 'npm test', 'completed')] });
  assert.ok(button(host, /^Ran npm test$/));
  assert.match(text(host), /Thinking/);
  await act(async () => mock.timers.tick(9_000));
  assert.doesNotMatch(text(host), /\d+s/, 'under ten seconds there is nothing worth telling');
  await act(async () => mock.timers.tick(3_000));
  assert.match(text(host), /Thinking · 1[0-3]s/);
  // the next step takes the line's place, with a time of its own
  await emit({ ev: 'items.append', feedSeq: 3, live: true, items: [step('b', 'npm run build', 'inProgress')] });
  assert.doesNotMatch(text(host), /Thinking/);
  await act(async () => mock.timers.tick(12_000));
  assert.match(text(host), /Running npm run build · 1[0-3]s/);
  // the reply is written: nothing is said under it, until it has been still for two seconds
  await emit({ ev: 'items.append', feedSeq: 4, live: true, items: [{ id: 'r', type: 'agentMessage', text: 'Built.' }] });
  assert.doesNotMatch(text(host), /Thinking/);
  await act(async () => mock.timers.tick(2_100));
  assert.match(text(host), /Built\.Thinking/);
  await emit({ ev: 'session.patch', rev: 4, patch: { turn: 'idle' } });
  assert.doesNotMatch(text(host), /Thinking|Worked/);
  assert.ok(button(host, /^Copy reply$/));
});

test('the agent’s thinking has the name it gave it, and a compaction its own', async () => {
  const named = await mount(running([{ id: 'x', type: 'reasoning', summary: ['**Reading the tests**\n\nFirst…'] }]));
  assert.match(text(named.host), /Reading the tests/);
  assert.doesNotMatch(text(named.host), /Thinking|First…/);
  const compact = await mount(running([{ id: 'y', type: 'contextCompaction' }]));
  assert.match(text(compact.host), /Compacting the chat/);
});

test('a turn that stopped says so once, with the one thing to do about it', async () => {
  // a failure the computer only reports as a state: the list says how it ended, whatever ended it
  const failed = await mount({ ...idle, session: { turn: 'failed', cards: [] } });
  assert.match(text(failed.host), /The agent stopped\./);
  assert.equal(button(failed.host, /^Copy reply$/), undefined, 'the way on, not the reply before it');
  const sent: unknown[][] = [];
  const queue = failed.runtime.send;
  failed.runtime.send = (...args: unknown[]) => (sent.push(args), queue(...args));
  await press([...failed.host.querySelectorAll('button')].find((b) => b.textContent === 'Retry'));
  assert.equal(sent.length, 1);
  // it failed before the chat was opened: the chat is idle, and the live feed keeps how its last turn ended
  const before = await mount({ ...idle, liveTurn: { id: 't1', status: 'failed' } });
  assert.match(text(before.host), /The agent stopped\./);
  // the agent is named once its menus are read
  const named = await mount({ ...idle, session: { turn: 'failed', cards: [] } }, (m) =>
    m === 'machine.hello'
      ? { capabilities: { methods: ['options.get'] } }
      : m === 'options.get'
        ? { harnessId: 'claude', harness: 'Claude Code', models: [], permission: { value: 'default', rows: [] } }
        : undefined,
  );
  assert.match(text(named.host), /Claude Code stopped\./);
  const lost = await mount(idle, undefined, { ended: 'lost' });
  assert.match(text(lost.host), /The agent stopped\.MoPilot closed while it was working\.Retry/);
  // a limit has its card: only the way on stands here
  const limited = { ...idle, items: [...history, { role: 'note', limit: true, text: 'Usage limit reached.' }] };
  const limit = await mount(limited);
  assert.match(text(limit.host), /Usage limit reachedAnother agent can continue this chat\.Switch agent/);
  assert.doesNotMatch(text(limit.host), /The agent stopped/);
  // the rows this phone kept are drawn before the computer answers: until it does there is no other agent to offer
  const kept = [
    { id: 'u', role: 'user', text: 'Go on' },
    { id: 'l', role: 'limit', text: 'Usage limit reached.' },
  ];
  const rowCache = { load: async () => kept, loadChat: async () => ({ rows: kept, changes: null }), save: async () => undefined };
  const away = await mount(new Promise(() => undefined), undefined, { historyKey: 'k', rowCache });
  assert.match(text(away.host), /Usage limit reached/);
  assert.equal(button(away.host, /^Switch agent/), undefined);
  assert.doesNotMatch(text(away.host), /Switch agent/);
  // the error a machine's turn ended with, in words a person can act on
  const error = (words: string) => ({
    ...idle,
    items: [...history, { id: 'e-t1', role: 'step', kind: 'other', ms: null, state: 'failed', text: words }],
  });
  const gone = await mount(error('The model claude-old does not exist or you do not have access to it.'));
  assert.match(text(gone.host), /The agent stopped\.That model is not available\.Switch model/);
  const other = await mount(error('The disk is full.'));
  assert.match(text(other.host), /The agent stopped\.The disk is full\.Retry/);
});

test('a message that waits under the turn leaves nothing offered for the turn before it', async () => {
  const waiting = { id: 'q', pairId: 'p', chatId: 'c', text: 'next', attachments: [], at: Date.now(), status: 'queued', error: null };
  const { host } = await mount(idle, undefined, { queued: [waiting] });
  assert.equal(button(host, /^Copy reply$/), undefined);
  assert.equal(button(host, /^Retry$/), undefined);
});

test('a finished turn copies its reply and retries your last message', async () => {
  const rig = await mount(idle);
  await press(button(rig.host, /^Copy reply$/));
  await flush();
  assert.equal((globalThis as any).__clipboard, 'All clean.');
  assert.ok(((globalThis as any).__haptics ?? []).includes('selection'), 'a copy ticks');
  // a refused copy stays quiet
  assert.ok(button(rig.host, /^Copied$/), 'the glyph says it was copied');
  (globalThis as any).__clipboardFails = true;
  await press(button(rig.host, /^Copied$/));
  await flush();
  assert.equal((globalThis as any).__clipboardFails, false);
  const sent: unknown[][] = [];
  const queue = rig.runtime.send;
  rig.runtime.send = (...args: unknown[]) => (sent.push(args), queue(...args));
  await press(button(rig.host, /^Retry$/));
  assert.deepEqual(sent, [['c', 'Clean up the build output', [], []]]);
});

test('a retry the phone cannot queue shows why', async () => {
  const rig = await mount(idle);
  rig.runtime.send = () => {
    throw new Error('The outbox is full.');
  };
  await press(button(rig.host, /^Retry$/));
  assert.match(text(rig.host), /The outbox is full\./);
  rig.runtime.send = () => {
    throw 'plain';
  };
  await press(button(rig.host, /^Retry$/));
  assert.match(text(rig.host), /plain/);
});

test('a turn without a reply or your message offers neither copy nor retry', async () => {
  const { host } = await mount({
    ...idle,
    items: [
      { role: 'step', text: 'Ran ls' },
      { role: 'step', text: 'Ran pwd' },
    ],
  });
  assert.equal(button(host, /^Copy reply$/), undefined);
  assert.equal(button(host, /^Retry$/), undefined);
});

test('a turn waiting for you says so, unless a card on screen says it', async () => {
  const { host, emit } = await mount(idle);
  await emit({ ev: 'session.patch', rev: 2, patch: { turn: 'awaitingUser' } });
  assert.match(text(host), /Waiting for you/);
  const card = { id: 'a', rev: 1, title: 'Run it?', choices: [{ key: 'yes', label: 'Yes' }] };
  await emit({ ev: 'session.patch', rev: 3, patch: { turn: 'awaitingUser', cards: [card] } });
  assert.match(text(host), /Run it\?/);
  assert.doesNotMatch(text(host), /Waiting for you/);
});

test('the line an answered card leaves goes once the chat goes on, and a card the computer still lists stays answered', async () => {
  const card = { id: 'a', rev: 1, title: 'Run this command?', detail: 'npm test', choices: [{ key: 'once', label: 'Allow once' }] };
  const { host, emit } = await mount({ ...idle, session: { turn: 'awaitingUser', cards: [card] } });
  await press(button(host, /^Allow once$/));
  assert.match(text(host), /Allow once · answered on this iPhone/);
  // a newer row before the computer took the card down: it does not ask again
  await emit({
    ev: 'items.append',
    feedSeq: 1,
    live: true,
    items: [{ id: 'n1', type: 'commandExecution', command: 'npm test', status: 'inProgress' }],
  });
  assert.match(text(host), /answered on this iPhone/);
  assert.equal(button(host, /^Allow once$/), undefined);
  await emit({ ev: 'session.patch', rev: 2, patch: { turn: 'running', cards: [] } });
  assert.match(text(host), /answered on this iPhone/, 'nothing newer yet');
  await emit({ ev: 'items.append', feedSeq: 2, live: true, items: [{ id: 'r', type: 'agentMessage', text: 'All green.' }] });
  assert.match(text(host), /All green\./);
  assert.doesNotMatch(text(host), /answered on/);
});

const files = (...counts: [number, number][]) => ({
  files: counts.map(([added, removed], i) => ({ path: `f${i}.ts`, status: 'modified', binary: false, added, removed })),
  total: counts.length,
});

test('a finished turn offers its changes with the lines changed, which opens the Changes screen', async () => {
  let opened = 0;
  const { host, emit, calls } = await mount(idle, (m) => (m === 'diff.list' ? files([3, 1], [1, 1]) : undefined), {
    review: () => opened++,
  });
  const chip = button(host, /^Changes, 4 added, 2 removed$/);
  assert.match(chip!.textContent!, /Changes \+4 −2/);
  assert.deepEqual(calls.find(([m]) => m === 'diff.list')![1], { chatId: 'c', scope: 'uncommitted' });
  await press(chip);
  assert.equal(opened, 1);
  // it goes while a turn runs and the Mac is not asked about every edit
  const reads = () => calls.filter(([m]) => m === 'diff.list').length;
  await emit({ ev: 'session.patch', rev: 2, patch: { turn: 'running' } });
  assert.equal(button(host, /^Changes/), undefined);
  const before = reads();
  await emit({ ev: 'session.patch', rev: 3, patch: { turn: 'idle' } });
  await flush();
  assert.equal(reads(), before + 1, 'the end of the turn reads the changes again');
  assert.ok(button(host, /^Changes, 4 added, 2 removed$/));
});

test('Changes names only what changed, and is absent without changes, a review screen or an answer', async () => {
  const only = async (reply: any, props: any = { review: () => {} }) =>
    (await mount(idle, (m) => (m === 'diff.list' ? reply : undefined), props)).host;
  assert.match(button(await only(files([2, 0])), /^Changes, 2 added, 0 removed$/)!.textContent!, /^Changes \+2(?! −)/);
  assert.match(button(await only(files([0, 5])), /^Changes, 0 added, 5 removed$/)!.textContent!, /^Changes −5/);
  assert.ok(button(await only(files([0, 0])), /^Changes$/), 'a renamed or binary file changed lines it cannot count');
  assert.equal(button(await only(files()), /^Changes/), undefined, 'no changed files');
  assert.equal(button(await only(files([1, 1]), {}), /^Changes/), undefined, 'where the app offers no review');
  assert.equal(button(await only({ nope: true }), /^Changes/), undefined, 'a malformed answer');
  const refused = await mount(
    idle,
    (m) => {
      if (m === 'diff.list') throw new Error('offline');
      if (m === 'machine.hello') throw new Error('no hello');
      return undefined;
    },
    { review: () => {} },
  );
  assert.equal(button(refused.host, /^Changes/), undefined, 'a Mac that cannot say adds no chip and no error');
  assert.doesNotMatch(text(refused.host), /offline/);
});

test('counts read for another chat never show in this one', async () => {
  let release: (v: unknown) => void = () => {};
  const handler = (m: string, p: any) => {
    if (m !== 'diff.list') return undefined;
    return p.chatId === 'c' ? files([1, 1]) : new Promise((r) => (release = r));
  };
  const { host, render } = await mount(idle, handler, { review: () => {} });
  assert.ok(button(host, /^Changes, 1 added, 1 removed$/));
  await render({ chatId: 'd' });
  await flush();
  assert.equal(button(host, /^Changes/), undefined, 'chat d has not been read yet');
  await act(async () => release(files([7, 0])));
  await flush();
  assert.ok(button(host, /^Changes, 7 added, 0 removed$/));
});

test('a read that returns after the chat changed is dropped', async () => {
  const slow: Record<string, (v: unknown) => void> = {};
  const handler = (m: string, p: any) => (m === 'diff.list' ? new Promise((r) => (slow[p.chatId] = r)) : undefined);
  const { host, render } = await mount(idle, handler, { review: () => {} });
  await render({ chatId: 'd' });
  await flush();
  await act(async () => slow.c(files([9, 9])));
  await flush();
  assert.equal(button(host, /^Changes/), undefined, 'the old chat answered late');
  await act(async () => slow.d(files([1, 0])));
  await flush();
  assert.ok(button(host, /^Changes, 1 added, 0 removed$/));
});

test("it never shows the last turn's counts while the next turn is read, and says only files when the list was cut short", async () => {
  let release: (v: unknown) => void = () => {};
  let reads = 0;
  const { host, emit } = await mount(
    idle,
    (m) => {
      if (m !== 'diff.list') return undefined;
      return ++reads === 1 ? files([3, 1]) : new Promise((r) => (release = r));
    },
    { review: () => {} },
  );
  assert.ok(button(host, /^Changes, 3 added, 1 removed$/));
  await emit({ ev: 'session.patch', rev: 2, patch: { turn: 'running' } });
  await emit({ ev: 'session.patch', rev: 3, patch: { turn: 'idle' } });
  assert.equal(button(host, /^Changes/), undefined, 'the old counts are gone until the new read lands');
  await act(async () => release({ ...files([10, 0]), omitted: 5 }));
  await flush();
  assert.ok(button(host, /^Changes$/), 'a list cut short has no honest line total');
});

test('the live reply keeps its row while it streams, so words reveal in place as they arrive', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 2_000_000 });
  const { host, emit } = await mount({
    rev: 1,
    feedSeq: 0,
    session: { turn: 'running', cards: [] },
    itemsShape: 'items',
    history: [{ role: 'user', text: 'Go' }],
    liveTurn: { id: 't1', status: 'running' },
    items: [{ id: 'r', type: 'agentMessage', text: 'Intro.' }],
  });
  assert.match(text(host), /Intro\./);
  await emit({ ev: 'items.delta', feedSeq: 1, itemId: 'r', field: 'text', text: '\n\nThe second block is half' });
  for (let i = 0; i < 20; i++) await act(async () => mock.timers.tick(50));
  assert.match(text(host), /second block/, 'words reveal as they arrive, without waiting for the block to finish');
  await emit({ ev: 'items.delta', feedSeq: 2, itemId: 'r', field: 'text', text: ' done.\n\nThird' });
  for (let i = 0; i < 20; i++) await act(async () => mock.timers.tick(50));
  assert.match(text(host), /The second block is half done\./);
});

test('a reply followed by a question for you is finished: it shows whole while the turn waits', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 3_000_000 });
  const { host, emit } = await mount({
    rev: 1,
    feedSeq: 0,
    session: { turn: 'running', cards: [] },
    itemsShape: 'items',
    history: [{ role: 'user', text: 'Go' }],
    liveTurn: { id: 't1', status: 'running' },
    items: [{ id: 'r', type: 'agentMessage', text: "I'll" }],
  });
  await emit({ ev: 'items.delta', feedSeq: 1, itemId: 'r', field: 'text', text: ' check the repository first.' });
  for (let i = 0; i < 5; i++) await act(async () => mock.timers.tick(50));
  assert.doesNotMatch(text(host), /repository first/, 'still being written');
  await emit({ ev: 'session.patch', rev: 2, patch: { turn: 'awaitingUser' } });
  for (let i = 0; i < 10; i++) await act(async () => mock.timers.tick(50));
  assert.match(text(host), /I'll check the repository first\./);
});
