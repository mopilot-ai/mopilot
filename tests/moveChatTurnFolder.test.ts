// A moved chat's earlier turns stay in the folder they ran in: their Undo, their links, their listed files and the Changes pane, from main's own record of a move to the window that draws it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import './support/app-misc-css.ts';
import { createElement as h } from 'react';
import { $$, click, mount, flush } from './support/composer-kit.ts';
import { fakeNative, installNativeStub } from './support/ports/native.ts';
import { TO, world } from './support/chat-move-world.ts';

const patches: [string, boolean][] = [];
const looked: [string, string | null][] = [];
installNativeStub(
  fakeNative({
    git: { applyPatch: async (cwd: string, _patch: string, reverse: boolean) => (patches.push([cwd, reverse]), { ok: true, stderr: '' }) },
    fs: { messagePath: async (path: string, cwd: string | null) => (looked.push([path, cwd]), null) },
  }),
);
const { useStore } = await import('../src/store/core.ts');
await import('../src/store/movedChatRows.ts');
const { applyChat, chatMapsOf } = await import('../src/lib/chatMeta.ts');
const { TranscriptTurns } = await import('../src/components/thread/view/TranscriptTurns.tsx');
const { sessionOutputs } = await import('../src/lib/sessionOutputs.ts');
const { turnDiffReader } = await import('../src/lib/turnDiff.ts');
const { activityUx } = await import('../src/session/activityUx.ts');
const { PlanPanel } = await import('../src/components/panels/PlanPanel.tsx');
const { DiffPanel } = await import('../src/components/panels/DiffPanel.tsx');

