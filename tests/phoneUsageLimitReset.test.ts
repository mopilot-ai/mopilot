// A chat that stopped on a usage limit says when it resets, when the Mac's snapshot names a time (#4205).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const blocksPath = '../mobile/src/components/TranscriptBlocks';
const threadPath = '../mobile/src/presentation/thread';
const { RowBlock } = await import(blocksPath);
const { snapshot, displayRows } = await import(threadPath);

const limited = (extra: object = {}) =>
  snapshot({
    rev: 1,
    feedSeq: 1,
    session: { turn: 'failed' },
    itemsShape: 'rows',
    items: [
      { role: 'user', text: 'go' },
      { role: 'note', limit: true, text: 'Usage limit reached.' },
    ],
    ...extra,
  });

test('the snapshot hands the reset time to the limit note the chat ends on, and to no other row', () => {
  const at = Date.now() + 3 * 3_600_000;
  const rows = displayRows(limited({ limit: { window: 'five_hour', resetsAt: at } }));
  assert.equal(rows.at(-1)?.resetsAt, at);
  assert.equal(rows[0]?.resetsAt, undefined);
  assert.equal(displayRows(limited()).at(-1)?.resetsAt, undefined, 'no time from a Mac that names none');
  assert.equal(displayRows(limited({ limit: { resetsAt: 'soon' } })).at(-1)?.resetsAt, undefined, 'only a number is a time');
  const plain = displayRows(
    snapshot({ rev: 1, feedSeq: 1, session: {}, itemsShape: 'rows', items: [{ role: 'assistant', text: 'hi' }], limit: { resetsAt: at } }),
  );
  assert.equal(plain.at(-1)?.resetsAt, undefined, 'a chat that does not end on a limit note shows none');
});

test('the limit note is the same object on the next commit, and a new one only when the time changes', () => {
  const at = Date.now() + 3 * 3_600_000;
  const thread = limited({ limit: { resetsAt: at } });
  const first = displayRows(thread).at(-1);
  assert.equal(displayRows({ ...thread, rev: 2 }).at(-1), first, 'an unchanged saved row is not copied again');
  const later = displayRows({ ...thread, limitResetsAt: at + 60_000 }).at(-1);
  assert.notEqual(later, first);
  assert.equal(later?.resetsAt, at + 60_000);
});

test('the limit card names when it resets while that is ahead, else the way on, at one height', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    const draw = async (resetsAt?: number) => {
      await act(async () =>
        root.render(
          createElement(RowBlock, {
            row: { role: 'limit', text: 'x', key: 'l', ...(resetsAt ? { resetsAt } : {}) },
            fade: false,
            hold: false,
            still: true,
            reportsTop: false,
            streaming: false,
          }),
        ),
      );
      return host.querySelector('[role="alert"]')?.textContent ?? '';
    };
    assert.match(await draw(Date.now() + 2 * 3_600_000 + 30_000), /^Usage limit reachedResets at \d{1,2}:\d\d\s*(AM|PM)?\.$/);
    assert.match(
      await draw(Date.now() + 50 * 3_600_000),
      /^Usage limit reachedResets at \w{3},? \d{1,2}:\d\d/,
      'with the day beyond a day',
    );
    const on = 'Usage limit reachedAnother agent can continue this chat.';
    assert.equal(await draw(Date.now() - 1000), on, 'a reset that has passed is not shown');
    assert.equal(await draw(), on);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
