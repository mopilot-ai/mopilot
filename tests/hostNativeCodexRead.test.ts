// A page of a Codex thread started outside MoPilot (#5576, Phase 4, slice 5, `host.native.read`): asked of the Host's own app-server only while it runs (never started for a read), oldest first with whole items, made into what a Host Codex chat shows, paged by whole turns with Codex's own cursor, a page over its caps asked again for the turns that fit and a single turn over them cut and counted. A fake app-server answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexRead } from '../host/src/native/codexRead.mjs';
import { codexNativeSessionsFor, nativeRequestOf, NOT_STARTED_WORDS } from '../host/src/codexNativeList.mjs';

const ID = '019a0000-0000-7000-8000-000000000001';
const turn = (n: number, over: Record<string, unknown> = {}) => ({
  id: `turn-${n}`,
  status: 'completed',
  error: null,
  items: [
    { type: 'userMessage', id: `u${n}`, content: [{ type: 'text', text: `q${n}` }] },
    { type: 'reasoning', id: `r${n}`, summary: ['thinking'] },
    { type: 'commandExecution', id: `c${n}`, command: `ls ${n}`, status: 'completed', aggregatedOutput: 'x', exitCode: 0 },
    { type: 'agentMessage', id: `a${n}`, text: `a${n}` },
  ],
  ...over,
});
/** A fake app-server holding `turns`, cursors being the index of the next turn. */
function server(turns: any[]) {
  const calls: any[] = [];
  return {
    calls,
    request: async (method: string, p: any) => {
      calls.push({ method, ...p });
      assert.equal(method, 'thread/turns/list');
      const from = p.cursor ? Number(p.cursor.slice(1)) : 0;
      const data = turns.slice(from, from + p.limit);
      return { data, nextCursor: from + p.limit < turns.length ? `@${from + p.limit}` : null, backwardsCursor: null };
    },
  };
}

test('a thread reads as a chat: the prompt, its tool lines and the answer, each turn told how it ended', async () => {
  const s = server([
    turn(1),
    turn(2, { status: 'failed', error: { message: 'usage limit' } }),
    turn(3, {
      status: 'inProgress',
      items: [
        {
          type: 'userMessage',
          id: 'u3',
          content: [
            { type: 'text', text: 'see' },
            { type: 'localImage', path: '/p.png' },
            { type: 'mention', name: 'x' },
          ],
        },
      ],
    }),
  ]);
  const page = await codexRead(s.request)(ID);
  assert.deepEqual(s.calls[0], { method: 'thread/turns/list', threadId: ID, limit: 10, sortDirection: 'asc', itemsView: 'full' });
  assert.deepEqual(
    page.items.map((x: any) => (x.t === 'event' ? `tool ${x.event.update.title}` : `${x.t} ${x.turnId} ${x.text}`)),
    ['user turn-1 q1', 'tool ls 1', 'assistant turn-1 a1', 'user turn-2 q2', 'tool ls 2', 'assistant turn-2 a2', 'user turn-3 see'],
  );
  assert.equal(page.items[2].stopReason, 'end_turn');
  assert.equal(page.items[5].stopReason, 'error');
  assert.equal(page.items[5].error, 'usage limit');
  assert.deepEqual(page.items[6].attachments, [{ type: 'image' }], 'a picture is counted, not carried');
  assert.equal(page.next, undefined);
  const interrupted = await codexRead(server([turn(1, { status: 'interrupted' })]).request)(ID);
  assert.equal(interrupted.items.at(-1).stopReason, 'cancelled');
  // a turn with nothing in it, or no id, still reads
  assert.deepEqual((await codexRead(server([{ status: 'completed' }]).request)(ID)).items[0].t, 'assistant');
  assert.deepEqual(await codexRead(async () => ({}))(ID), { items: [] }, 'an answer with no turns is an empty page');
});

