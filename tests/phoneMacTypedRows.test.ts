// A message typed on the Mac reaches the phone's chat as a user row (#5115).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayRows, keyedRows, snapshot, update } from '../mobile/src/presentation/thread';

const base = () =>
  snapshot({
    rev: 1,
    session: { turn: 'idle' },
    itemsShape: 'rows',
    items: [
      { role: 'user', text: 'hello from the phone' },
      { role: 'assistant', text: 'hi' },
    ],
    feedSeq: 0,
  });

test('a Mac-typed message that starts a turn shows as a user row', () => {
  let t = update(base(), { ev: 'turn.state', feedSeq: 1, status: 'inProgress', turnId: 't2', started: true });
  t = update(t, {
    ev: 'items.append',
    feedSeq: 2,
    items: [{ type: 'userMessage', id: 'u-1', clientId: 'mac-1', content: [{ type: 'text', text: 'typed on the Mac' }] }],
  });
  const rows = keyedRows(displayRows(t));
  assert.deepEqual(
    rows.map((r) => [r.role, r.text]),
    [
      ['user', 'hello from the phone'],
      ['assistant', 'hi'],
      ['liveUser', 'typed on the Mac'],
    ],
  );
});

test('a Mac-typed message steered into a running turn shows too', () => {
  let t = update(base(), { ev: 'turn.state', feedSeq: 1, status: 'inProgress', turnId: 't2', started: true });
  t = update(t, { ev: 'items.append', feedSeq: 2, items: [{ type: 'agentMessage', id: 'a1', text: 'working' }] });
  t = update(t, {
    ev: 'items.append',
    feedSeq: 3,
    items: [{ type: 'userMessage', id: 'mac-2', clientId: 'mac-2', content: [{ type: 'text', text: 'steer from Mac' }] }],
  });
  const rows = displayRows(t);
  const steered = rows.findIndex((r) => r.text === 'steer from Mac');
  assert.ok(steered >= 0, 'the steered message is shown');
  assert.equal(rows[steered]?.role, 'liveUser', 'as a message of yours, not a step or a note');
  assert.deepEqual(
    rows.slice(0, 2).map((r) => [r.role, r.text]),
    [
      ['user', 'hello from the phone'],
      ['assistant', 'hi'],
    ],
    'after the saved rows',
  );
  assert.ok(steered >= 2);
});
