// The Chats home's row rules (design-v2 6.1): the one fact under a title, the mark column, the title fallback, the computer filter, the quiet and other-project folds.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const rowsPath = '../mobile/src/presentation/homeRows';
const { rowFact, rowMark, rowTitle, onComputer, isQuiet, splitQuiet, foldOtherProjects, NEEDS_FIRST, OTHER_AFTER } = await import(rowsPath);

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const MIN = 60_000;
const DAY = 86_400_000;
const on = { now: NOW, offline: false };

test('a waiting chat says what it asks, else "Waiting for you"', () => {
  assert.equal(rowFact({ id: 'a', state: 'waiting', ask: 'Run git status --short?' }, on)?.words, 'Run git status --short?');
  assert.equal(rowFact({ id: 'a', state: 'waiting' }, on)?.words, 'Waiting for you');
});

test('the fact order: ask, Working, stopped, limit, queued, host, last line', () => {
  const all = { id: 'a', state: 'waiting', ask: 'ASK', ended: 'failed', limit: 'LIMIT', queued: true, last: 'LAST' };
  assert.equal(rowFact(all, on)?.words, 'ASK');
  assert.equal(rowFact({ ...all, state: 'idle' }, on)?.words, 'The agent stopped. Retry');
  assert.equal(rowFact({ ...all, state: 'idle', ended: undefined }, on)?.words, 'LIMIT');
  assert.equal(
    rowFact({ ...all, state: 'idle', ended: undefined, limit: undefined }, on)?.words,
    'Will start when your computer reconnects',
  );
  assert.equal(rowFact({ id: 'a', last: 'LAST' }, { ...on, host: 'Studio is asleep' })?.words, 'Studio is asleep');
  assert.equal(rowFact({ id: 'a', last: 'LAST' }, on)?.words, 'LAST');
  assert.equal(rowFact({ id: 'a' }, on), null);
});

test('Working names how long the turn runs where the computer says when it began, a silent one when it was last heard, and only the last line truncates', () => {
  const running = (o: object) => rowFact({ id: 'a', state: 'running', ...o }, on)?.words;
  assert.equal(running({ at: NOW, since: NOW - 30_000 }), 'Working');
  assert.equal(running({ at: NOW, since: NOW - 2 * MIN }), 'Working · 2 min');
  assert.equal(running({ at: NOW, since: NOW - 90 * MIN }), 'Working · 1h');
  assert.equal(running({ at: NOW - 2 * MIN }), 'Working', 'the last activity is not the start: an older computer says neither');
  assert.equal(running({}), 'Working');
  // nothing heard for five minutes: how long it has been at work is not known any more
  assert.equal(running({ at: NOW - 5 * MIN, since: NOW - 20 * MIN }), 'Working · 20 min');
  assert.equal(running({ at: NOW - 6 * MIN, since: NOW - 20 * MIN }), 'Working · updated 6 min ago');
  assert.equal(running({ at: NOW - 3 * 60 * MIN }), 'Working · updated 3h ago');
  assert.equal(rowFact({ id: 'a', state: 'running', at: NOW }, on)?.wrap, false);
  assert.equal(rowFact({ id: 'a', last: 'x' }, on)?.wrap, false);
  assert.equal(rowFact({ id: 'a', state: 'waiting' }, on)?.wrap, true);
});

test('a stopped chat names its agent and is bad; a lost one too', () => {
  const f = rowFact({ id: 'a', ended: 'lost', harness: 'codex' }, on);
  assert.deepEqual([f?.words, f?.bad], ['Codex stopped. Retry', true]);
  assert.equal(rowFact({ id: 'a', ended: 'failed' }, on)?.bad, true);
});

test('a computer that is away claims no state, only the queued start and the last line', () => {
  const away = { now: NOW, offline: true };
  assert.equal(rowFact({ id: 'a', state: 'waiting', ask: 'ASK', last: 'LAST' }, away)?.words, 'LAST');
  assert.equal(rowFact({ id: 'a', state: 'running', queued: true }, away)?.words, 'Will start when your computer reconnects');
});

test('a sub-chat that waits raises its parent, and a host card is said first', () => {
  assert.equal(rowFact({ id: 'a' }, { ...on, childWaits: true })?.words, 'A sub-chat needs you');
  assert.equal(rowFact({ id: 'a', hostCard: true } as never, { ...on, host: 'Host asks' })?.words, 'Host asks');
  assert.equal(rowFact({ id: 'a' }, { ...on, childWaits: true, host: 'Host asks' })?.words, 'Host asks');
});

