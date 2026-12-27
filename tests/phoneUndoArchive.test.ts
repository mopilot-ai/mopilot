// A chat archived on this phone can be brought back for a few seconds: the phone has no list of archived chats, so without this a wrong tap could only be put right at the computer.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { BY_STATE } from './support/phone/home-layout';

const appPath = '../mobile/src/MobileApp';
const { MobileApp } = await import(appPath);
const undoPath = '../mobile/src/components/UndoArchive';
const { UndoArchive, lastArchived, UNDO_MS, UNDO_SPOKEN_MS } = await import(undoPath);

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u', name: 'Dana' },
  pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
  selectedPair: 'p',
  error: null,
};
const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  delete (globalThis as any).__phoneScreenReader;
  await act(async () => lastArchived.set(null));
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return host;
}
const undoButton = (host: HTMLElement) => host.querySelector('button[aria-label="Undo"]');
const line = (request: (method: string, params: any) => Promise<unknown>, pair = 'p', changed = () => {}) =>
  createElement(UndoArchive, { request, pair, changed });

/** The app on a computer with two chats that keeps what is archived; `refuse` is why it does not bring one back. */
async function app(refuse?: string) {
  const archived = new Set<string>();
  const asked: any[] = [];
  const s = scripted((method: string, params: any) => {
    if (method === 'machine.hello')
      return { capabilities: { methods: ['chats.archive'], archiveChats: true, permissionCeiling: 'auto-review' } };
    if (method === 'chats.archive') {
      asked.push(params);
      if (!params.archived && refuse) throw new Error(refuse);
      if (params.archived) archived.add(params.chatId);
      else archived.delete(params.chatId);
      return { archived: params.archived };
    }
    if (method === 'chats.recent')
      return {
        chats: ['Fix login', 'Write docs'].map((title) => ({ id: title, title, state: 'idle' })).filter((c) => !archived.has(c.id)),
      };
    return undefined;
  }, online);
  s.runtime.start = async () => {};
  const host = await mount(createElement(MobileApp, { runtime: s.runtime, homeLayout: BY_STATE }));
  const row = (title: string) => host.querySelector(`button[aria-label="Open chat ${title}"]`) as any;
  const archive = async (title: string) => {
    await act(async () => row(title).__press.onLongPress());
    await flush();
    await click('Archive');
    await flush();
  };
  return { host, asked, row, archive };
}

test('archiving a chat says so with Undo, which brings the chat back to the list', async () => {
  const v = await app();
  assert.equal(undoButton(v.host), null, 'nothing to undo yet');
  await v.archive('Write docs');
  assert.equal(v.row('Write docs'), null);
  assert.match(v.host.textContent!, /Archived/);
  await click('Undo');
  await flush();
  assert.deepEqual(v.asked, [
    { chatId: 'Write docs', archived: true },
    { chatId: 'Write docs', archived: false },
  ]);
  assert.ok(v.row('Write docs'), 'the row is back');
  assert.equal(undoButton(v.host), null, 'and the line is gone');
});

test('a chat that could not be brought back says why and can be tried again', async () => {
  const v = await app('Studio Mac is not answering');
  await v.archive('Fix login');
  await click('Undo');
  await flush();
  assert.match(v.host.textContent!, /Studio Mac is not answering/);
  assert.ok(undoButton(v.host));
  assert.equal(v.row('Fix login'), null);
});

test('a computer that does not say the chat is back is not taken at its word', async () => {
  const host = await mount(line(async () => ({})));
  await act(async () => lastArchived.set({ chatId: 'c1', pair: 'p' }));
  await click('Undo');
  await flush();
  assert.match(host.textContent!, /archive/i);
  assert.ok(undoButton(host));
});

for (const [spoken, stands, name] of [
  [false, UNDO_MS, 'the line stands five seconds'],
  [true, UNDO_SPOKEN_MS, 'a person who listens to the screen has half a minute, and hears that the chat was archived'],
] as const)
  test(name, async (t) => {
    (globalThis as any).__phoneScreenReader = spoken;
    (globalThis as any).__announced = [];
    const host = await mount(line(async () => ({})));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    await act(async () => lastArchived.set({ chatId: 'c1', pair: 'p' }));
    assert.deepEqual((globalThis as any).__announced, ['Archived']);
    await act(async () => lastArchived.set({ chatId: 'c2', pair: 'p' }));
    assert.deepEqual((globalThis as any).__announced, ['Archived', 'Archived'], 'the next one is said too');
    await act(async () => t.mock.timers.tick(stands - 1));
    assert.ok(undoButton(host), 'still there');
    await act(async () => t.mock.timers.tick(1));
    assert.equal(undoButton(host), null, 'gone');
  });

test('a chat of another computer is not offered: it could not be brought back through this one', async () => {
  const host = await mount(line(async () => ({}), 'other'));
  await act(async () => lastArchived.set({ chatId: 'c1', pair: 'p' }));
  assert.equal(undoButton(host), null);
});

test('on the way back to the computer the line is over', async () => {
  const host = await mount(line(async () => ({})));
  const show = (pair: string) => act(async () => mounted.at(-1)!.root.render(line(async () => ({}), pair)));
  await act(async () => lastArchived.set({ chatId: 'c1', pair: 'p' }));
  assert.ok(undoButton(host));
  await show('other');
  await show('p');
  assert.equal(undoButton(host), null);
});

test('an Undo that fails late leaves the chat archived after it its own Undo', async () => {
  let fail = (_: Error) => {};
  const host = await mount(line(() => new Promise((_, no) => (fail = no))));
  await act(async () => lastArchived.set({ chatId: 'c1', pair: 'p' }));
  await click('Undo');
  await act(async () => lastArchived.set({ chatId: 'c2', pair: 'p' }));
  await act(async () => fail(new Error('gone')));
  assert.equal(lastArchived.get().chatId, 'c2');
  assert.match(host.textContent!, /Archived/);
});

test('with Reduce Motion the line is there at once', async () => {
  (globalThis as any).__phoneReduceMotion = true;
  try {
    const host = await mount(line(async () => ({})));
    await act(async () => lastArchived.set({ chatId: 'c1', pair: 'p' }));
    assert.ok(undoButton(host));
    assert.equal(host.querySelector('[data-animated-style*="translateY"]'), null);
  } finally {
    delete (globalThis as any).__phoneReduceMotion;
  }
});
