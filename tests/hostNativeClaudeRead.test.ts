// A page of a Claude Code session started outside MoPilot (#5576, Phase 4, slice 5, `host.native.read`): a transcript's lines made into the items a Host chat shows (prompt, answer text, tool calls with their results), paged oldest first by byte place without losing or repeating an item, within its item and byte caps; torn, malformed, sub-agent and over-long lines skipped; a transcript gone is `gone`. Temp fixtures only.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { claudeRead } from '../host/src/native/claudeRead.mjs';
import { ITEM_TEXT_MAX } from '../host/src/native/nativeItems.mjs';

const require = createRequire(import.meta.url);
const { transcriptLines } = require('../electron/harness/claude/nativeLines.cjs');

let root: string;
let file: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'native-read-')));
  file = path.join(root, 's.jsonl');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const ID = 'sess';
/** A capability over the fixture file, as the adapter's `lines` is. */
const cap = (o: object = {}) => ({
  lines: (id: string, p: any) => {
    assert.equal(id, ID);
    return transcriptLines(file, { ...p, ...o });
  },
});
const write = (...entries: (object | string)[]) =>
  fs.writeFileSync(file, entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n') + '\n');
const user = (content: any, over: object = {}) => ({ type: 'user', message: { role: 'user', content }, cwd: '/w', ...over });
const say = (text: string, id = 'm1') => ({ type: 'assistant', message: { id, content: [{ type: 'text', text }] } });
const tool = (id: string, command: string) => ({
  type: 'assistant',
  message: { id: 'mt', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] },
});
const result = (id: string, out: string, isError = false) =>
  user([{ type: 'tool_result', tool_use_id: id, content: out, ...(isError ? { is_error: true } : {}) }]);
/** Every page from the start, with the cursors that led to each. */
async function pages(read: any, o: object = {}) {
  const out: any[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 50; i++) {
    const page = await read(ID, { ...o, ...(cursor ? { cursor } : {}) });
    out.push(page);
    if (!page.next) return out;
    cursor = page.next;
  }
  throw new Error('no end');
}
const shape = (items: any[]) =>
  items.map((x) => (x.t === 'event' ? `tool ${x.event.turnId} ${x.event.update.status}` : `${x.t} ${x.turnId} ${x.text}`));

test('a session reads as a chat: each prompt a turn, the answer text joined, a tool call one line closed by its result', async () => {
  write(
    { type: 'summary', summary: 'old' },
    user('first question'),
    say('Let me look. '),
    tool('tu1', 'ls'),
    result('tu1', 'a\nb'),
    say('Two files.', 'm2'),
    user('<command-name>/model</command-name><command-args>opus</command-args>'),
    user([
      { type: 'text', text: 'see this' },
      { type: 'image', source: { data: 'AAAA' } },
      { type: 'text', text: '<system-reminder>x</system-reminder>' },
    ]),
    tool('tu2', 'false'),
    result('tu2', 'boom', true),
  );
  const page = await claudeRead(cap())(ID);
  assert.equal(page.next, undefined, 'the whole session fits one page');
  const [u1] = page.items;
  const t1 = u1.turnId;
  const t2 = page.items[3].turnId;
  const t3 = page.items[4].turnId;
  assert.deepEqual(shape(page.items), [
    `user ${t1} first question`,
    `assistant ${t1} Let me look. Two files.`,
    `tool ${t1} completed`,
    // a slash command is its own turn, named by the command; with no answer there is nothing to say it ended
    `user ${t2} /model`,
    // the CLI's own notes are not the person's words
    `user ${t3} see this`,
    `tool ${t3} failed`,
  ]);
  assert.equal(page.items[1].stopReason, 'end_turn', 'a turn the next prompt ends is told ended');
  assert.equal(page.items[2].event.update.rawInput.command, 'ls');
  assert.equal(page.items[2].event.update.rawOutput.output, 'a\nb');
  assert.deepEqual(page.items[4].attachments, [{ type: 'image' }], 'a picture is counted, not carried');
  assert.equal(page.items.at(-1).event.update.status, 'failed');
  assert.equal(new Set(page.items.map((x: any) => x.turnId ?? x.event.turnId)).size, 3);
});

