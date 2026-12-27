// The chat scroll's rules after the review of the first module: cells and facts of the Swift core that no scenario of phoneChatScroll.test.ts pinned, run with the same driver. Each step reads "offset room mode move".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drive, swiftMissing } from './support/chatScrollDrive.ts';

const skip = process.platform !== 'darwin' ? 'needs swiftc on macOS' : swiftMissing();
const out = skip ? ({} as Record<string, any>) : drive();

test(`a glide of ours ends in the same frame the reader gets the list (something else moved it, the pin lost its row, a drag began), and goes on while following still holds or a pinned row is pushed far down (the pin stays live)`, {
  skip,
}, () => {
  assert.deepEqual(out['glide.stops.elsewhere'], ['1326 r0 end glide', '1326', '100 r0 free none', 'nil', '100 r0 free none', 'nil']);
  assert.deepEqual(out['glide.stops.rowMoved'], ['1792 r496 pin:m glide', '1792', '1792 r496 pin:m none', '1792 r496 pin:m none', '1792']);
  assert.deepEqual(out['glide.stops.pinLost'], ['1792 r496 pin:m glide', '1792', '1296 r0 free now', 'nil']);
  assert.deepEqual(out['glide.stops.drag'], ['1326 r0 end glide', '1326', '1326 r0 free none', 'nil']);
  assert.deepEqual(out['glide.stops.finger'], ['1792 r496 pin:m glide', '1792', '1792 r496 pin:m none', '1792']);
  assert.deepEqual(out['glide.stays.nearEnd'], ['1326 r0 end glide', '1328 r0 end none', '1326']);
});

test(`the first frame of a glide covers one frame of the display, not the time since the epoch (a display link's timestamp is 0 until its first callback)`, {
  skip,
}, () => {
  assert.deepEqual(out['frameTime'], [0.008333333333333333, 0.016666666666666666, 0.01659999999999684, 0.05, 0.001, 0.05, 0.001]);
  assert.deepEqual(out['frameTime.firstStep'], [3.0557481333550527, 68.25529394785852]);
});

test(`only a touch inside the list's frame and outside the dock is a finger on the list`, { skip }, () => {
  assert.deepEqual(out['touch'], [true, false, true, false, false, true, true, true]);
});

test(`a pin in a chat shorter than the list is reachable: the blank is measured from the unclamped end, a pin at the very top needs none, a long chat is unchanged`, {
  skip,
}, () => {
  assert.deepEqual(out['pin.short'], ['86 r490 pin:m glide', '100 586', 'true']);
  assert.deepEqual(out['pin.short.tiny'], ['97 r701 pin:m glide', '100 797', 'true']);
  assert.deepEqual(out['pin.short.top'], ['-100 r0 pin:m none', '100 96', 'true']);
  assert.deepEqual(out['pin.long.reachable'], ['1892 r596 pin:m glide', '100 692', 'true']);
  assert.deepEqual(out['pin.short.free'], ['86 r490 pin:m glide', '86 r490 free none', '86 r510 free none', 'true']);
});

test(`a pin that is still gliding is judged where it is going when the dock changes, so the keyboard cannot stop it short of its place`, {
  skip,
}, () => {
  assert.deepEqual(out['dock.pin.midGlide'], ['1600 r113 pin:m none', '1892']);
  assert.deepEqual(out['dock.pin.reached'], ['1892 r596 pin:m glide', '1892 r296 pin:m none', '1892']);
  assert.deepEqual(out['dock.pinned.nearSight'], [
    '1892 r596 pin:m glide',
    '1892 r0 pin:m none',
    '1934 r0 pin:m withKeyboard',
    '1894 r0 pin:m withKeyboard',
  ]);
  assert.deepEqual(out['dock.pinned.atEnd'], [
    '1892 r596 pin:m glide',
    '1892 r0 pin:m none',
    '2232 r0 pin:m withKeyboard',
    '1892 r0 pin:m withKeyboard',
  ]);
});

test(`the blank a left pin keeps is filled by the reply that grows into it, and rows joined above change nothing`, { skip }, () => {
  assert.deepEqual(out['room.free.fills'], [
    '1892 r596 pin:m glide',
    '1892 r596 free none',
    '1892 r396 free none',
    '1892 r96 free none',
    '1892 r0 free none',
    '100 96',
    'true',
  ]);
  assert.deepEqual(out['room.free.joinAbove'], ['1892 r596 pin:m glide', '1892 r596 free none', '2192 r596 free none', 'true']);
  assert.deepEqual(out['room.settleTrims'], ['1892 r596 pin:m glide', '1000 r596 free none', '596.0', '1000 r0 free none', '0.0', 'true']);
  assert.deepEqual(out['room.tapAfterSend'], [
    '42 r596 pin:m glide',
    '42 r596 pin:m none',
    '42 r596 pin:m none',
    '42 r46 pin:m none',
    '42 r0 pin:m none',
    '100 96',
  ]);
});

test(`away is more than 80 pt above the real end, measured without a pin's blank`, { skip }, () => {
  assert.deepEqual(out['away.edge'], [false, false, true]);
  assert.deepEqual(out['away.room'], ['1892 r596 pin:m glide', '1250 r596 free none', 'false']);
});

test(`the first content of a running chat opens at once, until the list has a size; a running reply that gets a little shorter lets the rows down with a motion`, {
  skip,
}, () => {
  assert.deepEqual(out['fresh.running'], ['-100 r0 end none', '196 r0 end now', '296 r0 end glide']);
  assert.deepEqual(out['fresh.noView'], ['96 r0 end now', '996 r0 end now', '296 r0 end now', '396 r0 end glide']);
  assert.deepEqual(out['end.shrink.streaming'], ['1196 r0 end ease']);
});

