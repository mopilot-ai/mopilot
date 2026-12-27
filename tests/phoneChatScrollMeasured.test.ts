// The scroll core's answers to what recordings of the running app showed (#6451): a card, the Changes chip or a running line that is there at once is followed with a glide, not a jump; words selected with a resting finger hold the page. Skipped where there is no Swift compiler.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drive, swiftMissing } from './support/chatScrollDrive.ts';

const skip = process.platform !== 'darwin' ? 'needs swiftc on macOS' : swiftMissing();
const out = skip ? ({} as Record<string, any>) : drive();

test('the Changes chip that comes or goes at once is followed with a motion; small steps, the keyboard, the first layout and Reduce Motion are not', {
  skip,
}, () => {
  assert.deepEqual(out['m1.chip'], ['1344 r0 end ease', '1296 r0 end ease', '1306 r0 end withKeyboard', '1312 r0 end withKeyboard']);
  assert.deepEqual(out['m1.keyboard'], ['1636 r0 end withKeyboard', '1312 r0 end withKeyboard']);
  assert.deepEqual(out['m1.reduceMotion'], ['1360 r0 end now']);
  assert.deepEqual(out['m1.fresh'], ['-100 r0 end none', '1376 r0 end now', '1296 r0 end ease']);
  assert.deepEqual(
    out['m1.whileGliding'],
    ['1444 r0 end glide', '1450 r0 end glide', '1402 r0 end glide', '1356 r0 end ease'],
    'a glide on its way goes on to the new end',
  );
});

test('the working line that goes at the end of a turn lets the rows down with a motion; a chat just opened, rows much shorter and Reduce Motion are at once', {
  skip,
}, () => {
  assert.deepEqual(out['m1.lineGone'], ['1260 r0 end ease', '996 r0 end now', '986 r0 end glide', '956 r0 end now', '1260 r0 end now']);
});

test('under a pin a card that covers the reply’s end lifts the list with a motion and gives the place back with one; so at a reader’s place with the end in sight', {
  skip,
}, () => {
  assert.deepEqual(out['m2.card'], ['1892 r596 pin:m glide', '1892 r96 pin:m none', '1996 r0 pin:m ease', '1892 r96 pin:m ease']);
  assert.deepEqual(out['m2.grewUnderCard'].slice(2), ['1996 r0 pin:m ease', '1996 r0 pin:m none', '1946 r0 pin:m ease']);
  assert.deepEqual(out['m2.free'], ['1616 r96 free ease', '600 r0 free none']);
});

test('words selected with a finger that rests: the page holds while it is down, when it lifts and as the reply grows; a touch at the end follows again', {
  skip,
}, () => {
  assert.deepEqual(out['m3.selecting'], [
    '1296 r0 end none',
    '1296 r0 end none',
    '1296 r0 free none',
    '1296 r0 free none',
    'free',
    'true',
    '1296 r0 free none',
    '1296 r0 free none',
    '1296 r0 free none',
  ]);
  assert.deepEqual(out['m3.atEnd'], ['1296 r0 free none', '1296 r0 free none', '1296 r0 end none', '1356 r0 end glide']);
  assert.deepEqual(out['m3.pinned'], ['1892 r596 free none', '1892 r296 free none']);
  assert.deepEqual(
    out['m3.late'],
    ['1296 r0 end none', '1336 r0 end glide', '1336 r0 free none', '1336 r0 free none'],
    'a double tap selects once the finger is up',
  );
});

test('rows that join or go above the ones in sight while the end is followed move the list with them at once, and only what happened at the end is followed with a motion', {
  skip,
}, () => {
  assert.deepEqual(out['m4.above'], ['1896 r0 end along', '1896 r0 end none', '1881 r0 end along', '1881 r0 end none']);
  assert.deepEqual(out['m4.both'], ['2481 r0 end along', '2581 r0 end glide', '2541 r0 end along', '2505 r0 end ease']);
  assert.deepEqual(
    out['m4.finger'],
    ['3105 r0 end along', '3105 r0 end none', '3205 r0 end glide'],
    'under a resting finger the rows stay under it, and the growth is caught up when it lifts',
  );
  assert.deepEqual(
    out['m4.others'],
    ['600 r0 free none', '1892 r596 pin:m none', '1896 r0 end along', '1896 r0 end none'],
    "the reader's own place and a pin have rules of their own",
  );
  assert.deepEqual(out['m4.pinRoom'], ['1892 r496 pin:m none']);
});

