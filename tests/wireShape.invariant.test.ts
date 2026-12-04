// The requests the phone, the Mac and the Host send each other match the recorded wire shape (docs/compatibility.md#the-wire-shape-snapshot): a change is recorded, and one an older peer would notice needs a raised floor or a written reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breaksWithoutNote, compare, currentShapes, report } from '../scripts/wire-shape.mjs';

export const GUARDS = ['shared/', 'tests/fixtures/wire-shape/', 'scripts/wire-shape.mjs', 'scripts/wireShapeBreaks.mjs'];

test('the request schemas match tests/fixtures/wire-shape/', async () => {
  const result = compare(await currentShapes());
  assert.ok(result.same, report(result));
});

test('every break recorded since main has its note', (t) => {
  const missing = breaksWithoutNote();
  // main's own runs are shallow: the pull request's run, with the history, is where this is checked
  if (!missing) return t.skip('this checkout has no history of origin/main');
  assert.deepEqual(missing, [], 'record with node scripts/wire-shape.mjs --record, which writes the note');
});