test('pages go oldest first, cut at the item limit, and together are exactly the whole session', async () => {
  const entries: object[] = [];
  for (let i = 0; i < 12; i++) entries.push(user(`q${i}`), say(`a${i}`, `m${i}`), tool(`t${i}`, `cmd ${i}`), result(`t${i}`, `out ${i}`));
  write(...entries);
  const whole = (await claudeRead(cap())(ID)).items;
  assert.equal(whole.length, 36);
  for (const limit of [1, 2, 3, 5, 7, 36]) {
    const got = await pages(claudeRead(cap()), { limit });
    for (const p of got) assert.ok(p.items.length <= limit && p.items.length > 0, `limit ${limit}`);
    const joined = got.flatMap((p) => p.items);
    // a turn cut between pages goes on under the same turn id; a tool's result on the next page still closes its card
    assert.deepEqual(
      shape(joined).filter((s) => !s.startsWith('tool') || s.endsWith('completed')),
      shape(whole).filter((s) => !s.startsWith('tool') || s.endsWith('completed')),
      `limit ${limit}`,
    );
    assert.equal(joined.filter((x) => x.t === 'user').length, 12);
  }
  const cursors = (await Promise.all([1, 2, 3, 5].map((limit) => pages(claudeRead(cap()), { limit })))).flat().map((p) => p.next ?? '');
  assert.ok(
    cursors.some((c) => /^o\d+$/.test(c)),
    'a page that ends before a prompt starts the next at that turn',
  );
  assert.ok(
    cursors.some((c) => /^o\d+t\d+$/.test(c)),
    'a page cut inside a turn says which turn it goes on',
  );
});

test('a page is cut by bytes too, and each text by its own cap', async () => {
  const long = 'x'.repeat(ITEM_TEXT_MAX + 10);
  write(user('q1'), say(long), user('q2'), say('short'), user('q3'));
  const got = await pages(claudeRead(cap()), { maxBytes: 1000 });
  assert.ok(got.length >= 2, 'the long answer fills a page');
  const items = got.flatMap((p) => p.items);
  const answer = items.find((x) => x.t === 'assistant' && x.text.startsWith('x'));
  assert.ok(answer.text.startsWith('x'.repeat(ITEM_TEXT_MAX)) && answer.text.length < ITEM_TEXT_MAX + 40);
  assert.match(answer.text, /\[10 more characters not shown\]$/);
  assert.deepEqual(
    items.filter((x) => x.t === 'user').map((x) => x.text),
    ['q1', 'q2', 'q3'],
  );
  assert.ok(JSON.stringify(got[0].items).length < 64 * 1024);
});

test('torn, malformed, sub-agent and over-long lines are skipped, and a session still being written reads to its last whole line', async () => {
  write(
    'not json',
    '"a string"',
    user('q1'),
    { ...say('from a sub-agent'), isSidechain: true },
    `{"type":"assistant","message":{"id":"m9","content":[{"type":"text","text":"${'y'.repeat(300)}"}]}}`,
    say('kept'),
  );
  fs.appendFileSync(file, '{"type":"assistant","message":{"content":[{"type":"text","text":"half');
  const page = await claudeRead(cap({ lineMax: 200 }))(ID);
  assert.deepEqual(shape(page.items), [`user ${page.items[0].turnId} q1`, `assistant ${page.items[0].turnId} kept`]);
  assert.equal(page.items[1].stopReason, null, 'the last turn may still run: not told ended');
  assert.equal(page.next, undefined);
  // lines before any prompt (a resumed session's head) say nothing
  write(say('orphan'), tool('x', 'ls'), user('q'));
  assert.deepEqual(shape((await claudeRead(cap())(ID)).items).length, 1);
});

test('a read that ends at its byte budget, or inside a skipped line, goes on from there on the next page', async () => {
  write(user('q1'), say('a'.repeat(20)), say('b'), user('q2'));
  // the byte budget ends after the prompt line, before the next whole line: the next page starts there, inside the turn
  const budget = cap({ maxBytes: 120, lineMax: 110 });
  const first = await claudeRead(budget)(ID);
  assert.equal(first.items.length, 1);
  assert.match(first.next ?? '', /^o\d+t0$/, 'inside the first turn');
  const rest = await pages(claudeRead(budget), {});
  assert.deepEqual(
    rest.flatMap((p) => p.items).map((x) => x.text),
    ['q1', 'a'.repeat(20), 'b', 'q2'],
  );
  // a line longer than one read: the read is cut inside it, and the next goes on skipping it
  write(user('q1'), `{"x":"${'z'.repeat(500)}"}`, user('q2'));
  const capped = cap({ maxBytes: 300, lineMax: 200 });
  const got = await pages(claudeRead(capped), {});
  assert.ok(
    got.some((p) => p.next?.endsWith('s')),
    'a place inside a skipped line',
  );
  assert.deepEqual(
    got.flatMap((p) => p.items).map((x) => x.text),
    ['q1', 'q2'],
  );
});

