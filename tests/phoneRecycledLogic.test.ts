// The pure parts of the recycled transcript list: the switch, index-based jumps by the blocks' own words, the inset under the last row, and which scroll reports may put a reader back at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const flagPath = '../mobile/src/presentation/recycledList';
const indexPath = '../mobile/src/presentation/blockIndex';
const insetPath = '../mobile/src/presentation/overlayInset';
const refollowPath = '../mobile/src/remote/touchRefollow';
const { recycledList, setRecycledList, listKind } = await import(flagPath);
const { blockIndexOf, saidRows, quoteTarget } = await import(indexPath);
const { chipInset, bottomInset, chipOverlay } = await import(insetPath);
const { hear, glides, atEndOf, passReport, createScrollGate, NO_EVIDENCE } = await import(refollowPath);

const row = (key: string, role: string, text: string, optimistic = false) => ({ type: 'row', row: { key, role, text, optimistic } });
const run = (key: string, steps: string[]) => ({
  type: 'run',
  key,
  steps: steps.map((s) => ({ key: s, role: 'step', text: s })),
  summary: '',
  running: false,
});

test('the recycled list is off until it is switched on, and says which list a measurement was taken on', () => {
  assert.equal(recycledList(), false);
  assert.equal(listKind(), 'scrollview');
  setRecycledList(true);
  assert.equal(recycledList(), true);
  assert.equal(listKind(), 'recycled');
  setRecycledList(true);
  setRecycledList(false);
  assert.equal(listKind(), 'scrollview');
});

test('a block is found by the row it holds, a run by any of its steps', () => {
  const blocks = [row('a', 'user', 'first'), run('r1', ['s1', 's2']), row('b', 'assistant', 'second')];
  assert.equal(blockIndexOf(blocks, 'a'), 0);
  assert.equal(blockIndexOf(blocks, 's2'), 1);
  assert.equal(blockIndexOf(blocks, 'b'), 2);
  assert.equal(blockIndexOf(blocks, 'gone'), -1);
});

test('only the messages of the blocks are quotable: yours and the agent’s, not steps or queued bubbles', () => {
  const blocks = [
    row('a', 'user', 'one'),
    run('r', ['s']),
    row('b', 'assistant', 'two'),
    row('c', 'liveUser', 'three'),
    row('q', 'user', 'queued', true),
    row('n', 'notice', 'note'),
  ];
  assert.deepEqual(saidRows(blocks), [
    { key: 'a', text: 'one', role: 'you', index: 0 },
    { key: 'b', text: 'two', role: 'agent', index: 2 },
    { key: 'c', text: 'three', role: 'you', index: 3 },
  ]);
  assert.deepEqual(saidRows([row('x', 'user', undefined as unknown as string)]), [{ key: 'x', text: '', role: 'you', index: 0 }]);
  assert.deepEqual(saidRows([row('y', 'assistant', undefined as unknown as string)]), [{ key: 'y', text: '', role: 'agent', index: 0 }]);
});

test('a quote goes to the newest message above the one that holds it, by its block index', () => {
  const blocks = [
    row('a', 'assistant', 'The build failed because the lockfile is stale and must be regenerated.'),
    run('r', ['s']),
    row('b', 'assistant', 'Something else entirely, about lunch plans for the week.'),
    row('c', 'user', 'why did it fail?'),
  ];
  assert.deepEqual(quoteTarget(blocks, 'c', 'The build failed because the lockfile is stale'), { key: 'a', index: 0 });
  assert.equal(quoteTarget(blocks, 'c', 'a sentence that no message above says at all'), null, 'not among the rows held');
  assert.equal(quoteTarget(blocks, 'a', 'The build failed because the lockfile is stale'), null, 'only messages above the quoting one');
  assert.equal(
    quoteTarget(blocks, 'missing', 'The build failed because the lockfile is stale'),
    null,
    'a quoting message that is not held has nothing above it',
  );
});

