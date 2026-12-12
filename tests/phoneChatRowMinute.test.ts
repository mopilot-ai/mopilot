// The once-a-minute tick draws only the rows whose words it changes (#6332 P6): an age label or a state that reads the same at both times is not drawn again.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const rowPath = '../mobile/src/components/ChatRow';
const logPath = '../mobile/src/perfLog';
const { ChatRow } = await import(rowPath);
const { perf } = await import(logPath);

afterEach(() => perf.end());

const HOUR = 3_600_000;
const NOW = 1_700_000_000_000;

test('A: a tick redraws a row only when its age or its state reads differently', async () => {
  const chat = { id: 'c', title: 'Build', state: 'idle', at: NOW - 3 * HOUR };
  const root = createRoot(document.createElement('div'));
  const open = () => {};
  const draw = async (now: number | undefined, offline?: boolean) => {
    perf.start();
    await act(async () => root.render(createElement(ChatRow, { chat, open, now, offline })));
    const count = perf.report().renders.ChatRow ?? 0;
    perf.end();
    return count;
  };
  assert.equal(await draw(NOW), 1);
  assert.equal(await draw(NOW), 0, 'the same time');
  assert.equal(await draw(NOW + 60_000), 0, 'still "3h"');
  assert.equal(await draw(NOW + HOUR), 1, 'now "4h"');
  // a row given no time reads the clock for the side that has none
  await draw(NOW, true);
  assert.equal(await draw(undefined, true), 1, 'years later by the clock');
  assert.equal(await draw(Date.now(), true), 0, 'the clock and the time given read the same');
  await act(async () => root.unmount());
});
