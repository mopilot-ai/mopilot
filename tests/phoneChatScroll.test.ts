// The chat scroll's rules, run for real: ChatScroll.swift (CoreGraphics and Foundation only, in the app's chat-surface module) is compiled with a driver on a Mac and every cell of the rules table, every behaviour of section 8 that the core decides and the spring are checked. Each step reads "offset room mode move"; the list is 800 high under a 100 header with an 80 dock and a gap of 16, so the real end of content C is C - 704. Skipped where there is no Swift compiler.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drive, swiftMissing } from './support/chatScrollDrive.ts';

const skip = process.platform !== 'darwin' ? 'needs swiftc on macOS' : swiftMissing();
const out = skip ? ({} as Record<string, any>) : drive();

test(`table: content grew - following jumps at once, glides while a turn streams, jumps with Reduce Motion; pinned spends its room and stays; free stays`, {
  skip,
}, () => {
  assert.deepEqual(out['grew.end'], ['1356 r0 end now']);
  assert.deepEqual(out['grew.end.streaming'], ['1396 r0 end glide']);
  assert.deepEqual(out['grew.end.reduceMotion'], ['1436 r0 end now']);
  assert.deepEqual(out['grew.pinned'], ['1892 r596 pin:m glide', '1892 r496 pin:m none', '1892 r196 pin:m none', '1892 r0 pin:m none']);
  assert.deepEqual(out['grew.free'], ['700 r0 free none', '700 r0 free none', '700 r0 free none', '700 r0 free none']);
});

test(`table: content shrank - following goes to the new end at once, pinned grows its room, free is held back to the end`, { skip }, () => {
  assert.deepEqual(out['shrank.end'], ['996 r0 end now']);
  assert.deepEqual(out['shrank.pinned'], ['1792 r496 pin:m glide', '1792 r396 pin:m none', '1792 r496 pin:m none', '1792 r546 pin:m none']);
  assert.deepEqual(out['shrank.free'], ['1100 r0 free none', '1100 r0 free none', '1100 r0 free none', '796 r0 free now']);
});

test(`table: the pinned row moved - the offset moves with it at once; pushed down by more than 160 from where it settled it is ignored and the pin stays live; with no pin nothing happens`, {
  skip,
}, () => {
  assert.deepEqual(out['rowMoved.small'], ['1792 r496 pin:m glide', '1882 r586 pin:m now', '1842 r546 pin:m now']);
  assert.deepEqual(out['rowMoved.lost'], ['1792 r496 pin:m glide', '1792 r496 pin:m none', '1792 r496 pin:m none', '1792 r96 pin:m none']);
  assert.deepEqual(out['rowMoved.notPinned'], ['1296 r0 end none', '500 r0 free none', '500 r0 free none']);
});

test(`table: the dock grew or shrank - following moves with it inside the keyboard's animation, a pin or free place moves only when the real end was in sight`, {
  skip,
}, () => {
  assert.deepEqual(out['dock.end'], [
    '1636 r0 end withKeyboard',
    '1296 r0 end withKeyboard',
    '1326 r0 end withKeyboard',
    '1296 r0 end withKeyboard',
  ]);
  assert.deepEqual(out['dock.pinned.roomLeft'], ['1892 r596 pin:m glide', '1892 r256 pin:m none', '1892 r596 pin:m none']);
  assert.deepEqual(out['dock.pinned.endOut'], ['1892 r596 pin:m glide', '1892 r0 pin:m none', '1892 r0 pin:m none', '1892 r0 pin:m none']);
  assert.deepEqual(out['dock.free.roomLeft'], [
    '1892 r596 pin:m glide',
    '1892 r596 free none',
    '1892 r596 free none',
    '1892 r596 free none',
  ]);
  assert.deepEqual(out['dock.free.justOut'], ['1290 r0 free none', '1290 r0 free none', '1290 r0 free none', '1290 r0 free none']);
  assert.deepEqual(out['dock.free.away'], [
    '600 r0 free none',
    '600 r0 free none',
    '600 r0 free none',
    '600 r0 free none',
    '600 r0 free none',
  ]);
});

test(`table: a finger down holds the list (a pin becomes free, its room stays) and lets go with a catch-up glide; a drag leaves the end and a pin`, {
  skip,
}, () => {
  assert.deepEqual(out['finger.end'], ['1296 r0 end none', '1296 r0 end none', '1296 r0 end none', '1596 r0 end glide']);
  assert.deepEqual(out['finger.pinned'], ['1892 r596 pin:m glide', '1892 r596 pin:m none', '1892 r96 pin:m none', '1892 r96 pin:m none']);
  assert.deepEqual(out['drag.end'], ['1290 r0 free none']);
  assert.deepEqual(out['drag.pinned'], ['1892 r596 pin:m glide', '1500 r596 free none', '1500 r0 free none']);
});