test('the inset under the last row is the chip’s height while it is shown, and the pin’s room is counted once, both above the composer’s own lift', () => {
  assert.equal(chipInset(41.6, true), 42);
  assert.equal(chipInset(41.6, false), 0, 'a chip that is gone leaves no inset');
  assert.equal(chipInset(0, true), 0, 'a chip not laid out yet has none');
  assert.equal(bottomInset({ chip: 42, room: undefined, content: 300, lift: 0 }), 42);
  assert.equal(
    bottomInset({ chip: 42, room: 500, content: 300, lift: 0 }),
    200,
    'the room a pin needs beyond the content, which already holds the chip',
  );
  assert.equal(bottomInset({ chip: 42, room: 320, content: 300, lift: 0 }), 42, 'a pin that needs less than the chip needs nothing more');
  assert.equal(bottomInset({ chip: 0, room: 100, content: 300, lift: 0 }), 0, 'content taller than the room');
  assert.equal(
    bottomInset({ chip: 42, room: undefined, content: 300, lift: 64 }),
    106,
    'the composer’s own lift is always added, not maxed',
  );
  assert.equal(bottomInset({ chip: 0, room: undefined, content: 300, lift: 64 }), 64, 'no chip, no pin: the lift alone');
  assert.deepEqual(chipOverlay(0), { position: 'absolute', left: 0, right: 0, bottom: 0 });
  assert.deepEqual(chipOverlay(64), { position: 'absolute', left: 0, right: 0, bottom: 64 }, 'the chip sits above the composer’s own lift');
});

test('touch is evidence while a finger is down or its glide lasts, and a settled list has none', () => {
  let e = NO_EVIDENCE;
  assert.equal(e.touched, false);
  e = hear(e, 'touchStart');
  assert.equal(e.touched, true);
  assert.equal(hear(e, 'dragBegin'), e, 'already touched: the same value');
  e = hear(e, 'settled');
  assert.equal(e.touched, false);
  assert.equal(hear(e, 'settled'), e);
  assert.equal(hear(e, 'dragBegin').touched, true);
  assert.equal(glides(0), false);
  assert.equal(glides(undefined), false);
  assert.equal(glides(-0.8), true);
});

test('the end of the content is read from the report, with a point of slack', () => {
  const at = (y: number) => ({ nativeEvent: { contentOffset: { y }, contentSize: { height: 1000 }, layoutMeasurement: { height: 600 } } });
  assert.equal(atEndOf(at(400)), true);
  assert.equal(atEndOf(at(399.5)), true);
  assert.equal(atEndOf(at(398)), false);
  assert.equal(atEndOf({}), false);
  assert.equal(atEndOf({ nativeEvent: { contentOffset: { y: 0 } } }), false);
});

test('a report that puts the view at the end re-follows a reader who left it only with touch behind it', () => {
  const touched = { touched: true };
  assert.equal(passReport({ following: true, atEnd: true, evidence: NO_EVIDENCE }), true, 'followed: every report moves them along');
  assert.equal(
    passReport({ following: false, atEnd: false, evidence: NO_EVIDENCE }),
    true,
    'away from the end: it is a place, not a return',
  );
  assert.equal(
    passReport({ following: false, atEnd: true, evidence: NO_EVIDENCE }),
    false,
    'the list moved itself to the end: not a return',
  );
  assert.equal(passReport({ following: false, atEnd: true, evidence: touched }), true, 'a finger brought them back');
});

