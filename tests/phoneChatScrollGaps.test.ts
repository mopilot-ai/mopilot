// The chat scroll's rules after the second design round, run with the same driver: the pin's anchor, rest at the end, the dock's scope, a new mount, UIKit's own motion and the header's height. Each step reads "offset room mode move".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drive, swiftMissing } from './support/chatScrollDrive.ts';

const skip = process.platform !== 'darwin' ? 'needs swiftc on macOS' : swiftMissing();
const out = skip ? ({} as Record<string, any>) : drive();

test(`G5: a push down is measured from where the pin settled, so small steps cannot walk it away; beyond 160 it is ignored and the pin stays live, and the row coming back is followed`, {
  skip,
}, () => {
  const walk = out['g5.walk'];
  assert.equal(walk[0], '1792 r496 pin:m glide');
  assert.equal(walk[8], '1952 r656 pin:m now');
  assert.deepEqual(walk.slice(9), ['1952 r656 pin:m none', '1952 r656 pin:m none']);
  assert.deepEqual(out['g5.back'], ['1842 r546 pin:m now', '1842 r246 pin:m none', '1932 r336 pin:m now']);
  // rows dropped above move the pin up by any amount, and the anchor with it
  assert.deepEqual(out['g5.up'], ['1792 r496 pin:m glide', '1392 r96 pin:m now', '1492 r196 pin:m now', '1492 r196 pin:m none']);
});

test(`G6: a finger up within 4 of the real end as it is now follows again, whatever the last own move was; 5 away or a pin's room does not`, {
  skip,
}, () => {
  assert.deepEqual(out['g6.clamped'], [
    '1290 r0 free none',
    '1290 r0 free none',
    '696 r0 free now',
    '696 r0 free none',
    '696 r0 end none',
    '796 r0 end now',
  ]);
  assert.deepEqual(out['g6.within4'].slice(2), ['1292 r0 free none', '1296 r0 end glide']);
  assert.deepEqual(out['g6.five'].slice(2), ['1291 r0 free none', '1291 r0 free none']);
  assert.deepEqual(out['g6.pinRoom'], ['1892 r596 pin:m glide', '1892 r596 pin:m none', '1892 r596 pin:m none']);
});

test(`G12: a dock with scope focus lifts only for a field inside it; with scope always it lifts for any keyboard; an unknown scope is focus`, {
  skip,
}, () => {
  assert.deepEqual(out['g12.scope'], [true, false, true, true, true, true, true]);
});

test(`G14: opening a chat again from any state starts at its end with no pin and no room`, { skip }, () => {
  assert.deepEqual(out['g14.again'], ['1296 r0 end now', 'end', '0.0']);
});

test(`G15: a write in end or pinned stops UIKit's own animation first; one that would cut a bounce waits for rest; a followed idle list more than 8 past the end goes back`, {
  skip,
}, () => {
  assert.deepEqual(out['g15.stops'], ['true', 'true', 'false', 'false']);
  assert.deepEqual(out['g15.bounce'], ['1400 r0 end none', '1400 r0 end none', '1356 r0 end now']);
  assert.deepEqual(out['g15.notCut'], ['1346 r0 end now']);
  assert.deepEqual(out['g15.pinWaits'], ['2000 r546 pin:m none', '1842 r546 pin:m now']);
  assert.deepEqual(out['g15.idle'], ['1304 r0 end none', '1296 r0 end now', '1400 r0 end none', '1400 r0 end none']);
});

test(`G16: when the header's height changes the reader's place stays, except at the very top which stays at the top; following and a pin are put again`, {
  skip,
}, () => {
  assert.deepEqual(out['g16.stays'], ['1000 r0 free none']);
  assert.deepEqual(out['g16.atTop'], ['-140 r0 free now', '-100 r0 free now']);
  assert.deepEqual(out['g16.atTop.edge'], ['-140 r0 free now', '-98 r0 free none']);
  assert.deepEqual(out['g16.end'], ['-140 r0 end now']);
  assert.deepEqual(out['g16.end.long'], ['1296 r0 end none']);
  assert.deepEqual(out['g16.pinned'], ['1792 r496 pin:m glide', '1752 r456 pin:m now']);
});
