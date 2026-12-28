// The permission on the chat's page as the chat goes on: "next" goes once the turn that runs in the old mode is over, or the next one runs in the new mode; and a mode picked on the Mac shows once the chat runs in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { waitFor } from './support/waitFor';

const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);

const ROWS = [
  { id: 'read-only', label: 'Read-only', detail: 'Never edits files' },
  { id: 'auto-review', label: 'Approve for me', detail: '' },
  { id: 'full-access', label: 'Full access', detail: '' },
];

/** An open chat over a Mac that answers `mac.permission` for it. `tell` is a change of the session, as the Mac sends it. */
async function open(
  t: any,
  mac: { permission: { value: string; next?: string; rows?: { id: string; label: string }[] }; hold?: Promise<unknown>; fails?: number },
  session: Record<string, unknown>,
) {
  let listener: (e: any) => void = () => {};
  let rev = 1;
  let reads = 0;
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: (f: any) => ((listener = f), () => {}),
    request: async (method: string) => {
      if (method === 'machine.hello')
        return { capabilities: { methods: ['chat.follow', 'options.get', 'options.set'], permissionCeiling: 'auto-review' } };
      if (method === 'chat.follow') return { rev, feedSeq: 0, session: { cards: [], ...session }, itemsShape: 'rows', items: [] };
      if (method !== 'options.get') return {};
      reads += 1;
      if (mac.fails && mac.fails-- > 0) throw new Error('Request timed out');
      // the Mac answers how the chat stands as it is asked, however long the answer takes
      const permission = { rows: ROWS, ...mac.permission };
      await mac.hold;
      return { models: [{ id: 'm', label: 'Opus', efforts: [] }], model: 'm', effort: null, harness: 'Codex', permission };
    },
  };
  withOutbox(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  for (let i = 0; i < 4; i++) await flush();
  const shown = () => /(Read-only|Approve for me|Full access|Plan mode)( · next)?/.exec(host.textContent!)?.[0];
  return {
    shown,
    /** Until the pill says `words`: a change that is no turn's waits for the page's next commit. */
    comes: (words: string) =>
      waitFor(() => shown() === words, `the pill says ${words}`, { step: () => act(async () => new Promise((r) => setTimeout(r, 10))) }),
    reads: () => reads,
    tell: async (patch: Record<string, unknown>) => {
      Object.assign(session, patch); // a read of the chat after it says the same
      await act(async () => listener({ kind: 'event', chatId: 'c', ev: 'session.patch', rev: ++rev, patch }));
      for (let i = 0; i < 3; i++) await flush();
    },
  };
}

test('a pick made while a turn runs stops waiting when that turn is over (Codex)', async (t) => {
  const mac = { permission: { value: 'auto-review', next: 'read-only' } as { value: string; next?: string } };
  const chat = await open(t, mac, { turn: 'running', permission: 'auto-review' });
  await chat.comes('Read-only · next');
  mac.permission = { value: 'read-only' };
  await chat.tell({ turn: 'idle' });
  assert.equal(chat.shown(), 'Read-only');
});

test('a pick that waits for the next message waits until its turn runs in it (Claude Code)', async (t) => {
  const mac = { permission: { value: 'auto-review', next: 'read-only' } as { value: string; next?: string } };
  const chat = await open(t, mac, { turn: 'idle', permission: 'auto' });
  await chat.comes('Read-only · next');
  await chat.tell({ turn: 'running' });
  assert.equal(chat.shown(), 'Read-only · next', 'the agent has not said yet that it took it');
  mac.permission = { value: 'read-only' };
  await chat.tell({ permission: 'dontAsk' });
  await chat.comes('Read-only');
  const reads = chat.reads();
  await chat.tell({ turn: 'idle' });
  assert.equal(chat.reads(), reads, 'nothing waits any more, so nothing is asked');
});

