// A message kept from before a restart waits for review without holding up what the user queues after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, selectSegment } from './support/controller/fixture.ts';
const require = createRequire(import.meta.url);
const { RESTORED } = require('../electron/session/queueJournal.cjs');

const row = (id: string, extra: any = {}) => ({ id, text: id, attachments: [], opts: {}, origin: null, queuedAt: 0, ...extra });

test('drain sends the next ready message past restored held ones, which stay queued for review', () => {
  const c = setup();
  selectSegment(c.c, c.chats, 'chat', [['acp:fake', 'native']]);
  c.state.patch('chat', { queue: [row('kept', { waitingFor: RESTORED }), row('typed after restart')] });
  c.c.drain('chat');
  assert.equal(c.execs.length, 1, 'the message typed after the restart goes');
  assert.deepEqual(
    c.s('chat').queue.map((q: any) => [q.id, q.waitingFor]),
    [['kept', RESTORED]],
  );
  // with only held rows left, nothing goes until the user sends or removes one
  c.c.drain('chat');
  assert.equal(c.execs.length, 1);
});
