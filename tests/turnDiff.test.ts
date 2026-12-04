import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TurnState, ThreadItem } from '../src/store/types.ts';

const { changedFiles, changesScope, turnDiffFiles, turnDiffReader } = await import('../src/lib/turnDiff.ts');
/** A one-off read: a fresh reader keeps nothing from an earlier call. */
const lastTurnDiffFiles = (...args: Parameters<ReturnType<typeof turnDiffReader>>) => turnDiffReader()(...args);

const patch = (path: string, before = 'old', after = 'new') =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${before}\n+${after}\n`;
const turn = (id: string, diff?: string, items: ThreadItem[] = []): TurnState => ({
  id,
  diff,
  items,
  status: 'completed',
  startedAt: null,
  completedAt: null,
  durationMs: null,
  error: null,
  itemTimes: {},
});
const edit = (path: string, diff: string, status: 'completed' | 'inProgress' | 'failed' | 'declined' = 'completed'): ThreadItem => ({
  type: 'fileChange',
  id: `${path}-${diff}`,
  status,
  changes: [{ path, kind: { type: 'update', move_path: null }, diff }],
});

test('a diff-only turn supplies files and counts without fileChange items', () => {
  const files = turnDiffFiles(turn('script', patch('a.ts') + patch('b.ts')));
  assert.deepEqual(
    files.map(({ path, added, removed }) => ({ path, added, removed })),
    [
      { path: 'a.ts', added: 1, removed: 1 },
      { path: 'b.ts', added: 1, removed: 1 },
    ],
  );
});

test('aggregate diff wins over item patches, preventing double counting', () => {
  const files = turnDiffFiles(turn('both', patch('a.ts'), [edit('/repo/a.ts', patch('/repo/a.ts'))]));
  assert.equal(files.length, 1);
  assert.equal(files[0].added, 1);
  assert.equal(files[0].removed, 1);
});

test('an empty aggregate diff represents no net changes, not stale item patches', () => {
  assert.deepEqual(turnDiffFiles(turn('reverted', '', [edit('a.ts', patch('a.ts'))])), []);
});

test('older item-only turns merge multiple edits to a file and omit failed edits', () => {
  const files = turnDiffFiles(
    turn('legacy', undefined, [
      edit('a.ts', '@@ -1 +1 @@\n-old\n+new\n'),
      edit('a.ts', '@@ -3,0 +4 @@\n+extra\n'),
      edit('failed.ts', patch('failed.ts'), 'failed'),
      edit('declined.ts', patch('declined.ts'), 'declined'),
    ]),
  );
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'a.ts');
  assert.equal(files[0].added, 2);
  assert.equal(files[0].removed, 1);
  assert.deepEqual(
    files[0].lines.filter((line) => line.kind === 'add').map((line) => line.text),
    ['new', 'extra'],
  );
});

test('item-only turns skip changes that were recorded without a path', () => {
  const pathless = {
    type: 'fileChange',
    id: 'x',
    status: 'completed',
    changes: [
      { kind: { type: 'add' }, diff: 'lost' },
      { path: 'a.ts', kind: { type: 'add' }, diff: 'kept' },
    ],
  } as unknown as ThreadItem;
  assert.deepEqual(
    turnDiffFiles(turn('legacy', undefined, [pathless])).map((f) => f.path),
    ['a.ts'],
  );
});

test('an edit still awaiting approval is not a change until it is applied (#1939)', () => {
  const pending = turn('asking', undefined, [edit('/repo/notes.txt', patch('notes.txt'), 'inProgress')]);
  assert.deepEqual(turnDiffFiles(pending), []);
  const applied = turn('allowed', undefined, [edit('/repo/notes.txt', patch('notes.txt'))]);
  assert.deepEqual(
    turnDiffFiles(applied).map((f) => f.path),
    ['/repo/notes.txt'],
  );
});

test("item edits outside the chat's folder, like a Claude plan file, are not its changes (#1939)", () => {
  const plan = '/Users/me/Library/Application Support/MoPilot Code/claude-accounts/a1/plans/plan.md';
  const t = turn('planning', undefined, [
    edit(plan, patch('plan.md')),
    edit('/repo/src/a.ts', patch('a.ts')),
    edit('rel.ts', patch('rel.ts')),
    // relative paths that climb out of the folder are outside it too
    edit('../out.ts', patch('out.ts')),
    edit('..', patch('up')),
  ]);
  assert.deepEqual(
    turnDiffFiles(t, '/repo').map((f) => f.path),
    ['/repo/src/a.ts', 'rel.ts'],
  );
  assert.equal(turnDiffFiles(t).length, 5, 'without a folder every applied edit counts');
  assert.equal(turnDiffFiles(t, null).length, 5);
});

test('an undone turn leaves no changes; the latest turn still on disk is shown instead (#1939)', () => {
  const older = turn('older', patch('older.ts'));
  const undone = { ...turn('undone', patch('undone.ts')), undone: true };
  assert.deepEqual(changedFiles(undone), []);
  assert.equal(changedFiles({ ...undone, undone: false })[0].path, 'undone.ts');
  assert.equal(lastTurnDiffFiles([older, undone])[0].path, 'older.ts');
  assert.deepEqual(lastTurnDiffFiles([older, undone], 'undone'), []);
  assert.deepEqual(lastTurnDiffFiles([turn('t', undefined, [edit('/elsewhere/x.md', patch('x.md'))])], undefined, '/repo'), []);
});

test('newer diff-only turns are selected ahead of older fileChange turns', () => {
  const turns = [turn('old', undefined, [edit('old.ts', patch('old.ts'))]), turn('new', patch('new.ts')), turn('chat')];
  assert.equal(lastTurnDiffFiles(turns)[0].path, 'new.ts');
});

test('a pinned turn shows its own diff and never another turn', () => {
  const turns = [turn('old', patch('old.ts')), turn('new', patch('new.ts')), turn('chat')];
  assert.equal(lastTurnDiffFiles(turns, 'old')[0].path, 'old.ts');
  assert.deepEqual(lastTurnDiffFiles(turns, 'chat'), []);
  assert.deepEqual(lastTurnDiffFiles(turns, 'missing'), []);
});

test('empty histories and turns without changes have empty file lists', () => {
  assert.deepEqual(lastTurnDiffFiles([]), []);
  assert.deepEqual(lastTurnDiffFiles([turn('chat')]), []);
});

test('opening Changes without a turn uses the last picked scope, Branch until one is picked', () => {
  assert.equal(changesScope({}), 'branch');
  assert.equal(changesScope({}, { changesScope: 'uncommitted' }), 'uncommitted');
  assert.equal(changesScope({}, { changesScope: 'turn' }), 'turn');
  assert.equal(changesScope({}, { changesScope: 'turn' }, false), 'branch');
  assert.equal(changesScope({ scope: 'uncommitted', turnId: 'old' }), 'uncommitted');
});

test('last turn only overrides every other scope', () => {
  assert.equal(changesScope({ scope: 'branch' }, { changesLastTurnOnly: true, changesScope: 'uncommitted' }), 'turn');
  assert.equal(changesScope({}, { changesLastTurnOnly: true }, false), 'turn');
});

test('explicit turn links and user-selected scopes retain their scope', () => {
  assert.equal(changesScope({ turnId: 'edit' }), 'turn');
  assert.equal(changesScope({ scope: 'turn' }), 'turn');
  assert.equal(changesScope({ scope: 'branch' }), 'branch');
});

test('a turn diff reader keeps a turn’s files while its source is unchanged', () => {
  const reader = turnDiffReader();
  const first = turn('edit', patch('a.ts'));
  const files = reader([first], undefined, '/repo');
  // a streamed frame patches the turn object and the turns array, not the diff
  const streamed = { ...first, status: 'inProgress' as const, items: [{ n: 1 } as unknown as ThreadItem] };
  assert.equal(reader([streamed], undefined, '/repo'), files, 'a new turn object with the same diff keeps its files');
  assert.equal(files[0], reader([streamed], undefined, '/repo')[0]);
  assert.equal(reader([streamed], 'edit', '/repo'), files, 'an explicit turn reads the same cached files');
  assert.equal(reader([streamed], 'missing', '/repo').length, 0);
});

test('a turn diff reader reuses the files that did not change when the diff does', () => {
  const reader = turnDiffReader();
  const before = reader([turn('edit', patch('a.ts') + patch('b.ts'))], undefined, '/repo');
  const after = reader([turn('edit', patch('a.ts', 'old', 'newer') + patch('b.ts'))], undefined, '/repo');
  assert.notEqual(after, before, 'the changed diff is read');
  assert.notEqual(after[0], before[0], 'the edited file is drawn again');
  assert.equal(after[1], before[1], 'the untouched file keeps its object (and its syntax colors)');
});

test('an item-only turn keeps its files across unrelated streamed items and gains a new file when an edit applies', () => {
  const reader = turnDiffReader();
  const editA = edit('a.ts', '@@ -1 +1 @@\n-old\n+new\n');
  const first = turn('legacy', undefined, [editA]);
  const files = reader([first], undefined, '/repo');
  const chatter = { type: 'message', id: 'm', text: 'working' } as unknown as ThreadItem;
  assert.equal(reader([turn('legacy', undefined, [chatter, editA])], undefined, '/repo'), files);
  // a completed edit for another file is a new source: a.ts is kept, b.ts joins it
  const editB = edit('b.ts', '@@ -0,0 +1 @@\n+extra\n');
  const next = reader([turn('legacy', undefined, [chatter, editA, editB])], undefined, '/repo');
  assert.deepEqual(
    next.map((file) => file.path),
    ['a.ts', 'b.ts'],
  );
  assert.equal(next[0], files[0], 'a.ts is untouched');
});

test('a turn diff reader reads an undone turn as empty and reads it again when it is restored', () => {
  const reader = turnDiffReader();
  const applied = turn('edit', patch('a.ts'));
  assert.deepEqual(
    reader([applied], undefined, '/repo').map((file) => file.path),
    ['a.ts'],
  );
  assert.deepEqual(reader([{ ...applied, undone: true }], undefined, '/repo'), []);
  assert.deepEqual(
    reader([applied], undefined, '/repo').map((file) => file.path),
    ['a.ts'],
    'restoring reads it again',
  );
});

test('a replaced completed item with the same edit keeps the file it drew', () => {
  const reader = turnDiffReader();
  const editA = edit('a.ts', '@@ -1 +1 @@\n-old\n+new\n');
  const files = reader([turn('legacy', undefined, [editA])], undefined, '/repo');
  const replaced = edit('a.ts', '@@ -1 +1 @@\n-old\n+new\n');
  assert.equal(
    reader([turn('legacy', undefined, [replaced])], undefined, '/repo'),
    files,
    'the same edit in a new item keeps the same files',
  );
});

test('a turn diff reader forgets a turn that left the history', () => {
  const reader = turnDiffReader();
  const first = turn('first', patch('a.ts'));
  const second = turn('second', patch('b.ts'));
  const files = reader([first, second], undefined, '/repo');
  reader([first], undefined, '/repo');
  const again = reader([first, second], undefined, '/repo');
  assert.notEqual(again, files, 'the last turn is read again');
  assert.notEqual(again[0], files[0], 'its old cached objects are gone');
});

test('a turn diff reader follows the folder and finds the latest turn with files', () => {
  const reader = turnDiffReader();
  const edits = turn('legacy', undefined, [edit('/repo/a.ts', patch('a.ts')), edit('/elsewhere/b.ts', patch('b.ts'))]);
  assert.deepEqual(
    reader([edits], undefined, '/repo').map((file) => file.path),
    ['/repo/a.ts'],
  );
  assert.deepEqual(
    reader([edits], undefined, null).map((file) => file.path),
    ['/repo/a.ts', '/elsewhere/b.ts'],
  );
  const empty = turn('newer', '');
  assert.equal(reader([edits, empty], undefined, '/repo')[0].path, '/repo/a.ts', 'an empty last turn falls back');
  const undone = { ...turn('undone', patch('undone.ts')), undone: true };
  assert.deepEqual(
    reader([edits, undone], undefined, '/repo').map((file) => file.path),
    ['/repo/a.ts'],
  );
  assert.deepEqual(reader([edits, undone], 'undone', '/repo'), []);
});
