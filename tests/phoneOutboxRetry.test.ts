// The phone's send queue sends a message whose answer was lost again by itself under its id, at most three times per flush, and takes nothing in twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox, restoreItems, sendLost, MAX_TRIES, isUnconfirmed, UNSURE, type QueuedSend } from '../mobile/src/outbox';

// through a variable: a path tsc follows would bring the phone's global types into the Node project
const storePath = '../mobile/src/outboxStore';
const { createOutboxStore } = await import(storePath);

const LATE = 'This message took too long to prepare, so it was not sent.';

function rig(o: { idempotent?: boolean; ready?: () => Promise<boolean>; send: (item: QueuedSend, n: number) => Promise<unknown> | void }) {
  let items: QueuedSend[] = [];
  let up = true;
  let calls = 0;
  const sent: QueuedSend[] = [];
  const box = createOutbox({
    // the computer `q` is never there
    online: (pair) => up && pair !== 'q',
    ready: o.ready ?? (async () => true),
    idempotent: () => o.idempotent ?? true,
    lost: sendLost,
    newId: () => `send-id-${++calls}`,
    now: () => 1,
    onChange: (rows) => {
      items = rows;
    },
    send: async (item) => {
      sent.push(item);
      return o.send(item, sent.length);
    },
  });
  const settle = async () => {
    for (let n = 0; n < 40; n++) await new Promise((r) => setImmediate(r));
  };
  return {
    box,
    sent,
    settle,
    items: () => items,
    away: () => {
      up = false;
    },
    back: () => {
      up = true;
    },
    add: (text = 'one') => box.add({ pairId: 'p', chatId: 'c', text, attachments: [] }),
  };
}

test('a send whose answer was lost goes again by itself under the same id and then leaves the queue', async () => {
  const r = rig({
    send: async (_item, n) => {
      if (n === 1) throw new Error('Connection closed');
    },
  });
  const id = r.add();
  await r.settle();
  assert.equal(r.sent.length, 2);
  assert.deepEqual([r.sent[0].id, r.sent[1].id], [id, id]);
  assert.deepEqual(r.items(), []);
});

test('a message that gets no answer from a computer that is there goes three times, then the person is told and decides', async () => {
  const r = rig({
    send: async () => {
      throw new Error('Request timed out');
    },
  });
  const id = r.add();
  await r.settle();
  assert.equal(MAX_TRIES, 3);
  assert.equal(r.sent.length, 3);
  assert.equal(new Set(r.sent.map((s) => s.id)).size, 1);
  assert.equal(r.items()[0].status, 'failed');
  assert.equal(r.items()[0].error, UNSURE);
  assert.equal(isUnconfirmed(r.items()[0]), true);
  assert.equal(r.box.retry(id), true);
  await r.settle();
  assert.equal(r.sent.length, 6, 'sending it again starts the count again');
  assert.equal(r.sent[5].id, id);
});

test('a message nobody could confirm goes again by itself, under its id, when the computer is heard again; the person need not look', async () => {
  let deaf = true;
  const r = rig({
    send: async () => {
      if (deaf) throw new Error('Request timed out');
    },
  });
  const id = r.add();
  await r.settle();
  assert.equal(isUnconfirmed(r.items()[0]), true);
  await r.box.flush('another');
  assert.equal(r.sent.length, 3, 'another computer coming back says nothing about this one');
  deaf = false;
  await r.box.flush('p');
  assert.deepEqual([r.sent.length, r.sent[3].id, r.sent[3].uncertain, r.items()], [4, id, true, []]);
});

test('a send that was broken off may have arrived: it is not confirmed, and the return asks again without touching what waits for another computer', async () => {
  const r = rig({
    send: async (_item, n) => {
      if (n === 1) throw Object.assign(new Error('stopped'), { name: 'AbortError' });
    },
  });
  const id = r.add();
  await r.settle();
  assert.deepEqual([r.sent.length, r.items()[0].error, isUnconfirmed(r.items()[0])], [1, UNSURE, true]);
  r.away();
  const other = r.box.add({ pairId: 'q', chatId: 'c', text: 'for the other', attachments: [] });
  r.back();
  await r.box.flush('p');
  assert.deepEqual(
    r.sent.map((item) => item.id),
    [id, id],
  );
  assert.deepEqual(
    r.items().map((item) => [item.id, item.status]),
    [[other, 'queued']],
  );
});