test('the gate lets a followed reader’s reports through and holds back the list returning itself to the end, until a finger is down', () => {
  const heard: string[] = [];
  let following = true;
  const handlers = {
    onTouchStart: () => heard.push('touch'),
    onScrollBeginDrag: () => heard.push('begin'),
    onScrollEndDrag: () => heard.push('end'),
    onMomentumScrollEnd: () => heard.push('momentum'),
    onScroll: (e: { y: number }) => heard.push(`scroll ${e.y}`),
  };
  const gate = createScrollGate(
    () => handlers,
    () => following,
  );
  const report = (y: number) => ({
    y,
    nativeEvent: { contentOffset: { y }, contentSize: { height: 1000 }, layoutMeasurement: { height: 600 } },
  });
  gate.onScroll(report(400));
  assert.deepEqual(heard.splice(0), ['scroll 400'], 'followed: heard');
  following = false;
  gate.onScroll(report(100));
  gate.onScroll(report(400));
  assert.deepEqual(heard.splice(0), ['scroll 100'], 'left the end: the list moving itself to the end is not heard');
  gate.onTouchStart({});
  gate.onScroll(report(400));
  assert.deepEqual(heard.splice(0), ['touch', 'scroll 400'], 'a finger is down: the return is heard');
  gate.onScrollEndDrag({ nativeEvent: { velocity: { y: 2 } } });
  gate.onScroll(report(400));
  assert.deepEqual(heard.splice(0), ['end', 'scroll 400'], 'a glide still carries the finger’s touch');
  gate.onMomentumScrollEnd({});
  gate.onScroll(report(400));
  assert.deepEqual(heard.splice(0), ['momentum'], 'the glide ended: the touch is spent');
  gate.onScrollBeginDrag({});
  gate.onScrollEndDrag({ nativeEvent: { velocity: { y: 0 } } });
  gate.onScroll(report(400));
  assert.deepEqual(heard.splice(0), ['begin', 'end'], 'a drag that lifted with no speed settles at once');
  gate.onScrollEndDrag(undefined);
});

/** A gate with everything it passes on recorded. */
function recorded() {
  const heard: string[] = [];
  const say = (name: string) => () => heard.push(name);
  const gate = createScrollGate(
    () => ({
      onScrollEndDrag: say('end'),
      onMomentumScrollEnd: say('momentum'),
      onTouchEnd: say('lift'),
      onTouchCancel: say('cancel'),
    }),
    () => true,
  );
  const momentum = () => {
    heard.length = 0;
    gate.onMomentumScrollEnd({});
    return heard.includes('momentum');
  };
  const lift = (speed: number) => gate.onScrollEndDrag({ nativeEvent: { velocity: { y: speed } } });
  return { gate, heard, momentum, lift };
}

test('a momentum end is heard once for a glide, and not after a lift with no speed or a tap', () => {
  const at = recorded();
  at.gate.onScrollBeginDrag({});
  at.lift(2);
  assert.equal(at.momentum(), true, 'the glide ended');
  assert.equal(at.momentum(), false, 'the answer to a scroll that was asked for');
  at.gate.onScrollBeginDrag({});
  at.lift(0);
  assert.equal(at.momentum(), false, 'no glide to end');
  at.gate.onTouchStart({});
  at.gate.onTouchEnd({});
  assert.equal(at.momentum(), false, 'a tap leaves nothing to hear');
  at.gate.onTouchStart({});
  at.gate.onTouchCancel({});
  assert.equal(at.momentum(), false);
  assert.deepEqual(at.heard, []);
});

test('a momentum end that comes under a drag (an interrupted glide or scroll of the chat’s own) does not spend the drag’s own', () => {
  const at = recorded();
  at.gate.onTouchStart({});
  at.gate.onScrollBeginDrag({});
  assert.equal(at.momentum(), true, 'the list’s own handlers hear it, with the finger down');
  at.gate.onTouchCancel({});
  at.lift(3);
  assert.equal(at.momentum(), true, 'the drag’s glide ended');
  assert.equal(at.momentum(), false);
});

test('a tap that stops a glide leaves the glide’s end to be heard', () => {
  const at = recorded();
  at.gate.onScrollBeginDrag({});
  at.lift(2);
  at.gate.onTouchStart({});
  at.gate.onTouchEnd({});
  assert.deepEqual(at.heard.slice(-1), ['lift'], 'the list’s own handler is still called');
  assert.equal(at.momentum(), true);
});