test('By state puts the project first; with nothing to say it names the project alone', () => {
  assert.equal(rowFact({ id: 'a', last: 'Done.' }, { ...on, project: 'mopilot' })?.words, 'mopilot · Done.');
  assert.deepEqual(rowFact({ id: 'a' }, { ...on, project: 'mopilot' }), { words: 'mopilot', bad: false, wrap: false });
});

test('the mark: accent dot while it asks, ink dot once it finished unseen, none away', () => {
  assert.equal(rowMark({ id: 'a', state: 'waiting' }, { offline: false }), 'ask');
  assert.equal(rowMark({ id: 'a' }, { offline: false, childWaits: true }), 'ask');
  assert.equal(rowMark({ id: 'a', unread: true }, { offline: false }), 'unread');
  assert.equal(rowMark({ id: 'a', unread: true, state: 'running' }, { offline: false }), null);
  assert.equal(rowMark({ id: 'a', unread: true, ended: 'failed' }, { offline: false }), null);
  assert.equal(rowMark({ id: 'a', unread: true, ended: 'lost' }, { offline: false }), null);
  assert.equal(rowMark({ id: 'a', state: 'waiting' }, { offline: true }), null);
  assert.equal(rowMark({ id: 'a' }, { offline: false }), null);
});

test('a chat goes by its title, and by "New chat" while it has none', () => {
  assert.equal(rowTitle({ id: 'a', title: ' Fix ' }), 'Fix');
  assert.equal(rowTitle({ id: 'a', title: '  ' }), 'New chat');
  assert.equal(rowTitle({ id: 'a', at: NOW }), 'New chat', 'its last activity is no name: it would change while the chat works');
});

test('the computer filter keeps one computer; the Mac is local', () => {
  const list = [{ id: 'a' }, { id: 'b', hostId: 'h1' }, { id: 'c', hostId: 'local' }];
  assert.deepEqual(onComputer(list, null), list);
  assert.deepEqual(
    onComputer(list, 'local').map((c: { id: string }) => c.id),
    ['a', 'c'],
  );
  assert.deepEqual(
    onComputer(list, 'h1').map((c: { id: string }) => c.id),
    ['b'],
  );
});

test('quiet: still for days and nothing to say; folds only when some chats stay', () => {
  const old = NOW - 4 * DAY;
  assert.equal(isQuiet({ id: 'a', at: old }, NOW), true);
  assert.equal(isQuiet({ id: 'a', at: NOW }, NOW), false);
  assert.equal(isQuiet({ id: 'a' }, NOW), false);
  for (const o of [{ state: 'waiting' }, { state: 'running' }, { unread: true }, { ended: 'failed' }, { ended: 'lost' }])
    assert.equal(isQuiet({ id: 'a', at: old, ...o }, NOW), false);
  const fresh = { id: 'f', at: NOW };
  const stale = { id: 's', at: old };
  assert.deepEqual(
    splitQuiet([fresh, stale], () => false, NOW),
    { live: [fresh], quiet: [stale] },
  );
  assert.deepEqual(
    splitQuiet([stale], () => false, NOW),
    { live: [stale], quiet: [] },
  );
  assert.deepEqual(
    splitQuiet([fresh, stale], () => true, NOW),
    { live: [fresh, stale], quiet: [] },
  );
});

test('after the sixth project, projects with one idle chat fold into Other projects', () => {
  assert.equal(NEEDS_FIRST, 5);
  const sections = Array.from({ length: OTHER_AFTER + 3 }, (_, i) => ({
    key: `p${i}`,
    chats: [{ id: `c${i}`, state: i === OTHER_AFTER + 2 ? 'running' : 'idle' }],
  }));
  const { shown, other } = foldOtherProjects(sections, NOW);
  assert.equal(other.length, 2);
  assert.equal(shown.length, OTHER_AFTER + 1);
  // one folded project is shown instead of a row that names it
  const one = foldOtherProjects(sections.slice(0, OTHER_AFTER + 1), NOW);
  assert.equal(one.other.length, 0);
  assert.equal(one.shown.length, OTHER_AFTER + 1);
});