const edit = (name: string) => ({
  id: `edit-${name}`,
  type: 'fileChange',
  status: 'completed',
  changes: [{ path: name, kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-one\n+two\n' }],
});
const turn = (id: string, startedAt: number | null, words: string) =>
  ({
    id,
    status: 'completed',
    startedAt,
    itemTimes: {},
    items: [
      { id: `said-${id}`, type: 'userMessage', content: [{ type: 'text', text: `read @docs/${words}.md` }] },
      edit(`${words}.txt`),
      // a follow-up sent while the turn ran
      { id: `more-${id}`, type: 'userMessage', content: [{ type: 'text', text: `and @docs/${words}-more.md` }] },
      { id: `answer-${id}`, type: 'agentMessage', text: `see [${words}](src/${words}.ts)` },
    ],
  }) as any;

/** Main moves the chat (electron/session/chatMove.cjs) and the window takes its record. */
async function moved(t: any) {
  const w = world(t);
  assert.deepEqual(await w.mover.move('chat', TO), { ok: true });
  const view = { segments: null, meta: w.record().meta } as any;
  useStore.setState({ threads: { chat: { id: 'chat', cwd: '/work/alpha' } as any }, diffPanel: { scope: 'turn' } as any });
  useStore.setState((s) => applyChat(chatMapsOf(s), 'chat', view));
  const cwd = useStore.getState().threads.chat.cwd;
  assert.equal(cwd, TO.cwd);
  return { cwd, chatMoved: useStore.getState().chatMoved.chat, now: Math.floor(Date.now() / 1000) };
}

test("a turn from before the move is undone, and its links open, in the folder it ran in; a later turn's in the new one", async (t) => {
  const { cwd, now } = await moved(t);
  // one with a start time, one read back without, one run after the move
  const turns = [turn('old', now - 60, 'old'), turn('bare', null, 'bare'), turn('new', now + 5, 'new')];
  const view = await mount(
    h(TranscriptTurns, {
      entries: turns.map((x) => ({ kind: 'turn' as const, turn: x })),
      slots: turns,
      threadId: 'chat',
      cwd,
      ux: activityUx('codex'),
      liveId: null,
      turnsReadOnly: false,
      questionAnswers: new Map(turns.map((x) => [x.id, new Map()])),
      docked: null,
      narrationPriors: new Map(),
      runningCalls: new Set<string>(),
      turnArrival: () => ({ ready: true }),
      turnWindow: { mounted: new Set(turns.map((x) => x.id)), heightOf: () => 10, slotRef: () => () => undefined } as any,
      jumpTarget: null,
    }),
  );
  await flush();
  const slot = (id: string) => `[data-turn-slot="${id}"]`;
  for (const [id, folder] of [
    ['old', '/work/alpha'],
    ['bare', '/work/alpha'],
    ['new', TO.cwd],
  ]) {
    patches.length = 0;
    await flush();
    const undo = $$(`${slot(id)} .edited-actions button`).find((b) => b.textContent!.trim() === 'Undo');
    await click(undo);
    await flush();
    assert.deepEqual(patches, [[folder, true]], `Undo of the ${id} turn`);
    // the files the messages themselves mention are looked for there too
    for (const name of [`docs/${id}.md`, `docs/${id}-more.md`])
      assert.ok(
        looked.some(([path, at]) => path === name && at === folder),
        `the mention of ${name}: ${JSON.stringify(looked)}`,
      );
    await click($$(`${slot(id)} a`).find((a) => a.textContent === id));
    await flush();
    assert.deepEqual(looked.at(-1), [`src/${id}.ts`, folder], `the link in the ${id} turn`);
  }
  await view.unmount();
});

test("the listed files and the Changes pane's last turn read a turn in its own folder", async (t) => {
  const { cwd, chatMoved, now } = await moved(t);
  const old = turn('old', now - 60, 'old');
  const later = turn('new', now + 5, 'new');
  assert.deepEqual(
    sessionOutputs([old, later], cwd, chatMoved).map((f) => f.path),
    [`${TO.cwd.replace(/\/$/, '')}/new.txt`, '/work/alpha/old.txt'],
  );
  // an edit named by its whole path in the old folder is not left out for being outside the new one
  const whole = { ...old, items: [edit('/work/alpha/whole.txt')] };
  const read = turnDiffReader();
  const from: string[] = [];
  const files = read([whole], undefined, cwd, chatMoved, (folder) => from.push(folder!));
  assert.deepEqual([files.map((f) => f.path), from], [['/work/alpha/whole.txt'], ['/work/alpha']]);
  // the same turn read again once the record says otherwise is read again
  assert.deepEqual(read([whole], whole.id, cwd, undefined), []);
});

test('a plan from before the move is read with the links of the folder it was written in', async (t) => {
  const { now } = await moved(t);
  const plan = { ...turn('old', now - 60, 'old'), items: [{ id: 'p1', type: 'plan', text: 'see [the file](src/plan.ts)' }] };
  useStore.setState((s) => ({ runtime: { ...s.runtime, chat: { turns: [plan] } as any } }));
  const view = await mount(h(PlanPanel, { threadId: 'chat' }));
  await flush();
  await click($$('.plan-pane a').find((a) => a.textContent === 'the file'));
  await flush();
  assert.deepEqual(looked.at(-1), ['src/plan.ts', '/work/alpha']);
  await view.unmount();
});

test("the Changes pane opens a file of a turn from before the move in that turn's folder", async (t) => {
  const { cwd, now, chatMoved } = await moved(t);
  const old = { ...turn('old', now - 60, 'old'), items: [edit('/work/alpha/src/kept.ts')] };
  useStore.setState((s) => ({ runtime: { ...s.runtime, chat: { turns: [old] } as any }, chatMoved: { chat: chatMoved } }));
  const view = await mount(h(DiffPanel, { cwd, threadId: 'chat' }));
  await flush();
  // the path is shown inside its own folder, not as a whole path from outside the new one
  assert.match(view.host.querySelector('.cp-file')!.textContent!, /kept\.ts/);
  assert.ok(!view.host.querySelector('.cp-file')!.textContent!.includes('/work/alpha'));
  await view.unmount();
  // a chat whose turns are not read yet has none to show
  const unread = await mount(h(DiffPanel, { cwd, threadId: 'unread' }));
  await flush();
  assert.equal(unread.host.querySelector('.cp-file'), null);
  await unread.unmount();
});