test(`table: moved by something else - following leaves when it is more than 4 away, a pin ends, a free list within 4 of the end follows again`, {
  skip,
}, () => {
  assert.deepEqual(out['else.end.away'], ['100 r0 free none']);
  assert.deepEqual(out['else.end.stays'], ['1294 r0 end none']);
  assert.deepEqual(out['else.pinned'], ['1892 r596 pin:m glide', '1000 r0 free none']);
  assert.deepEqual(out['else.free'], ['100 r0 free none', '100 r0 free none', '1292 r0 end none', '1496 r0 end now']);
  assert.deepEqual(out['else.free.notYet'], ['100 r0 free none', '100 r0 free none', '1280 r0 free none', '1280 r0 free none']);
});

test(`table: pin(id) makes room for the row to stand at the top and glides there, from far it jumps first; toEnd() drops the room and glides to the end`, {
  skip,
}, () => {
  assert.deepEqual(out['pin.fromEnd'], ['1396 r0 end now', '1952 r556 pin:m glide']);
  assert.deepEqual(out['pin.fromFree'], ['300 r0 free none', '300 r0 free none', '1952 r656 pin:m glide']);
  assert.deepEqual(out['pin.farGlide'], ['-100 r0 free none', '-100 r0 free none', '1952 r656 pin:m glide', 'jumps=[1152]']);
  assert.deepEqual(out['toEnd.fromPinned'], ['1892 r596 pin:m glide', '1296 r0 end glide']);
  assert.deepEqual(out['toEnd.fromFree'], ['300 r0 free none', '300 r0 free none', '1296 r0 end glide']);
  assert.deepEqual(out['toEnd.alreadyThere'], ['1296 r0 end none']);
});

test(`scrollTo from outside leaves following in the same call, so growth in the same frame cannot pull it back; landing at the end follows again`, {
  skip,
}, () => {
  assert.deepEqual(out['scrollTo.leavesEnd'], ['796 r0 end now', '300 r0 free now', '300 r0 free none']);
  assert.deepEqual(out['scrollTo.toEnd'], ['796 r0 end now', '300 r0 free now', '796 r0 end now', '996 r0 end now']);
});

test(`pinLost: a pin whose row is gone ends, drops its room and clamps the offset to the real end, never a blank view; with no pin nothing happens`, {
  skip,
}, () => {
  assert.deepEqual(out['pinLost.clamps'], [
    '796 r0 end now',
    '1192 r396 pin:m glide',
    '1192 r996 pin:m none',
    '196 r0 free now',
    '196 r0 free none',
  ]);
  assert.deepEqual(out['pinLost.notPinned'], ['796 r0 end now', '796 r0 end none']);
});

test(`table: the list's size changed - following goes to the end at once, a pin is placed again, a free place is held back to the end`, {
  skip,
}, () => {
  assert.deepEqual(out['resize.end'], ['1396 r0 end now']);
  assert.deepEqual(out['resize.pinned'], ['1792 r496 pin:m glide', '1792 r396 pin:m none']);
  assert.deepEqual(out['resize.free'], ['1200 r0 free none', '1200 r0 free none', '1196 r0 free now', '1196 r0 free none']);
});

test(`table: another chat starts at its end with no room and forgets the pin and the reader's place`, { skip }, () => {
  assert.deepEqual(out['newChat'], ['1892 r596 pin:m glide', '300 r596 free none', '4296 r0 end now', '-100 r0 end none']);
});

test(`section 8, 1: a chat opens at its end in its first frame (short, 300 rows, saved rows then the computer's rows, a running reply that does not fill the screen)`, {
  skip,
}, () => {
  assert.deepEqual(out['b1.short'], ['-100 r0 end none']);
  assert.deepEqual(out['b1.long'], ['-100 r0 end none', '29296 r0 end now']);
  assert.deepEqual(out['b1.savedThenComputer'], ['196 r0 end now', '29296 r0 end glide', 'jumps=[28496]']);
  assert.deepEqual(out['b1.runningShort'], ['-100 r0 end none', '-100 r0 end none', '-100 r0 end none', '196 r0 end glide']);
});

test(`section 8, 2: following a running reply moves in steps as small as the growth`, { skip }, () => {
  assert.deepEqual(out['b2.follow'], [
    '1299 r0 end glide',
    '1302 r0 end glide',
    '1305 r0 end glide',
    '1308 r0 end glide',
    '1311 r0 end glide',
    '1314 r0 end glide',
  ]);
});

