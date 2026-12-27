// The phone runtime while it catches up with a computer far ahead: it shows it, and when the walk is done the screens read again in place; a walk that failed or belongs to an old connection changes nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const phase = (p: string, pair = 'p_first') => rig.session(pair).options.onCatchUp(p);

test('the walk is shown, and when it is done the screens read again while the computer stays online', async () => {
  rig.reset();
  const runtime = await rig.online();
  const before = runtime.snapshot();
  phase('start');
  assert.equal(runtime.snapshot().catchingUp, true);
  assert.equal(runtime.snapshot().phase, 'online', 'still connected while it walks');
  phase('done');
  const after = runtime.snapshot();
  assert.equal(after.catchingUp, false);
  assert.deepEqual([after.phase, after.generation, after.error ?? null], ['online', before.generation, null], 'nothing is shown of it');
  assert.equal(after.relinks, (before.relinks ?? 0) + 1);
  assert.equal(rig.state.sockets, 1, 'and no socket is opened for it');
  runtime.disconnect();
});

test('a walk that failed only stops showing; one for another computer or an old connection is ignored', async () => {
  rig.reset();
  const runtime = await rig.online();
  const before = runtime.snapshot();
  phase('start');
  phase('failed');
  assert.equal(runtime.snapshot().catchingUp, false);
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().relinks], ['online', before.relinks]);
  phase('start', 'p_second');
  assert.notEqual(runtime.snapshot().catchingUp, true, 'a computer that is not the selected one does not show');
  phase('done', 'p_second');
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().relinks], ['online', before.relinks]);
  runtime.disconnect();
});

test('a teardown during the walk clears the flag, and the walk of the connection that is gone ends without reading anything again', async () => {
  for (const end of ['failed', 'done']) {
    rig.reset();
    const runtime = await rig.online();
    const handler = rig.session('p_first').options.onCatchUp;
    handler('start');
    assert.equal(runtime.snapshot().catchingUp, true);
    runtime.disconnect();
    const gone = runtime.snapshot();
    assert.equal(gone.catchingUp, false, 'the teardown itself clears it');
    handler(end);
    assert.equal(runtime.snapshot().catchingUp, false, end);
    assert.equal(runtime.snapshot().relinks, gone.relinks, `${end}: nothing is read again for a connection that is gone`);
    assert.equal(runtime.snapshot().phase, 'offline');
  }
});
