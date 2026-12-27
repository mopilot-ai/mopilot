// The transcript's turn slots (src/components/thread/view/TranscriptTurns.tsx): a question docks only on the last turn's own slot, and a woken run renders through WokenTurns, never TurnView directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, render, setStore } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/thread/view/TurnView.tsx', 'turnview', {
  TurnView: (p: any) => h('div', { className: 'turn-view', 'data-id': p.turn.id, 'data-docked': p.dockedQuestion ?? '' }),
});
autoMock('src/components/thread/view/WokenTurns.tsx', 'woken', {
  WokenTurns: (p: any) =>
    h(
      'div',
      { className: 'woken' },
      p.entry.turns.map((t: any) => h('span', { key: t.id }, p.renderTurn(t))),
    ),
});
const { TranscriptTurns } = await import('../src/components/thread/view/TranscriptTurns.tsx');

const turn = (id: string) => ({ id, status: 'done', items: [] }) as any;
const window = (mounted: string[]) => ({
  mounted: new Set(mounted),
  heightOf: () => 10,
  slotRef: () => () => undefined,
});

test('only the last turn of the last slot, when it is a turn of its own, docks the question', async () => {
  const entries = [
    { kind: 'turn' as const, turn: turn('a') },
    { kind: 'turn' as const, turn: turn('b') },
  ];
  const slots = [turn('a'), turn('b')];
  const props = {
    entries,
    slots,
    threadId: 't',
    cwd: '/r',
    ux: 'dots' as const,
    liveId: null,
    turnsReadOnly: false,
    questionAnswers: new Map(),
    docked: { id: 'q1' } as any,
    narrationPriors: new Map(),
    runningCalls: new Set<string>(),
    turnArrival: () => ({ ready: true }),
    turnWindow: window(['a', 'b']),
    jumpTarget: null,
  };
  const v = await render(h(TranscriptTurns, props));
  assert.equal(v.$('[data-id="a"]')!.getAttribute('data-docked'), '');
  assert.equal(v.$('[data-id="b"]')!.getAttribute('data-docked'), 'q1', 'only the last slot docks it');
  // a woken run never docks, even as the last slot
  await v.rerender(
    h(TranscriptTurns, {
      ...props,
      entries: [
        { kind: 'turn' as const, turn: turn('a') },
        { kind: 'woken' as const, turns: [turn('b'), turn('c')], wakes: [] },
      ],
      slots: [turn('a'), turn('b')],
      turnWindow: window(['a', 'b', 'c']),
    }),
  );
  assert.equal(v.$('.woken [data-id="b"]')!.getAttribute('data-docked'), '');
  assert.equal(v.$('.woken [data-id="c"]')!.getAttribute('data-docked'), '');
  await v.unmount();
});

test('a woken slot renders through WokenTurns; a turn slot renders TurnView directly; an unmounted slot renders neither', async () => {
  const entries = [
    { kind: 'turn' as const, turn: turn('a') },
    { kind: 'woken' as const, turns: [turn('b'), turn('c')], wakes: [{ key: 'b', label: 'Woke', failed: false }] },
  ];
  const slots = [turn('a'), turn('b')];
  const v = await render(
    h(TranscriptTurns, {
      entries,
      slots,
      threadId: 't',
      cwd: '/r',
      ux: 'dots' as const,
      liveId: 'a',
      turnsReadOnly: false,
      questionAnswers: new Map(),
      docked: null,
      narrationPriors: new Map(),
      runningCalls: new Set<string>(),
      turnArrival: () => ({ ready: false }),
      turnWindow: window(['a']),
      jumpTarget: null,
    }),
  );
  assert.ok(v.$('.turn-slot[data-turn-slot="a"] .turn-view'), 'a turn of its own renders TurnView directly');
  assert.equal(v.$('.turn-slot[data-turn-slot="b"] .turn-view'), null, 'an unmounted slot renders nothing');
  assert.equal(v.$('.turn-slot[data-turn-slot="b"] .woken'), null);
  await v.unmount();
});

test("main's own compaction of an idle chat leaves the answer above it the last one, live and read back; a person's /compact does not", async () => {
  const command = (id: string) => ({ type: 'userMessage', id, clientId: null, content: [{ type: 'text', text: '/compact' }] });
  const line = { type: 'contextCompaction', id: 'k' };
  const answer = { type: 'agentMessage', id: 'a1', text: 'Here it is' };
  setStore({ authoredInputs: { t: { own: { by: 'mopilot', title: 'Compacted while idle', hidden: true, at: 1 } } } });
  const kept = async (...turns: any[][]) => {
    const slots = turns.map((items, i) => ({ ...turn(String(i)), items }));
    const v = await render(
      h(TranscriptTurns, {
        entries: slots.map((t) => ({ kind: 'turn' as const, turn: t })),
        slots,
        threadId: 't',
        cwd: '/r',
        ux: 'dots' as const,
        liveId: null,
        turnsReadOnly: false,
        questionAnswers: new Map(),
        docked: null,
        narrationPriors: new Map(),
        runningCalls: new Set<string>(),
        turnArrival: () => ({ ready: true }),
        turnWindow: window(slots.map((t) => t.id)),
        jumpTarget: null,
      }),
    );
    const slot = v.$('.last-answer')?.getAttribute('data-turn-slot') ?? null;
    await v.unmount();
    return slot;
  };
  assert.equal(await kept([command('u'), answer], [command('own'), line]), '0', 'live: its line is in a turn of its own');
  assert.equal(await kept([command('u'), answer, line], [command('own')]), '0', 'read back: its line is under the answer');
  assert.equal(await kept([command('u'), answer], [command('own'), line], [command('own')]), '0', 'twice');
  assert.equal(await kept([command('u'), answer], [command('theirs'), line]), null, "the person's own command is the last turn");
  assert.equal(await kept([command('u'), answer], [line]), null, 'one nobody is known to have asked for');
  assert.equal(await kept([command('own'), line]), null, 'with nothing above it there is no answer to keep');
});