test(`section 8, 3: any drag up leaves the end, and then nothing that arrives moves the view`, { skip }, () => {
  assert.deepEqual(out['b3.drag'], [
    '1250 r0 free none',
    '1250 r0 free none',
    '1250 r0 free none',
    '1250 r0 free none',
    '1250 r0 free none',
    '1250 r0 free none',
  ]);
});

test(`section 8, 4: a drag begun while a reply streams wins, and keeps winning as it grows`, { skip }, () => {
  assert.deepEqual(out['b4.scrollUp'], [
    '1316 r0 end glide',
    '1250 r0 free none',
    '1250 r0 free none',
    '1000 r0 free none',
    '1000 r0 free none',
    '1000 r0 free none',
  ]);
});

test(`section 8, 5: a resting finger holds the list still, letting go catches up`, { skip }, () => {
  assert.deepEqual(out['b5.rest'], ['1296 r0 end none', '1296 r0 end none', '1296 r0 end none', '1696 r0 end glide']);
});

test(`section 8, 6: coming to rest within 4 pt of the end follows again, 5 pt or more does not`, { skip }, () => {
  assert.deepEqual(out['b6.within4'], ['1000 r0 free none', '1292 r0 free none', '1296 r0 end glide', '1396 r0 end now']);
  assert.deepEqual(out['b6.five'], ['1000 r0 free none', '1291 r0 free none', '1291 r0 free none', '1291 r0 free none']);
});

test(`section 8, 7: keyboard up, down and the candidate bar at the end keep the distance from the last row to the dock at 0 in every step; scrolled up nothing moves`, {
  skip,
}, () => {
  assert.deepEqual(out['b7.keyboard'], [
    '1296 r0 end none',
    '1636 r0 end withKeyboard',
    '1686 r0 end withKeyboard',
    '1636 r0 end withKeyboard',
    '1296 r0 end withKeyboard',
  ]);
  assert.deepEqual(out['b7.distance'], [0, 0, 0, 0, 0]);
  assert.deepEqual(out['b7.scrolledUp'], [
    '600 r0 free none',
    '600 r0 free none',
    '600 r0 free none',
    '600 r0 free none',
    '600 r0 free none',
  ]);
});

test(`section 8, 8: a second and third typed line lift the last row at the end, and move nothing when scrolled up`, { skip }, () => {
  assert.deepEqual(out['b8.lines'], ['1636 r0 end withKeyboard', '1662 r0 end withKeyboard', '1688 r0 end withKeyboard']);
  assert.deepEqual(out['b8.scrolledUp'], ['600 r0 free none', '600 r0 free none', '600 r0 free none', '600 r0 free none']);
});

test(`section 8, 9: the Changes chip or the running line moves the end with the dock and nobody else`, { skip }, () => {
  assert.deepEqual(out['b9.chip'], ['1332 r0 end withKeyboard', '1296 r0 end withKeyboard']);
  assert.deepEqual(out['b9.chip.away'], ['500 r0 free none', '500 r0 free none', '500 r0 free none', '500 r0 free none']);
});

test(`section 8, 10: send - the message stands at the top, the reply grows under it with the view still, and the jump disc shows once the reply's end is more than 80 pt under the composer`, {
  skip,
}, () => {
  assert.deepEqual(out['b10.send'], [
    '1356 r0 end glide',
    '1892 r536 pin:m glide',
    '1892 r496 pin:m none',
    '1892 r96 pin:m none',
    '1892 r0 pin:m none',
    '1892 r0 pin:m none',
    '1892 r0 pin:m none',
  ]);
  assert.deepEqual(out['b10.disc'], [false, false, false, true, true, true]);
  assert.deepEqual(out['b10.inset'], [96]);
});

test(`section 8, 11: send again while the room is still there, with the keyboard up, and with a five-line text`, { skip }, () => {
  assert.deepEqual(out['b11.again'], ['1892 r596 pin:a glide', '1892 r496 pin:a none', '2042 r646 pin:b glide', '2042 r446 pin:b none']);
  assert.deepEqual(out['b11.keyboardUp'], [
    '1636 r0 end withKeyboard',
    '1892 r256 pin:m glide',
    '1892 r596 pin:m none',
    '1892 r256 pin:m none',
  ]);
  assert.deepEqual(out['b11.fiveLines'], ['1406 r0 end withKeyboard', '1606 r0 end now', '2042 r436 pin:m glide', '2042 r546 pin:m none']);
});

