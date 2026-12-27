// The core's answers to the code review's findings: the mode the surface reports, a shrink under a kept blank, the dock's own last height, the higher of two marks, a touch on what the dock draws, and the events a mutant could drop. Skipped where there is no Swift compiler.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drive, swiftMissing } from './support/chatScrollDrive.ts';

const skip = process.platform !== 'darwin' ? 'needs swiftc on macOS' : swiftMissing();
const out = skip ? ({} as Record<string, any>) : drive();

test('the surface tells its mode with every state: following, pinned, free', { skip }, () => {
  assert.deepEqual(out['f4.mode'], ['following', 'pinned', 'pinned', 'free', 'following', 'free']);
});

test('rows read again and so much shorter that none is in sight over the blank a reader kept: the blank goes and the list stands at its real end, never a blank view', {
  skip,
}, () => {
  assert.deepEqual(out['f6.shrink'], [
    '1342 r546 pin:m glide',
    '1342 r546 free none',
    '296 r0 free now',
    '-100 r0 free now',
    '96.0',
    'true',
  ]);
});

test('a content change in the same layout does not eat the dock growth: a free reader 2 pt from the end is lifted by the keyboard', {
  skip,
}, () => {
  assert.deepEqual(out['f8.both'], ['294 r0 free none', '638 r0 free withKeyboard']);
  assert.deepEqual(out['f8.dockOnly'], ['636 r0 free withKeyboard']);
});

test('a touch on what the dock draws, also above its edge, is not a finger on the list; one beside the composer is', { skip }, () => {
  assert.deepEqual(out['f10.touch'], [true, false, false, true, false, true]);
});

test('of two marks with one id the higher one counts', { skip }, () => {
  assert.deepEqual(out['f11.highest'], ['100.0', 'nil']);
});

test('UIKit rested writes the place in end and in a pin and leaves a free reader alone; a header change moves a follower and a pin', {
  skip,
}, () => {
  assert.deepEqual(out['f12.rested'], ['1296 r0 end now', '1792 r496 pin:m now', '300 r0 free none']);
  assert.deepEqual(out['f12.top'], ['1296 r0 end none', '1752 r456 pin:m now']);
});