test('pages go by whole turns with the thread’s own cursor; turns that do not fit are asked again, so the next page starts right after', async () => {
  const turns = Array.from({ length: 25 }, (_, i) => turn(i));
  const s = server(turns);
  const read = codexRead(s.request);
  const first = await read(ID);
  assert.equal(first.items.length, 30, 'ten turns of three items');
  assert.equal(first.next, 'k@10');
  const second = await read(ID, { cursor: first.next });
  assert.equal(s.calls.at(-1).cursor, '@10');
  assert.equal(second.items[0].text, 'q10');
  // seven items fit two whole turns: the app-server is asked again for those two
  const small = server(turns);
  const page = await codexRead(small.request)(ID, { limit: 7 });
  assert.deepEqual(
    small.calls.map((c) => c.limit),
    [7, 2],
  );
  assert.equal(page.items.length, 6);
  assert.equal(page.next, 'k@2');
  // by bytes the same
  const bytes = server(turns);
  const byBytes = await codexRead(bytes.request)(ID, { maxBytes: 1500 });
  assert.ok(bytes.calls.length === 2 && byBytes.items.length % 3 === 0 && byBytes.items.length < 30);
  // an app-server cursor that is not one a client could send back ends the paging rather than breaking it
  assert.equal((await codexRead(async () => ({ data: [turn(1)], nextCursor: 'bad cursor\n' }))(ID)).next, undefined);
});

test('one turn over the caps alone is cut, and the page says how many items it left out', async () => {
  const many = turn(1, {
    items: [
      { type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'go' }] },
      ...Array.from({ length: 8 }, (_, i) => ({
        type: 'commandExecution',
        id: `c${i}`,
        command: `cmd ${i}`,
        status: 'completed',
        aggregatedOutput: 'o'.repeat(3000),
      })),
    ],
  });
  const s = server([many, turn(2)]);
  const page = await codexRead(s.request)(ID, { limit: 4 });
  assert.deepEqual(
    s.calls.map((c) => c.limit),
    [4, 1],
  );
  assert.equal(page.items.length, 4);
  assert.equal(page.cut, 6, 'eight tools and the answer item ended');
  assert.equal(page.next, 'k@1');
  const byBytes = await codexRead(server([many]).request)(ID, { maxBytes: 8000 });
  assert.ok((byBytes.cut ?? 0) > 0 && Buffer.byteLength(JSON.stringify(byBytes.items)) <= 8000);
});

test('a cursor this thread never gave is refused; a thread the app-server does not know is gone; Codex not running stays not started', async () => {
  const s = server([turn(1)]);
  for (const cursor of ['@1', 'k', 'k a', `k${'x'.repeat(901)}`])
    await assert.rejects(codexRead(s.request)(ID, { cursor }), { code: 'bad_cursor' }, cursor);
  await assert.rejects(
    codexRead(async () => {
      throw new Error('thread not found: 019a');
    })(ID),
    { reason: 'gone' },
  );
  await assert.rejects(
    codexRead(async () => {
      throw new Error('socket closed');
    })(ID),
    /socket closed/,
  );
  // the family's request refuses while the app-server is not up, and nothing starts it
  const down = nativeRequestOf({ proc: null }, { readyAt: 0, request: async () => assert.fail('never asked') });
  await assert.rejects(codexRead(down)(ID), { reason: 'not_started', words: NOT_STARTED_WORDS, action: 'start_codex_chat' });
  // the Host's capability reads through the family once the sessions built it, and refuses before
  let family: any = null;
  const cap = codexNativeSessionsFor(() => family);
  await assert.rejects(cap.read(ID), { reason: 'not_started' });
  family = { nativeRequest: server([turn(7)]).request };
  assert.equal((await cap.read(ID)).items[0].text, 'q7');
  assert.equal(typeof cap.list, 'function');
});

test('a message with no content, a refusal with no words and a second answer with no turns still read', async () => {
  const empty = await codexRead(server([turn(1, { items: [{ type: 'userMessage', id: 'u' }] })]).request)(ID);
  assert.equal(empty.items[0].text, '');
  await assert.rejects(codexRead(() => Promise.reject(null))(ID), (e: unknown) => e === null);
  let calls = 0;
  const shrinking = async () => (++calls === 1 ? { data: [turn(1), turn(2)], nextCursor: '@2' } : {});
  const page = await codexRead(shrinking)(ID, { limit: 3 });
  assert.equal(calls, 2);
  assert.deepEqual(page, { items: [] }, 'the thread changed between the two asks: what the second said is the page');
});