test('what a person does to one message leaves another nobody could confirm to them: only the return of the computer settles that', async () => {
  let deaf = true;
  const r = rig({
    send: (item) => {
      if (deaf && item.chatId === 'c') throw new Error('Request timed out');
    },
  });
  r.box.add({ pairId: 'p', chatId: 'c', text: 'first', attachments: [] });
  await r.settle();
  const [lost] = r.items();
  assert.deepEqual([lost.status, isUnconfirmed(lost)], ['failed', true]);
  deaf = false;
  const tries = r.sent.length;
  r.box.add({ pairId: 'p', chatId: 'other', text: 'second', attachments: [] });
  await r.settle();
  assert.deepEqual([r.items().map((i) => i.text), r.sent.length], [['first'], tries + 1], 'a message for another chat');
  // a computer that is back settles its own messages, not those of another one
  await r.box.flush('q');
  assert.equal(r.items()[0].status, 'failed');
  await r.box.flush('p');
  assert.deepEqual(r.items(), []);
  assert.equal(r.sent.at(-1)!.id, lost.id);
});

test('what only the person can decide is left alone by a return: a refusal, a message for an older computer, one from before the app closed', async () => {
  const refused = rig({
    send: async () => {
      throw new Error('The harness did not accept the message.');
    },
  });
  refused.add();
  await refused.settle();
  await refused.box.flush('p');
  assert.deepEqual([refused.sent.length, refused.items()[0].status], [1, 'failed']);
  const older = rig({
    idempotent: false,
    send: async () => {
      throw new Error('Connection closed');
    },
  });
  older.add();
  await older.settle();
  await older.box.flush('p');
  assert.deepEqual([older.sent.length, older.items()[0].error], [1, UNSURE]);
  const kept = rig({ send: async () => {} });
  kept.box.restore([
    { id: 'send-id-old', pairId: 'p', chatId: 'c', text: 'x', attachments: [], at: 1, status: 'failed', error: UNSURE, restored: true },
  ]);
  await kept.box.flush('p');
  assert.deepEqual([kept.sent.length, kept.items()[0].status], [0, 'failed']);
});

test('a message whose answer was lost while the computer went away waits for its return and goes then', async () => {
  const r = rig({
    send: async (_item, n) => {
      if (n === 1) {
        r.away();
        throw new Error('relay acknowledgement timed out');
      }
    },
  });
  r.add();
  await r.settle();
  assert.equal(r.sent.length, 1);
  assert.equal(r.items()[0].status, 'queued');
  assert.equal(r.items()[0].uncertain, true);
  r.back();
  await r.box.flush('p');
  assert.equal(r.sent.length, 2);
  assert.equal(r.sent[0].id, r.sent[1].id);
  assert.deepEqual(r.items(), []);
});

test('a computer that cannot recognise a repeat is never sent a message that may have arrived', async () => {
  for (const reason of ['Connection closed', 'Request timed out', 'relay disconnected']) {
    const r = rig({
      idempotent: false,
      send: async () => {
        throw new Error(reason);
      },
    });
    r.add();
    await r.settle();
    assert.equal(r.sent.length, 1, reason);
    assert.equal(r.items()[0].status, 'failed', reason);
    assert.equal(r.items()[0].error, UNSURE, reason);
    assert.equal(r.items()[0].uncertain, true, reason);
  }
});

test('a message the computer says took too long to prepare goes again with a new deadline', async () => {
  const r = rig({
    send: async (_item, n) => {
      if (n === 1) throw new Error(LATE);
    },
  });
  const id = r.add();
  await r.settle();
  assert.equal(r.sent.length, 2);
  assert.deepEqual([r.sent[0].id, r.sent[1].id], [id, id]);
  assert.deepEqual(r.items(), [], 'delivered, never shown as failed');
});

test('a message the computer keeps saying took too long is refused after three tries, with its words', async () => {
  const r = rig({
    send: async () => {
      throw new Error(LATE);
    },
  });
  const id = r.add();
  await r.settle();
  assert.equal(r.sent.length, 3);
  assert.equal(r.items()[0].status, 'failed');
  assert.equal(r.items()[0].error, LATE);
  assert.equal(r.items()[0].uncertain, undefined, 'it was not taken, so it is not uncertain');
  assert.equal(r.box.retry(id), true, 'the person may send it again');
});

