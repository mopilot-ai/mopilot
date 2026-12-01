// src/components/harness/installSize.ts: the columns an install run's progress is drawn for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installCols, installSize } from '../src/components/harness/installSize.ts';

test('columns come from the box width minus padding, over a cell never narrower than the real one', () => {
  assert.equal(installCols(400, 12), Math.floor(375 / (12 * 0.62)));
  assert.ok((installCols(400, 12) as number) < 56, 'a Welcome-width box is narrower than the old default');
  assert.equal(installCols(0, 12), undefined, 'not laid out');
  assert.equal(installCols(Number.NaN, 12), undefined);
  assert.equal(installCols(400, 0), undefined, 'no font size');
  assert.equal(installCols(100, 12), undefined, 'too narrow to draw a bar in');
});

test('the start size is empty without a measurable box', () => {
  assert.deepEqual(installSize(null, 12), {});
  assert.deepEqual(installSize({ clientWidth: 0 }, 12), {});
  assert.deepEqual(installSize({ clientWidth: 400 }, 12), { cols: installCols(400, 12) });
});