test('a skipped line still being written at the end of the file never gives a `next` that repeats its place: the page ends there, still skipping, and goes on once the line is ended', async () => {
  fs.writeFileSync(file, `${JSON.stringify(user('q1'))}\n${'x'.repeat(300)}`);
  const prompt = Buffer.byteLength(JSON.stringify(user('q1'))) + 1;
  const read = claudeRead(cap({ lineMax: 100, maxBytes: prompt + 150 }));
  const first = await read(ID);
  assert.match(first.next ?? '', /^o\d+t0s$/, 'the read was cut inside the over-long line');
  const stuck = await read(ID, { cursor: first.next });
  assert.equal(stuck.next, undefined, 'nothing more is written: no `next`, so a client paging while `next` stops');
  assert.deepEqual([stuck.items, stuck.end], [[], first.next], 'the end keeps the skip it is inside of');
  assert.deepEqual(await read(ID, { cursor: stuck.end }), stuck, 'polling from it changes nothing until the line ends');
  fs.appendFileSync(file, `\n${JSON.stringify(user('q2'))}\n`);
  // the rest of the line is skipped, the next prompt read
  const later: any[] = [];
  for (let cursor = stuck.end, i = 0; cursor && i < 5; i++) {
    const page = await read(ID, { cursor });
    later.push(...page.items);
    cursor = page.next;
  }
  assert.deepEqual(
    later.map((x) => x.text),
    ['q2'],
  );
});

test('a place this transcript never gave is refused; a transcript gone or made a link is gone; another failure stays itself', async () => {
  write(user('q1'), say('a'));
  const read = claudeRead(cap());
  for (const cursor of ['x', 'o', 'o5t9', 'o5t5', `o${'9'.repeat(16)}`])
    await assert.rejects(read(ID, { cursor }), { code: 'bad_cursor' }, cursor);
  await assert.rejects(read(ID, { cursor: 'o3' }), { code: 'bad_cursor' }, 'inside a line');
  await assert.rejects(read(ID, { cursor: 'o9999' }), { code: 'bad_cursor' }, 'past the end');
  fs.rmSync(file);
  await assert.rejects(read(ID), { reason: 'gone' });
  fs.symlinkSync(path.join(root, 'elsewhere'), file);
  await assert.rejects(read(ID), { reason: 'gone' });
  const unknown = {
    lines: () => {
      throw Object.assign(new Error('no such session'), { code: 'ENOENT' });
    },
  };
  await assert.rejects(claudeRead(unknown)(ID), { reason: 'gone' });
  const odd = {
    lines: () => {
      throw new Error('disk on fire');
    },
  };
  await assert.rejects(claudeRead(odd)(ID), /disk on fire/);
  const failing = {
    // eslint-disable-next-line require-yield
    async *lines() {
      throw Object.assign(new Error('io'), { code: 'EIO' });
    },
  };
  await assert.rejects(claudeRead(failing)(ID), { code: 'EIO' });
});

test('a place has one spelling: a number with a leading zero, or `i0`, is refused; an `i` past the line’s records reads it as given and the page moves past it', async () => {
  write(user('q1'), {
    type: 'assistant',
    message: { id: 'mt', content: [{ type: 'text', text: 'A' }, tool('c1', 'x').message.content[0]] },
  });
  const read = claudeRead(cap());
  const cut = (await pages(read, { limit: 1 })).map((p) => p.next ?? '').find((c) => c.includes('i')) ?? '';
  const [, at] = /^o(\d+)t0i\d+$/.exec(cut) ?? [];
  assert.ok(at, cut);
  for (const cursor of [`o0${at}t0i1`, `o${at}t00i1`, `o${at}t0i01`, `o${at}t0i0`, 'o00'])
    await assert.rejects(read(ID, { cursor }), { code: 'bad_cursor' }, cursor);
  const past = await read(ID, { cursor: `o${at}t0i999` });
  assert.deepEqual(past.items, [], 'nothing of the line is given again');
  assert.equal(past.next, undefined);
  assert.equal(past.end, `o${fs.statSync(file).size}t0`, 'the page moved past the line');
});