test(`section 8, 12: rows read again and ending higher never leave a blank screen`, { skip }, () => {
  assert.deepEqual(out['b12.reread'], ['796 r0 end now', '2296 r0 end now']);
  assert.deepEqual(out['b12.reread.free'], ['2200 r0 free none', '2200 r0 free none', '796 r0 free now', '796 r0 free none']);
});

test(`section 8, 13: rows joined above while reading, following and pinned - React Native shifts the offset first and the core adds no move`, {
  skip,
}, () => {
  assert.deepEqual(out['b13.follow'], ['1896 r0 end none']);
  assert.deepEqual(out['b13.free'], ['700 r0 free none', '700 r0 free none', '1300 r0 free none']);
  assert.deepEqual(out['b13.pinned'], ['1792 r496 pin:m glide', '1842 r496 pin:m none', '2442 r496 pin:m none']);
});

test(`section 8, 14: Find, a quote, the status bar and VoiceOver win over following`, { skip }, () => {
  assert.deepEqual(out['b14.wins'], ['200 r0 free none', '200 r0 free none', '200 r0 free none']);
});

test(`section 8, 15: a drag or a hold cut off by the background settles where the list is`, { skip }, () => {
  assert.deepEqual(out['b15.background'], [
    '1296 r0 end none',
    '800 r0 free none',
    '800 r0 free none',
    '800 r0 free none',
    '800 r0 free none',
  ]);
  assert.deepEqual(out['b15.backgroundAtEnd'], ['1296 r0 end none', '1296 r0 end none', '1396 r0 end glide']);
});

test(`section 8, 17: an iPad window resize keeps the end, or the reader's place`, { skip }, () => {
  assert.deepEqual(out['b17.resize'], ['1096 r0 end now', '1496 r0 end now']);
  assert.deepEqual(out['b17.resize.free'], ['900 r0 free none', '900 r0 free none', '900 r0 free none', '900 r0 free none']);
});

test(`section 8, 18: Reduce Motion makes every move of ours at once, the keyboard keeps its animation`, { skip }, () => {
  assert.deepEqual(out['b18.reduceMotion'], [
    '1396 r0 end now',
    '1736 r0 end withKeyboard',
    '300 r0 free none',
    '300 r0 free none',
    '1736 r0 end now',
    '2092 r356 pin:m now',
  ]);
});

test('the status the page is told: following only at the end, away more than 80 pt above the real end and not while our own glide is on its way', {
  skip,
}, () => {
  assert.deepEqual(out['status.end'], ['Status(following: true, away: false, mode: "following")']);
  assert.deepEqual(out['status.away'], [
    'Status(following: false, away: true, mode: "free")',
    'Status(following: false, away: false, mode: "free")',
  ]);
});

test('a glide reads its target again every frame: the end, or the pin when there is one, and none when the reader owns the list', {
  skip,
}, () => {
  assert.deepEqual(out['glideTarget'], ['1296']);
  assert.deepEqual(out['glideTarget.pinned'], ['1892']);
  assert.deepEqual(out['glideTarget.free'], ['nil'], 'the reader owns the list: no glide of ours may run');
});

test('the spring settles smoothly in under a second at 120 Hz, never passing its target', { skip }, () => {
  assert.equal(out['spring.final'], 1000);
  assert.ok(out['spring.frames'] > 40 && out['spring.frames'] < 120, `settled in ${out['spring.frames']} frames`);
  assert.equal(out['spring.monotone'], true);
  assert.ok(out['spring.maxPast'] <= 0.5);
});

test('one big step and two halves land in the same place, so a slow frame is not a different motion', { skip }, () => {
  assert.ok(out['spring.exactDx'] < 1e-6);
  assert.ok(out['spring.exactDv'] < 1e-4);
});

test('a target that moves keeps the speed the offset had, and speeds on toward a farther one without passing it', { skip }, () => {
  const [before, after, moved] = out['spring.retarget'];
  assert.ok(before > 1000);
  assert.ok(after >= before, 'the speed is kept (and grows toward the new, farther target)');
  assert.ok(moved > 0);
  assert.ok(out['spring.retarget.past'] <= 0.5);
});

test('a fast offset facing a closer target passes it by half a point at most, and rests on it', { skip }, () => {
  assert.ok(out['spring.fastPast'] <= 0.5 + 1e-9);
  assert.equal(out['spring.endsAt'], 40);
});

test('the spring rests only when it is under 0.25 pt away and under 5 pt/s', { skip }, () => {
  assert.deepEqual(out['spring.rest'], [true, 100, 0]);
  assert.equal(out['spring.notRest'], false);
});