test(`the place under a pin the reader left stays while rows are in sight there, and is the real end's once they are not: shorter rows, a smaller dock, another size`, {
  skip,
}, () => {
  assert.deepEqual(out['shrank.short'], ['86 r490 pin:m glide', '86 r490 free none', '-100 r0 free now']);
  assert.deepEqual(out['shrank.freeRoom'], [
    '1792 r496 pin:m glide',
    '1792 r496 free none',
    '1792 r516 free none',
    'true',
    '1792 r564 free none',
    'true',
    '1227 r0 free now',
  ]);
  assert.deepEqual(out['shrank.freeRoom.above'], ['1792 r496 pin:m glide', '1792 r496 free none', '1292 r496 free none', 'true']);
  assert.deepEqual(out['shrank.freeRoom.bounce'], [
    '1792 r496 pin:m glide',
    '1792 r496 pin:m none',
    '1892 r496 free none',
    '1892 r506 free none',
  ]);
  assert.deepEqual(out['shrank.freeRoom.finger'], [
    '1792 r496 pin:m glide',
    '1792 r496 free none',
    '1792 r496 free none',
    '1792 r0 free none',
    '296 r0 free now',
  ]);
  assert.deepEqual(out['resize.freeRoom'], [
    '1792 r496 pin:m glide',
    '1792 r496 free none',
    '1792 r596 free none',
    '1792 r596 free none',
    'true',
    '1792 r96 free none',
  ]);
  assert.deepEqual(out['dock.free.shrinkClamp'], [
    '1636 r0 end withKeyboard',
    '1500 r0 free none',
    '1500 r0 free none',
    '1296 r0 free withKeyboard',
  ]);
  assert.deepEqual(out['dock.free.shrinkRoom'], [
    '1636 r0 end withKeyboard',
    '1792 r156 pin:m glide',
    '1792 r156 free none',
    '1792 r496 free none',
    'true',
  ]);
});

test(`a header that changes places the pin again at once and moves the insets; a pinned row that moved up is followed`, { skip }, () => {
  assert.deepEqual(out['resize.pinned.header'], ['1792 r496 pin:m glide', '1742 r446 pin:m now', '150 542']);
  assert.deepEqual(out['rowMoved.up'], ['1792 r496 pin:m glide', '1392 r96 pin:m now', '1342 r46 pin:m now']);
});

test(`a drag with no move still leaves the end for good; coming to rest at the end drops the blank and follows`, { skip }, () => {
  assert.deepEqual(out['drag.noMove'], ['1296 r0 free none', '1296 r0 free none', '1296 r0 free none']);
  assert.deepEqual(out['settled.room'], ['1892 r596 pin:m glide', '1892 r596 pin:m none', '1292 r596 free none', '1296 r0 end glide']);
});

test(`something else moved the list: the end that left does not come back by a settle, a place within 4 of the end follows and drops its blank`, {
  skip,
}, () => {
  assert.deepEqual(out['else.end.thenSettled'], ['100 r0 free none', '100 r0 free none']);
  assert.deepEqual(out['else.free.room'], ['1892 r596 pin:m glide', '1892 r596 free none', '1294 r0 end none', '0.0', '1296 r0 end glide']);
});

test(`toEnd counts as being at the end, a settle follows; scrollTo stops at the top, lands within 4 of the end as the end, drops a pin's blank, and elsewhere is the reader's place`, {
  skip,
}, () => {
  assert.deepEqual(out['grew.free.past'], ['1000 r0 free none', '1000 r0 free none', '1600 r0 free none']);
  assert.deepEqual(out['toEnd.thenSettled'], [
    '300 r0 free none',
    '300 r0 free none',
    '1296 r0 end glide',
    '1296 r0 end none',
    '1296 r0 end none',
    '1396 r0 end glide',
  ]);
  assert.deepEqual(out['scrollTo.top'], ['-100 r0 free now']);
  assert.deepEqual(out['scrollTo.nearEnd'], [
    '600 r0 free now',
    '1296 r0 end now',
    '1296 r0 end none',
    '1296 r0 end none',
    '1396 r0 end glide',
  ]);
  assert.deepEqual(out['scrollTo.fromPin'], ['1892 r596 pin:m glide', '1296 r0 end now', '0.0']);
  assert.deepEqual(out['scrollTo.away'], ['600 r0 free now', '600 r0 free none']);
});

test(`a pin at the very top of the content stands at the top inset; moves under a quarter point are not made; the insets are the header's and the dock plus gap plus blank`, {
  skip,
}, () => {
  assert.deepEqual(out['pin.topClamp'], ['-100 r0 pin:m glide']);
  assert.deepEqual(out['answer.threshold'], ['1297 r0 end now', '1297 r0 end none', '1298 r0 end now']);
  assert.deepEqual(out['answer.insets'], ['100 96', '1892 r596 pin:m glide', '100 692', '1852 r556 pin:m now', '140 652']);
});

test(`the spring's numbers: its first step, where it rests, and the constants themselves`, { skip }, () => {
  assert.deepEqual(out['spring.firstStep'], [3.693631311376677, 400.04183916812764]);
  assert.deepEqual(out['spring.restDistance'], [false, true]);
  assert.deepEqual(out['spring.restSpeed'], [false, true]);
  assert.deepEqual(out['spring.constants'], [18, 0.25, 5, 0.5, 0.05]);
});
