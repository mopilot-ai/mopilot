// What "Send all" may join (shared/queueJoin.mjs): the user's own plain messages of one turn shape. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinable, joinRun, joinText, joinAttachments } from '../shared/queueJoin.mjs';

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  text: `text ${id}`,
  attachments: [],
  opts: {},
  origin: null,
  queuedAt: 0,
  ...extra,
});

test('a plain message joins; anything held, written by someone else, spoken, or a command does not', () => {
  assert.equal(joinable(row('a') as never), true);
  for (const extra of [
    { waitingFor: 'host' },
    { pendingStart: true },
    { steered: true },
    { peer: { messageId: 'm', sourceChatId: 'c' } },
    { sideSession: { id: 's' } },
    { authored: { id: 'x' } },
    { opts: { compact: { args: '' } } },
    { opts: { goal: 'ship it' } },
    { opts: { retainInMain: true } },
    { opts: { plan: true } },
    { opts: { acceptedPlan: { itemId: 'i', text: 't' } } },
    { opts: { note: { kind: 'k', text: 't' } } },
    { opts: { prefix: 'p' } },
    { opts: { human: false } },
    { planApproval: { itemId: 'i' } },
    { attachments: [{ kind: 'audio', path: '/a.m4a', name: 'a' }] },
    { text: '   ' },
  ])
    assert.equal(joinable(row('a', extra) as never), false, JSON.stringify(extra));
});

test('the run is the joinable rows of the first one’s turn shape, in order; who typed it and how it steers do not matter', () => {
  const queue = [
    row('held', { waitingFor: 'host' }),
    row('a'),
    row('plan', { opts: { plan: true } }),
    row('b', { opts: { human: true, steer: true } }),
    row('peer', { peer: { messageId: 'm', sourceChatId: 'c' } }),
    row('c'),
  ];
  assert.deepEqual(
    joinRun(queue as never[]).map((q: { id: string }) => q.id),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(joinRun([row('p1', { opts: { plan: true } }), row('p2', { opts: { plan: true } })] as never[]), []);
  assert.deepEqual(joinRun([row('x', { waitingFor: 'host' })] as never[]), []);
  assert.deepEqual(joinRun([]), []);
});

test('rows that differ only inside a nested option never join', () => {
  const a = row('a', { opts: { hostSelection: { model: 'm1', effort: 'low' }, chromePanelTab: { tabId: 1 } } });
  const same = row('s', { opts: { chromePanelTab: { tabId: 1 }, hostSelection: { effort: 'low', model: 'm1' } } });
  const diff = row('d', { opts: { hostSelection: { model: 'm2', effort: 'low' }, chromePanelTab: { tabId: 1 } } });
  const route = row('r', {
    opts: { autoRoute: { tier: 'C1' }, hostSelection: { model: 'm1', effort: 'low' }, chromePanelTab: { tabId: 1 } },
  });
  const gone = row('g', { opts: { hostSelection: undefined, chromePanelTab: { tabId: 1 } } });
  const ids = (q: unknown[]) => joinRun(q as never[]).map((x: { id: string }) => x.id);
  assert.deepEqual(ids([a, same, diff, route]), ['a', 's'], 'key order is not a difference, a nested value is');
  assert.deepEqual(ids([row('n1', { opts: { acceptedPlanLike: [1, 2] } }), row('n2', { opts: { acceptedPlanLike: [2, 1] } })]), ['n1']);
  assert.deepEqual(ids([row('u'), gone]), ['u'], 'a missing option and a set one differ');
  assert.deepEqual(ids([row('u'), row('v', { opts: { x: undefined, y: null } })]), ['u'], 'null is a value');
  assert.deepEqual(ids([row('u'), row('w', { opts: { x: undefined } })]), ['u', 'w'], 'undefined is nothing');
  assert.deepEqual(
    ids([row('u', { opts: { x: [undefined] } }), row('w', { opts: { x: [null] } })]),
    ['u', 'w'],
    'in a list it reads as null',
  );
});

test('an extra test of the caller narrows the run', () => {
  const queue = [row('a'), row('b'), row('c')] as never[];
  assert.deepEqual(
    joinRun(queue, (q: { id: string }) => q.id !== 'a').map((q: { id: string }) => q.id),
    ['b', 'c'],
  );
});

test('the joined text and each row’s start, and a skill chip moves with its row', () => {
  const a = row('a', {
    text: 'use $x now',
    attachments: [
      { kind: 'skill', path: '/s/x', name: 'x', textOffset: 4 },
      { kind: 'image', path: '/i/1.png', name: 'one' },
    ],
  });
  const b = row('b', {
    text: 'and $y',
    attachments: [
      { kind: 'image', path: '/i/2.png', name: 'two' },
      { kind: 'skill', path: '/s/y', name: 'y', textOffset: 4 },
      { kind: 'skill', path: '/s/z', name: 'z' },
    ],
  });
  const { text, starts } = joinText([a, b] as never[]);
  assert.equal(text, 'use $x now\n\nand $y');
  assert.deepEqual(starts, [0, 12]);
  const out = joinAttachments([a, b] as never[], starts);
  assert.deepEqual(
    out.map((x: { name: string; textOffset?: number }) => [x.name, x.textOffset]),
    [
      ['x', 4],
      ['one', undefined],
      ['two', undefined],
      ['y', 16],
      ['z', undefined],
    ],
  );
  assert.equal(text.slice(16, 18), '$y', 'the second chip still points at its own word');
  assert.equal((a.attachments[0] as { textOffset: number }).textOffset, 4, 'the rows themselves are not changed');
});
