// The dev host's list of chats as a phone asks for it: the chats that wait come first, as the Mac lists them (electron/app/chromePanelRecent.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeApp } from '../scripts/mobile-dev-host/fakeApp.mjs';

test('asked for the chats that wait first, a page starts with them, as the Mac’s does; a search keeps the order of time', async () => {
  const { ops } = createFakeApp({ repo: '/repo', now: () => 9_000_000, sleep: async () => undefined, status: async () => '' }) as any;
  const ids = async (...args: any[]) => (await (ops.recent as any)(...args)).map((c: any) => c.id);
  const all = await ids(50);
  const parentOf = new Map((await ops.recent(50)).map((c: any) => [c.id, c.parentId]));
  const asks = all.filter((id: string) => ops.turn(id) === 'awaitingUser');
  const waits = all.filter((id: string) => asks.includes(id) || asks.some((ask: string) => parentOf.get(ask) === id));
  assert.ok(waits.length > asks.length, 'one that waits was started from a chat that does not');
  assert.ok(waits.length > 0 && all.indexOf(waits.at(-1)) >= waits.length, 'one that waits is not among the first');
  const how = { waitingFirst: true };
  assert.deepEqual(await ids(50, false, 0, '', how), [...waits, ...all.filter((id: string) => !waits.includes(id))]);
  assert.deepEqual(await ids(50, false, 0, 'the', how), await ids(50, false, 0, 'the'));
});
