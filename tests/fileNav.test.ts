// Where code navigation has been (src/lib/fileNav.ts): jumps merge when close, back and forward walk them past gone files, a pending place is used once and expires, and folders are bounded.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  folderNav,
  navKeys,
  walkKey,
  NAV_FOLDERS_MAX,
  NAV_PENDING_MS,
  NAV_PLACES_MAX,
  recordJump,
  resetFileNav,
  setNavList,
  setPending,
  step,
  takePending,
} from '../src/lib/fileNav.ts';

const at = (path: string, line: number) => ({ path, line, column: 0 });
const all = async () => true;

beforeEach(() => resetFileNav());

test('a jump records where it left; one within 8 lines is no jump, and close places merge', () => {
  recordJump('/r', at('a', 1), at('a', 9));
  assert.deepEqual(folderNav('/r').back, []);
  recordJump('/r', at('a', 1), at('a', 30));
  recordJump('/r', at('a', 4), at('b', 1));
  assert.deepEqual(folderNav('/r').back, [at('a', 4)]);
  for (let i = 0; i < NAV_PLACES_MAX + 5; i++) recordJump('/r', at(`f${i}`, 1), at('z', 1));
  assert.equal(folderNav('/r').back.length, NAV_PLACES_MAX);
});

test('back and forward walk the places; a new jump drops what was ahead', async () => {
  recordJump('/r', at('a', 1), at('b', 1));
  recordJump('/r', at('b', 1), at('c', 1));
  // two presses before the first is shown step twice
  const first = step('/r', 'back', at('c', 1), all);
  const second = step('/r', 'back', at('c', 1), all);
  assert.equal((await first)!.path, 'b');
  assert.equal((await second)!.path, 'a');
  assert.deepEqual(
    folderNav('/r').forward.map((p) => p.path),
    ['c', 'b'],
  );
  assert.equal(folderNav('/r').pending!.path, 'a');
  assert.equal(await step('/r', 'back', at('a', 1), all), null);
  assert.equal((await step('/r', 'forward', at('a', 1), all))!.path, 'b');
  recordJump('/r', at('b', 1), at('d', 1));
  assert.deepEqual(folderNav('/r').forward, []);
});

test('a file that is gone is skipped; a step that fails does not stop the next', async () => {
  recordJump('/r', at('kept', 1), at('gone', 1));
  recordJump('/r', at('gone', 1), at('here', 1));
  const failed = step('/r', 'back', at('here', 1), async () => {
    throw new Error('disk');
  });
  const next = step('/r', 'back', at('here', 1), async (path) => path !== 'gone');
  await assert.rejects(failed, /disk/);
  assert.equal((await next)!.path, 'kept');
  assert.equal(await step('/r', 'forward', at('kept', 1), async () => false), null);
  assert.deepEqual(folderNav('/r').forward, []);
});

test('a pending place is taken once, by its own file, within ten seconds', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  setPending('/r', at('a', 3));
  assert.equal(takePending('/r', 'b'), null);
  assert.equal(takePending('/r', 'a')!.line, 3);
  assert.equal(takePending('/r', 'a'), null);
  setPending('/r', at('a', 3));
  t.mock.timers.tick(NAV_PENDING_MS + 1);
  assert.equal(takePending('/r', 'a'), null);
  assert.equal(folderNav('/r').pending, null);
});

test('an expired pending place is not where a step starts from, and only so many folders are kept', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  recordJump('/r', at('a', 1), at('b', 1));
  setPending('/r', at('stale', 1));
  t.mock.timers.tick(NAV_PENDING_MS + 1);
  await step('/r', 'back', at('b', 1), all);
  assert.equal(folderNav('/r').forward[0].path, 'b');
  for (let i = 0; i < NAV_FOLDERS_MAX; i++) setNavList(`/f${i}`, null);
  assert.deepEqual(folderNav('/r').back.length + folderNav('/r').forward.length, 0);
});

test('the keys on a Mac and elsewhere', () => {
  assert.equal(navKeys(true).references, '⇧F12');
  assert.equal(navKeys(false).click, 'ctrlKey');
  const key = (init: object) => ({ key: '', code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...init });
  assert.equal(walkKey(key({ ctrlKey: true, code: 'Minus' }), true), 'back');
  assert.equal(walkKey(key({ ctrlKey: true, shiftKey: true, code: 'Minus' }), true), 'forward');
  assert.equal(walkKey(key({ ctrlKey: true, altKey: true, code: 'Minus' }), true), null);
  assert.equal(walkKey(key({ ctrlKey: true }), true), null);
  assert.equal(walkKey(key({ metaKey: true, ctrlKey: true, code: 'Minus' }), true), null);
  assert.equal(walkKey(key({ altKey: true, key: 'ArrowLeft' }), false), 'back');
  assert.equal(walkKey(key({ altKey: true, key: 'ArrowRight' }), false), 'forward');
  assert.equal(walkKey(key({ altKey: true, key: 'ArrowUp' }), false), null);
  assert.equal(walkKey(key({ altKey: true, ctrlKey: true, key: 'ArrowLeft' }), false), null);
  assert.equal(walkKey(key({ altKey: true, shiftKey: true, key: 'ArrowLeft' }), false), null);
  assert.equal(walkKey(key({ ctrlKey: true, code: 'Minus' }), false), null);
});
