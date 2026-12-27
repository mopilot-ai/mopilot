// A switched chat's parts, each cut from its session's turns by their number (shared/handoff.mjs sliceSegments): counts saved when a compacted
// Claude session was read without the turns its compaction had folded away (#6649).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sliceSegments } from '../shared/handoff.mjs';

/** A turn that ran at `at`; `*` in its name: the chat was compacted in it. */
const turn = (name: string, at: number | null) => ({
  id: name.replace('*', ''),
  startedAt: at,
  items: [{ type: name.endsWith('*') ? 'contextCompaction' : 'agentMessage' }],
});
const turns = (names: string, from = 1) => (names ? names.split(' ').map((name, i) => turn(name, from + i)) : []);
/** The names each part shows. `chat`: session and count of each part, in order; `kind`: the harness of session `a`, as its record names it. */
function parts(
  chat: [string, number | null][],
  sessions: Record<string, ReturnType<typeof turns>>,
  kind: { kind?: string; harness?: string } = { kind: 'claude' },
) {
  const segs = chat.map(([nativeId, count]) => ({ nativeId, count, ...(nativeId === 'a' ? kind : { kind: 'codex' }) }));
  return sliceSegments(segs, new Map(Object.entries(sessions))).map((part) => part.map((t) => t.id).join(' '));
}

test('a part counted without what its compaction had folded away shows the turns that were counted', () => {
  const a = turns('old1 old2 c* n1');
  const b = turns('x1 x2', 10);
  const left = (count: number) => [['a', count] as [string, number], ['b', null] as [string, null]];
  assert.deepEqual(parts(left(2), { a, b }), ['c n1', 'x1 x2']);
  // the compaction came in a turn whose prompt it kept: that prompt was counted as a turn of its own
  assert.deepEqual(parts(left(3), { a, b }), ['old2 c n1', 'x1 x2']);
  assert.deepEqual(parts(left(4), { a, b }), ['old1 old2 c n1', 'x1 x2'], 'counted with them');
  assert.deepEqual(parts(left(0), { a, b }), ['', 'x1 x2'], 'a part whose turns a fork holds now');
  // counted while it ran, since before its last compactions: its turns are the last ones, never the chat's first
  const long = turns('o1 o2 c1* m1 m2 c2* m3 c3* n1');
  assert.deepEqual(parts(left(5), { a: long, b }), ['m2 c2 m3 c3 n1', 'x1 x2']);
  // an earlier message was edited before the switch, and it was counted from the compaction to there
  assert.deepEqual(parts(left(2), { a: turns('o1 o2 c* n1 back1 back2'), b }), ['c n1', 'x1 x2']);
  // the chat came back to the session, whose later turns are the later part's
  const back = [...a, ...turns('n2 n3', 20)];
  const again: [string, number | null][] = [
    ['a', 2],
    ['b', 2],
    ['a', null],
  ];
  assert.deepEqual(parts(again, { a: back, b }), ['c n1', 'x1 x2', 'n2 n3']);
  // the window's own parts name their harness so
  assert.deepEqual(parts(left(2), { a, b }, { harness: 'claude' }), ['c n1', 'x1 x2']);
  // the session went on outside the chat after it was left
  assert.deepEqual(parts(left(2), { a: back, b }), ['c n1', 'x1 x2']);
});

test('any other part is cut by its count: one counted whole, one a rewind cut, one whose next part says no time', () => {
  const a = turns('1 2* 3');
  const later = [...a, ...turns('4 5', 20)];
  const b = turns('x1', 10);
  assert.deepEqual(
    parts(
      [
        ['a', 3],
        ['b', null],
      ],
      { a: later, b },
    ),
    ['1 2 3', 'x1'],
    'what came after it was left stays out',
  );
  assert.deepEqual(
    parts(
      [
        ['a', 3],
        ['b', 1],
        ['a', null],
      ],
      { a: later, b },
    ),
    ['1 2 3', 'x1', '4 5'],
  );
  // the turns a rewind took back ran before the chat went on too, and no compaction is where the count would begin
  const rewound = turns('1* 2 3 4 5 6');
  assert.deepEqual(
    parts(
      [
        ['a', 2],
        ['b', null],
      ],
      { a: rewound, b },
    ),
    ['1 2', 'x1'],
  );
  assert.deepEqual(
    parts(
      [
        ['a', 2],
        ['b', null],
      ],
      { a: turns('old c* n1'), b: [turn('x1', null)] },
    ),
    ['old c', 'x1'],
  );
  assert.deepEqual(
    parts(
      [
        ['a', 2],
        ['b', null],
      ],
      { a: turns('old c* n1') },
    ),
    ['old c', ''],
  );
  assert.deepEqual(parts([['a', 1]], { a: [turn('old', null), turn('c*', null)] }), ['old']);
});

test('a part of an agent whose every turn was counted is never cut from its end: an earlier message edited there leaves turns that were taken back', () => {
  // the third message was edited, and the chat went on from the first two in a new session: a compaction is where the count would begin
  const a = turns('1 2 3 4* 5');
  const chat: [string, number | null][] = [
    ['a', 2],
    ['b', null],
  ];
  for (const kind of [{ kind: 'acp:opencode' }, { harness: 'acp:antigravity' }, { kind: 'codex' }, {}])
    assert.deepEqual(parts(chat, { a, b: turns('new', 10) }, kind), ['1 2', 'new'], JSON.stringify(kind));
});