test('an answer the Mac gave before the turn was over, and that comes after it, is not the last word', async (t) => {
  let answer: (v?: unknown) => void = () => {};
  const mac = {
    permission: { value: 'auto-review', next: 'read-only' } as { value: string; next?: string },
    hold: new Promise((r) => (answer = r)) as Promise<unknown> | undefined,
  };
  const chat = await open(t, mac, { turn: 'running', permission: 'auto-review' });
  assert.equal(chat.reads(), 1);
  mac.permission = { value: 'read-only' };
  mac.hold = undefined;
  await chat.tell({ turn: 'idle' });
  assert.equal(chat.reads(), 1, 'nothing was known to wait');
  await act(async () => answer());
  for (let i = 0; i < 3; i++) await flush();
  assert.equal(chat.shown(), 'Read-only');
  assert.equal(chat.reads(), 2);
});

test('a pick held back by another app that works in the chat is over when that app is done (Codex)', async (t) => {
  const mac = { permission: { value: 'auto-review', next: 'read-only' } as { value: string; next?: string } };
  const chat = await open(t, mac, { turn: 'idle', permission: 'auto-review', runningElsewhere: true });
  await chat.comes('Read-only · next');
  mac.permission = { value: 'read-only' };
  await chat.tell({ runningElsewhere: false });
  await chat.comes('Read-only');
});

test('the read at the end of the turn is made again when it fails: nothing else would take the word away', async (t) => {
  const mac = { permission: { value: 'auto-review', next: 'read-only' } as { value: string; next?: string }, fails: 0 };
  const chat = await open(t, mac, { turn: 'running', permission: 'auto-review' });
  await chat.comes('Read-only · next');
  const reads = chat.reads();
  mac.permission = { value: 'read-only' };
  mac.fails = 1;
  await chat.tell({ turn: 'idle' });
  await chat.comes('Read-only');
  assert.equal(chat.reads(), reads + 2);
});

test('a pick made while the agent is still starting the turn waits, once the turn turns out to run in the old mode (Codex)', async (t) => {
  // the Mac cannot say yet what the turn takes, so the pick stands
  const mac = { permission: { value: 'read-only' } as { value: string; next?: string } };
  const chat = await open(t, mac, { turn: 'running', permission: 'auto-review', activeTurn: { id: 'pending-1' } });
  await chat.comes('Read-only');
  mac.permission = { value: 'auto-review', next: 'read-only' };
  await chat.tell({ activeTurn: { id: 'turn-1' } });
  await chat.comes('Read-only · next');
  mac.permission = { value: 'read-only' };
  await chat.tell({ turn: 'idle', activeTurn: null });
  await chat.comes('Read-only');
});

test('a permission picked on the Mac shows as soon as the chat runs in it, and so does Plan', async (t) => {
  const mac = { permission: { value: 'auto-review' } as { value: string; rows?: { id: string; label: string }[] } };
  const chat = await open(t, mac, { turn: 'idle', permission: 'auto-review' });
  await chat.comes('Approve for me');
  mac.permission = { value: 'full-access' };
  await chat.tell({ turn: 'running', permission: 'full-access' });
  await chat.comes('Full access');
  mac.permission = { value: 'plan', rows: [{ id: 'plan', label: 'Plan mode' }, ...ROWS] };
  await chat.tell({ turn: 'idle', plan: true });
  await chat.comes('Plan mode');
});

test('nothing is asked while the chat goes on in the mode it had, nor for the first word of its mode', async (t) => {
  const mac = { permission: { value: 'auto-review' } as { value: string; next?: string } };
  const chat = await open(t, mac, { turn: 'idle' });
  await chat.comes('Approve for me');
  const reads = chat.reads();
  await chat.tell({ turn: 'running', activeTurn: { id: 'pending-1' }, plan: false });
  await chat.tell({ permission: 'auto', activeTurn: { id: 'turn-1' } });
  await chat.tell({ turn: 'awaitingUser' });
  await chat.tell({ turn: 'running', permission: 'auto' });
  await chat.tell({ turn: 'idle', activeTurn: null, runningElsewhere: true });
  await chat.tell({ runningElsewhere: false });
  await act(async () => new Promise((r) => setTimeout(r, 30)));
  assert.equal(chat.reads(), reads);
  assert.equal(chat.shown(), 'Approve for me');
});
