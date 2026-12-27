// MoMo's gate from before the app draws (src/lib/momoAccess.ts, #6691): what main said by then is in the first frame, and every change is heard from the first question on, also while the app's code loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { render } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';

let push: (allowed: boolean) => void = () => assert.fail('nobody listens');
let reads = 0;
installNativeStub({ momo: { access: async () => (reads++, true), onAccess: (cb: typeof push) => ((push = cb), () => {}) } });
const { followMomoAccess } = await import('../src/lib/momoAccess.ts');
const { momoAllowedNow, useMomoAccess } = await import('../src/lib/momo.ts');

const frames: string[] = [];
function Row() {
  const { allowed, known } = useMomoAccess();
  frames.push(`${known ? 'known' : 'unknown'} ${allowed ? 'row' : 'none'}`);
  return allowed ? h('button', null, 'MoMo') : null;
}

test('an invitation withdrawn while the app loads draws nothing; one given again draws the row, in the first frame of a window opened then', async () => {
  // what the light entry does before it loads the app
  await followMomoAccess();
  assert.equal(momoAllowedNow(), true);
  push(false);
  const { host, unmount } = await render(h(Row));
  assert.deepEqual(frames, ['known none'], 'the early yes is not drawn, not for one frame');
  await act(async () => push(true));
  assert.equal(host.textContent, 'MoMo');
  await unmount();
  frames.length = 0;
  const again = await render(h(Row));
  assert.deepEqual(frames, ['known row']);
  await again.unmount();
  assert.equal(reads, 1, 'asked once');
});
