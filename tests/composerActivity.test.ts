// What main hears of the windows' message boxes: which chats hold something, as each open window says, and what counts as someone writing when a window has not said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createComposerActivity } = require('../electron/platform/composerActivity.cjs');

test('with no window open nobody is writing', () => {
  const activity = createComposerActivity(() => []);
  assert.equal(activity.typing('c1'), false);
  // an answer from a window that is gone counts for nothing
  activity.report('w1', ['c1']);
  assert.equal(activity.typing('c1'), false);
});

test('a window that is open and has not answered counts as writing in every chat', () => {
  const open = ['w1'];
  const activity = createComposerActivity(() => open);
  assert.equal(activity.typing('c1'), true);
  activity.report('w1', []);
  assert.equal(activity.typing('c1'), false);
  // a second window opened and not yet heard from holds every chat again
  open.push('w2');
  assert.equal(activity.typing('c1'), true);
  activity.report('w2', ['c2', 7]);
  assert.equal(activity.typing('c1'), false);
  assert.equal(activity.typing('c2'), true);
  assert.equal(activity.typing('7'), false);
});

test("a window's answer replaces its last, and one that went away takes it along", () => {
  const open = ['w1'];
  const activity = createComposerActivity(() => open);
  activity.report('w1', ['c1']);
  assert.equal(activity.typing('c1'), true);
  activity.report('w1', ['c2']);
  assert.equal(activity.typing('c1'), false);
  assert.equal(activity.typing('c2'), true);
  activity.close('w1');
  // the same lease asking again is a window that has not answered
  assert.equal(activity.typing('c2'), true);
  assert.throws(() => activity.report('w1', 'c1'), /Invalid composer activity/);
});
