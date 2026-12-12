// electron/capabilities/tools/desktopActions.cjs: an accessibility insert whose caret the helper could not place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTES, rig, field } from './support/desktop-kit.ts';

test('type: written with the cursor left elsewhere is not confirmed, says so, and is not typed again', async () => {
  const r = rig();
  await r.ready([NOTES]);
  const { f, put } = field(r, 'Hello ');
  r.helper.insertText = async (t: string) => (put(t), { ok: true, caret: false });
  const unplaced = await r.json('desktop_type', { text: 'world' });
  assert.deepEqual([unplaced.method, unplaced.effect], ['ax', 'unverifiable']);
  assert.match(unplaced.reason, /cursor could not be placed/);
  assert.equal(r.callsOf('type').length, 0);
  assert.equal(f.value, 'Hello world');
});
