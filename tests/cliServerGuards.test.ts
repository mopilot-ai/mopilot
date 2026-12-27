// What the command line's endpoint does to cost nothing without a right hello and to keep a script's chat small
// (electron/cli/server.cjs, auditLimit.cjs, origin.cjs): the peer check runs only after a right hello, connections waiting for
// a hello are capped (the oldest silent one makes room), refusals of one kind are one counted line per window, a new chat gets the access main allows and every
// message carries the command line's mark, and a pull request outside the chat's repository is not bound.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { CommandLineServer, PROTOCOL } = require('../electron/cli/server.cjs');
const { auditLimiter } = require('../electron/cli/auditLimit.cjs');
const { askedByCommandLine, asCommandLine } = require('../electron/cli/origin.cjs');

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-guards-'));
  roots.push(r);
  return path.join(r, 'cli');
};
const syncWriter = {
  append: (file: string, lines: string[], opts: { mode?: number }) => fs.appendFileSync(file, lines.join(''), { mode: opts.mode }),
};
function make(o: any = {}) {
  const calls: any[][] = [];
  const dir = tmp();
  const records = new Map<string, any>([
    ['c1', { segments: [{ kind: 'claude', nativeId: 'cur' }], meta: { config: { permission: 'auto-review' } } }],
  ]);
  const server = new CommandLineServer({
    dir,
    remote: () => ({
      call: async (client: any, method: string, params: any) => {
        calls.push(['remote', method, params]);
        return method === 'chat.start' ? { chatId: 'c1' } : { ok: true };
      },
      ops: { reachable: () => true },
    }),
    registry: () => ({
      invoke: async (...a: any[]) => {
        calls.push(['tool', a[3], a[4], askedByCommandLine()]);
        return { ok: true, content: [{ type: 'text', text: '{}' }] };
      },
    }),
    records: () => records,
    now: () => 1000,
    peerCheck: async () => ({ why: null, chain: [4000, 300, 1] }),
    started: async () => 77,
    approve: async () => true,
    writer: syncWriter,
    ...o,
  });
  fs.mkdirSync(dir, { recursive: true });
  return { server, calls, dir, records };
}
const auditOf = (dir: string) =>
  fs
    .readFileSync(path.join(dir, 'audit.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
const hello = (token: string) => `${JSON.stringify({ type: 'hello', token, version: PROTOCOL })}\n`;
async function talk(address: string, lines: string[]) {
  const socket = net.connect(address);
  const got: any[] = [];
  let buf = '';
  socket.on('data', (c) => {
    buf += c;
    for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
      got.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
    }
  });
  await new Promise((r) => socket.once('connect', r));
  for (const l of lines) socket.write(l);
  let closed = false;
  socket.once('close', () => (closed = true));
  await waitFor(() => got.length >= 1 || closed, 'an answer');
  socket.destroy();
  return got;
}

test('auditLimiter writes the first of a kind at once and the rest as one counted line when the window ends', () => {
  const lines: any[] = [];
  const timers: (() => void)[] = [];
  const cleared: unknown[] = [];
  const limit = auditLimiter({
    write: (e: any) => lines.push(e),
    windowMs: 10,
    setTimer: (fn: () => void) => {
      timers.push(fn);
      return { unref() {} };
    },
    clearTimer: (t: unknown) => cleared.push(t),
  });
  limit.note('a', { event: 'refused', reason: 'a' });
  limit.note('a', { event: 'refused', reason: 'a' });
  limit.note('a', { event: 'refused', reason: 'a' });
  limit.note('b', { event: 'refused', reason: 'b' });
  assert.deepEqual(lines, [
    { event: 'refused', reason: 'a', count: 1 },
    { event: 'refused', reason: 'b', count: 1 },
  ]);
  // a's window ends with two held back: one line with the count, and a new window opens; b's was quiet and closes
  timers[0]();
  timers[1]();
  assert.deepEqual(lines[2], { event: 'refused', reason: 'a', count: 2, repeated: true });
  assert.equal(lines.length, 3);
  // a quiet second window closes the kind: the next one is written at once again
  timers[2]();
  limit.note('a', { event: 'refused', reason: 'a' });
  assert.equal(lines.length, 4);
  // an end of window for a kind that is gone does nothing
  timers[1]();
  limit.note('a', { event: 'refused', reason: 'a' });
  limit.flush();
  assert.deepEqual(lines.at(-1), { event: 'refused', reason: 'a', count: 1, repeated: true });
  assert.equal(cleared.length, 1);
  limit.flush();
  assert.equal(lines.length, 5);
});

test('the process check runs only after a right hello', async () => {
  let checks = 0;
  const { server } = make({
    peerCheck: async () => {
      checks++;
      return { why: null, chain: [4000, 300, 1] };
    },
  });
  const address = await server.listen();
  try {
    await talk(address, [hello('0'.repeat(64))]);
    await talk(address, ['not json\n']);
    assert.equal(checks, 0);
    const got = await talk(address, [hello(server.token)]);
    assert.equal(got[0].type, 'welcome');
    assert.equal(checks, 1);
  } finally {
    server.close();
  }
});

test('a crowd of silent connections closes the oldest for the newer one, which is told why, and the user’s own command is heard', async () => {
  const { server, dir } = make({ helloTimeoutMs: 5000 });
  const address = await server.listen();
  const open: net.Socket[] = [];
  try {
    const told: string[] = [];
    for (let i = 0; i < 32; i++) {
      const s = net.connect(address);
      let text = '';
      s.on('data', (c) => (text += c));
      s.on('close', () => told.push(text));
      s.on('error', () => {});
      open.push(s);
      await new Promise((r) => s.once('connect', r));
    }
    await waitFor(() => server.pending === 32, '32 connections waiting');
    // the user's own command arrives: heard, and the oldest silent one is closed with the reason
    const mine = await talk(address, [hello(server.token)]);
    assert.equal(mine[0].type, 'welcome');
    await waitFor(() => told.length >= 1, 'the oldest told why');
    assert.match(told[0], /too many connections/);
    assert.equal(server.pending, 31);
    // the line in the audit log is written once
    assert.equal(auditOf(dir).filter((e) => e.reason === 'too many waiting').length, 1);
  } finally {
    for (const s of open) s.destroy();
    server.close();
  }
});

test('chat.new goes to main’s capped start and answers with its id and access; every message carries the mark', async () => {
  const started: any[] = [];
  const { server, calls } = make({
    start: async (params: any) => (started.push(params), { chatId: 'c1', access: 'Approve for me' }),
  });
  const result = await server.run('chat.new', { harness: 'claude', text: 'hello', worktree: true });
  assert.deepEqual(result, { chatId: 'c1', access: 'Approve for me' });
  assert.equal(started[0].worktree, true);
  assert.equal(started[0].text, 'hello\n\n[Sent from the command line]');
  assert.equal(calls.length, 0, 'a start never goes through the remote call, so no permission argument can reach it');
  await server.run('chat.send', { chat: 'c1', text: 'more' });
  assert.equal(calls[0][2].text, 'more\n\n[Sent from the command line]');
  await server.run('chat.stop', { chat: 'c1' });
  assert.deepEqual(calls[1][2], { chatId: 'c1' });
  const bare = make();
  await assert.rejects(() => bare.server.run('chat.new', { harness: 'codex', text: 'x' }), /still starting/);
  assert.deepEqual(bare.calls, []);
});

test('a pull request outside the chat’s repository is refused before anything is bound, and one inside runs as the command line’s call', async () => {
  const asked: string[][] = [];
  const { server, calls } = make({
    prRepo: async (chatId: string, url: string) => {
      asked.push([chatId, url]);
      return url.includes('other') ? 'That pull request isn’t in this chat’s repository.' : null;
    },
  });
  await assert.rejects(
    () => server.run('pr.monitor', { chat: 'c1', url: 'https://github.com/other/repo/pull/1' }),
    (e: any) => e.code === 'not_this_repo',
  );
  assert.deepEqual(calls, []);
  await server.run('pr.monitor', { chat: 'c1', url: 'https://github.com/mine/repo/pull/1' });
  assert.deepEqual(calls[0][1], { url: 'https://github.com/mine/repo/pull/1' });
  assert.equal(calls[0][3], true, 'the tool call is the command line’s');
  // reading the monitor binds nothing and asks nothing
  await server.run('pr.monitor', { chat: 'c1' });
  assert.equal(asked.length, 2);
  // with no check wired nothing is bound
  const bare = make();
  await assert.rejects(() => bare.server.run('pr.monitor', { chat: 'c1', url: 'https://github.com/mine/repo/pull/1' }), /still starting/);
  assert.equal(askedByCommandLine(), false);
  assert.equal(
    asCommandLine(() => askedByCommandLine()),
    true,
  );
});