test('the CLI’s own lines inside a turn say nothing but a compaction, which is told once', async () => {
  write(
    user('q1'),
    user('<local-command-stdout>ok</local-command-stdout>'),
    { type: 'system', subtype: 'compact_boundary', session_id: 's', compact_metadata: { trigger: 'auto' } },
    say('after'),
  );
  const { items } = await claudeRead(cap())(ID);
  assert.deepEqual(
    items.map((x: any) => (x.t === 'event' ? x.event.update.sessionUpdate : `${x.t} ${x.text}`)),
    ['user q1', 'compaction', 'assistant after'],
  );
});

test('the item limit is a hard cap: a line with more items than a page holds is cut inside, and the next page goes on from the record after the last one given', async () => {
  const calls = Array.from({ length: 7 }, (_, i) => ({ type: 'tool_use', id: `c${i}`, name: 'Bash', input: { command: `cmd ${i}` } }));
  write(user('q1'), { type: 'assistant', message: { id: 'mt', content: calls } }, say('done', 'm2'), user('q2'));
  const whole = (await claudeRead(cap())(ID)).items;
  assert.equal(whole.length, 10);
  for (const limit of [1, 2, 3, 4]) {
    const got = await pages(claudeRead(cap()), { limit });
    for (const p of got) assert.ok(p.items.length <= limit && p.items.length > 0, `limit ${limit}`);
    assert.deepEqual(shape(got.flatMap((p) => p.items)), shape(whole), `limit ${limit}: nothing lost or repeated`);
    assert.ok(
      got.some((p) => /^o\d+t0i\d+$/.test(p.next ?? '')),
      `limit ${limit}: a place inside the line`,
    );
  }
  // a prompt line after a place inside a line reads whole: only the line at the place is gone on inside
  const tail = await claudeRead(cap())(ID, { cursor: (await claudeRead(cap())(ID, { limit: 7 })).next });
  assert.deepEqual(shape(tail.items).slice(-1), [`user ${tail.items.at(-1).turnId} q2`]);
});

test('a page goes through one read of the transcript within its byte budget: no second read looks ahead', async () => {
  write(user('q1'), say('a'.repeat(20)), say('b'), user('q2'));
  let opened = 0;
  const counted = { lines: (id: string, p: any) => (opened++, cap({ maxBytes: 120, lineMax: 110 }).lines(id, p)) };
  const got = await pages(claudeRead(counted), {});
  assert.deepEqual(
    got.flatMap((p) => p.items).map((x) => x.text),
    ['q1', 'a'.repeat(20), 'b', 'q2'],
  );
  assert.equal(opened, got.length, 'one read per page');
});

test('the last page carries `end`, the place a client following a live session reads from again: only what was written since, a turn going on under its id', async () => {
  write(user('q1'), say('a'));
  fs.appendFileSync(file, '{"type":"assistant","message":{"id":"m2","content":[{"type":"text","text":"to');
  const read = claudeRead(cap());
  const first = await read(ID);
  assert.equal(first.next, undefined);
  const turnId = first.items[0].turnId;
  assert.match(first.end ?? '', /^o\d+t0$/, 'after the last whole line, inside the turn');
  const idle = await read(ID, { cursor: first.end });
  assert.deepEqual([idle.items, idle.end], [[], first.end], 'nothing written since: an empty page and the same place');
  fs.appendFileSync(file, `rn"}]}}\n${JSON.stringify(user('q2'))}\n`);
  const later = await read(ID, { cursor: first.end });
  assert.deepEqual(shape(later.items), [`assistant ${turnId} torn`, `user ${later.items[1].turnId} q2`]);
  assert.equal(later.end, `o${fs.statSync(file).size}${later.items[1].turnId}`, 'the new turn goes on from the end');
  assert.deepEqual(await read(ID, { cursor: later.end }), { items: [], end: later.end });
  fs.writeFileSync(file, '');
  assert.deepEqual(await read(ID), { items: [], end: 'o0' }, 'an empty transcript ends at its start');
});

test('a read told to stop reads the transcript no further', async () => {
  write(user('q1'), say('a'));
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(claudeRead(cap())(ID, { signal: stop.signal }), { name: 'AbortError' });
});
