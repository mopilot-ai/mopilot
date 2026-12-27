// The short answer to a phone that reads an open chat again while nothing changed in it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, settle } from './support/remote-kit.ts';

const ok = (r: any) => (assert.equal(r.ok, true, JSON.stringify(r.error)), r.result);

test('a phone that names the snapshot it still shows hears that nothing changed, and is followed as before', async () => {
  const r = rig();
  const p = r.phone('p1');
  const first = ok(await p.ask('chat.follow', { chatId: 'c1', items: 10 }));
  assert.match(first.mark, /^[\w-]{16}$/);
  const same = ok(await p.ask('chat.follow', { chatId: 'c1', items: 10, have: first.mark }));
  assert.deepEqual(same, { chatId: 'c1', unchanged: true });
  // the short answer follows the chat too: the next change reaches the phone
  r.state.patch('c1', { plan: true });
  await settle();
  assert.deepEqual(p.events('session.patch').at(-1).patch, { plan: true });
  // the chat has changed since, so the same name gets every row and a new mark
  const next = ok(await p.ask('chat.follow', { chatId: 'c1', items: 10, have: first.mark }));
  assert.equal(next.session.plan, true);
  assert.ok(next.mark && next.mark !== first.mark);
  // a name no snapshot has, and something that is no name, get the rows as well
  for (const have of ['x'.repeat(64), 'x'.repeat(65), 7]) {
    const full = ok(await p.ask('chat.follow', { chatId: 'c1', items: 10, have }));
    assert.equal(full.mark, next.mark);
    assert.deepEqual(full.items, next.items);
  }
});