test('a message refused as too late while the computer is away waits for its return instead of failing', async () => {
  const r = rig({
    send: async (_item, n) => {
      if (n === 1) {
        r.away();
        throw new Error(LATE);
      }
    },
  });
  r.add();
  await r.settle();
  assert.equal(r.sent.length, 1);
  assert.equal(r.items()[0].status, 'queued');
  assert.equal(r.items()[0].error, null);
  r.back();
  await r.box.flush('p');
  assert.equal(r.sent.length, 2);
  assert.deepEqual(r.items(), []);
});

test('a connection lost before the computer could say what it can do is tried three times, then the person is told', async () => {
  let probes = 0;
  const r = rig({
    ready: async () => {
      if (++probes <= 3) throw new Error('Connection closed');
      return true;
    },
    send: async () => {},
  });
  const id = r.add();
  await r.settle();
  assert.equal(probes, 3);
  assert.equal(r.sent.length, 0, 'nothing is sent blind');
  assert.equal(r.items()[0].status, 'failed');
  assert.equal(r.items()[0].error, 'The computer did not answer.');
  assert.equal(r.box.retry(id), true);
  await r.settle();
  assert.equal(r.sent.length, 1);
  assert.deepEqual(r.items(), []);
});

test('a message that may already be at the computer stays unconfirmed when the computer then stops saying what it can do', async () => {
  let probes = 0;
  const r = rig({
    ready: async () => {
      if (++probes > 1) throw new Error('Connection closed');
      return true;
    },
    send: async () => {
      throw new Error('Connection closed');
    },
  });
  r.add();
  await r.settle();
  assert.equal(r.sent.length, 1);
  assert.equal(r.items()[0].status, 'failed');
  assert.equal(r.items()[0].error, UNSURE);
  assert.equal(isUnconfirmed(r.items()[0]), true);
});

test('a connection lost before the computer could say what it can do while it is away waits without trying again', async () => {
  let probes = 0;
  const r = rig({
    ready: async () => {
      probes++;
      r.away();
      throw new Error('Connection closed');
    },
    send: async () => {},
  });
  r.add();
  await r.settle();
  assert.equal(probes, 1);
  assert.equal(r.items()[0].status, 'queued');
  assert.equal(r.sent.length, 0);
});

test('what was kept on disk is not taken in twice', () => {
  const r = rig({ send: async () => {} });
  r.away();
  const id = r.add('typed now');
  const saved = restoreItems(
    [
      { id, pairId: 'p', chatId: 'c', text: 'typed now', at: 1, status: 'queued' },
      { id: 'old-message-1', pairId: 'p', chatId: 'c', text: 'typed before', at: 1, status: 'queued' },
    ],
    { now: 2, pairs: new Set(['p']) },
  );
  r.box.restore(saved);
  assert.deepEqual(
    r.items().map((item) => item.id),
    ['old-message-1', id],
    'the earlier message goes first and the one already queued stays once',
  );
  assert.equal(r.items()[1].text, 'typed now');
  r.box.restore(saved);
  assert.equal(r.items().length, 2);
});

test('the store says when what was kept is back in the queue', async () => {
  const restoredInto: QueuedSend[][] = [];
  const make = (getOutbox: () => Promise<unknown>) =>
    createOutboxStore({
      vault: () => ({ setOutbox: async () => {}, getOutbox: getOutbox as never }),
      user: () => 'u',
      pairIds: () => ['p'],
      items: () => [],
      restore: (items) => restoredInto.push(items),
      clear: () => {},
    });
  const store = make(async () => ({ user: 'u', items: [{ id: 'kept-message-1', pairId: 'p', chatId: 'c', text: 'x', at: Date.now() }] }));
  assert.equal(store.restored(), false);
  await store.restore('u');
  assert.equal(store.restored(), true);
  assert.equal(restoredInto[0].length, 1);
  const unreadable = make(async () => {
    throw new Error('vault locked');
  });
  assert.equal(unreadable.restored(), false);
  await unreadable.restore('u');
  assert.equal(unreadable.restored(), true, 'a vault that cannot say starts the queue empty');
  assert.deepEqual(restoredInto[1], []);
  const fresh = make(async () => null);
  fresh.markRestored();
  assert.equal(fresh.restored(), true);
});