test('what moved above is read from the first row in sight that is still there, else from the nearest one above: a reply that is being written has not moved', {
  skip,
}, () => {
  assert.deepEqual(out['m4.by'], [600, 600, 0, -8, -8, 0, 0]);
  assert.deepEqual(out['m4.measured'], [1207]);
});

test('a message that waits under a running reply is held where it is seen while the reply grows by a line or a step; the page goes up under it in one motion', {
  skip,
}, () => {
  assert.deepEqual(
    out['m6.under'],
    [[4, 3], [4, 3], [4], [], [], []],
    'the rows under what grew, as tall as before and further down by as much',
  );
  assert.deepEqual(out['m6.held'], ['1320 r0 end ease', '1344 r0 end ease', '1368 r0 end glide', '1392 r0 end now']);
});

test('a tap under a pin leaves the pin, and what UIKit cuts when the pressed card gets shorter comes back in the same frame', {
  skip,
}, () => {
  assert.deepEqual(
    out['m5.pin'],
    [
      '1892 r596 pin:m glide',
      '1892 r296 pin:m none',
      '1892 r296 pin:m none',
      '1892 r296 pin:m none',
      '1892 r496 pin:m along',
      '1892 r396 pin:m none',
    ],
    'a sent message stays at the top while its card is answered and the reply goes on',
  );
  assert.deepEqual(out['m5.resting'].slice(2), ['1892 r296 pin:m none', '1892 r496 pin:m along', '1892 r496 pin:m none']);
  assert.deepEqual(out['m5.own'], ['1892 r296 free none', '1892 r496 free now', '1196 r0 free now'], "the reader's own place");
  assert.deepEqual(out['m5.noBlank'], ['1200 r0 free none', '1200 r0 free none', '1096 r0 free none']);
  assert.deepEqual(out['m5.glide'], ['1600 r596 pin:m none', '1892 r596 pin:m glide'], 'a glide the finger stopped goes on');
  assert.deepEqual(
    out['m5.rowUnderFinger'].slice(2),
    ['1852 r556 pin:m now', '1852 r556 pin:m none', '1600 r596 pin:m none', '1600 r556 pin:m none', '1852 r556 pin:m glide'],
    'a row over the pinned one goes under a resting finger: the list goes with the pinned row, so nothing moves on the screen',
  );
  assert.deepEqual(
    out['m5.lifted'],
    ['1996 r0 pin:m withKeyboard', '1996 r0 pin:m none', '1996 r0 pin:m none', '1996 r0 pin:m none'],
    'a list the keyboard lifted past the pin stays there',
  );
  assert.deepEqual(
    out['m5.filled'],
    ['1892 r0 pin:m none', '1892 r0 pin:m none', '1892 r0 pin:m none', '1892 r96 pin:m along', '1892 r36 pin:m none'],
    'a reply and its card that have used up the blank: the message keeps its place all the same',
  );
  assert.deepEqual(
    out['m5.filledLifted'],
    ['1946 r0 pin:m none', '1892 r96 pin:m along'],
    'with the keyboard up the end stays above it as long as there is one, then the message is at the top',
  );
  assert.deepEqual(
    [out['m5.filledHeader'], out['m5.filledHeaderGone']],
    [
      ['1848 r0 pin:m now', '1848 r0 pin:m none'],
      ['1932 r66 pin:m now', '1932 r66 pin:m none'],
    ],
    'an error line under the header comes or goes as the card closes: the message stands under the header as it is now, not past it',
  );
});
