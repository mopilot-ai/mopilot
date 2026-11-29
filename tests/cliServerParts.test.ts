// The pieces of the `mopilot` command line's endpoint (electron/cli/server.cjs) that need no connection: the per-install
// token, the constant-time token check, line framing, how a result prints, the Windows named pipe listener, and the check
// that refuses a process MoPilot itself started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const {
  CommandLineServer,
  PipeListener,
  inspectPeer,
  sessionKey,
  installToken,
  sameToken,
  lineSplitter,
  contentValue,
  cliDir,
} = require('../electron/cli/server.cjs');

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const tmp = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-parts-'));
  roots.push(r);
  return path.join(r, 'cli');
};

test('installToken keeps a good token, replaces a bad one, and notes an unreadable one', () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  const token = installToken(dir, () => Buffer.alloc(32, 1));
  assert.equal(token, '01'.repeat(32));
  assert.equal(
    installToken(dir, () => Buffer.alloc(32, 2)),
    token,
  );
  fs.writeFileSync(path.join(dir, 'token'), 'short\n');
  assert.equal(
    installToken(dir, () => Buffer.alloc(32, 3)),
    '03'.repeat(32),
  );
  fs.rmSync(path.join(dir, 'token'));
  fs.mkdirSync(path.join(dir, 'token'));
  // a token that can't be read is noted and replaced; one that can't be written fails the start
  assert.throws(() => installToken(dir, () => Buffer.alloc(32, 4)), /EISDIR/);
  fs.rmSync(path.join(dir, 'token'), { recursive: true });
  assert.match(installToken(dir), /^[0-9a-f]{64}$/);
});

test('sameToken compares whole tokens only', () => {
  assert.equal(sameToken('ab', 'ab'), true);
  assert.equal(sameToken('ab', 'ac'), false);
  assert.equal(sameToken('a', 'ab'), false);
  assert.equal(sameToken(undefined, 'ab'), false);
});

test('lineSplitter: lines across chunks, CRLF, and a line past the limit stops reading', () => {
  const lines: string[] = [];
  let over = 0;
  const push = lineSplitter(
    (l: string) => lines.push(l),
    () => over++,
    8,
  );
  push(Buffer.from('ab'));
  push(Buffer.from('c\r\nde\nf'));
  push(Buffer.from('ghijklmn'));
  push(Buffer.from('\nmore\n'));
  assert.deepEqual(lines, ['abc', 'de']);
  assert.equal(over, 1);
});

test('contentValue: one JSON block is its value, text stays text, an image is named, several are a list', () => {
  assert.deepEqual(contentValue([{ type: 'text', text: '{"a":1}' }]), { a: 1 });
  assert.equal(contentValue([{ type: 'text', text: 'Removed 2 worktrees.' }]), 'Removed 2 worktrees.');
  assert.deepEqual(contentValue([{ type: 'text', text: '1' }, { type: 'image' }]), [1, { type: 'image' }]);
  assert.deepEqual(contentValue([]), []);
});

test('cliDir is the userData folder’s cli', () => {
  assert.equal(cliDir('/u'), path.join('/u', 'cli'));
});

test('PipeListener listens on a random named pipe, once, and can try again after a failed start', async () => {
  const listened: string[] = [];
  let fail = true;
  const fake = () => {
    const s: any = new EventEmitter();
    s.listen = (address: string, cb: () => void) => {
      listened.push(address);
      if (fail) setImmediate(() => s.emit('error', new Error('busy')));
      else setImmediate(cb);
    };
    s.closed = 0;
    s.close = () => s.closed++;
    return s;
  };
  const l = new PipeListener({ createServer: fake, random: () => Buffer.alloc(16, 0xab) });
  await assert.rejects(l.listen(), /busy/);
  assert.equal(l.server, null);
  fail = false;
  const address = await l.listen();
  assert.equal(address, `\\\\.\\pipe\\mopilot-cli-${'ab'.repeat(16)}`);
  assert.equal(l.listen(), l.listening);
  l.server.emit('error', new Error('later'));
  const server = l.server;
  l.close();
  assert.equal(server.closed, 1);
  assert.equal(l.listening, null);
  l.close();
  // the default random name
  const d = new PipeListener({ createServer: fake });
  assert.match(await d.listen(), /mopilot-cli-[0-9a-f]{32}$/);
});

test('inspectPeer: the kernel’s peer and its ancestors; the app’s own, a gone peer, or a socket or core that can’t say is refused', async () => {
  const socket = { _handle: { fd: 9 } };
  const asked: string[][] = [];
  const call = (answers: Record<string, unknown>) => async (route: string, _addon: undefined, payload: string) => (
    asked.push([route, payload]), answers[route]
  );
  assert.deepEqual(await inspectPeer({ socket, appPid: 50, call: call({ 'caps.peerPid': 70, 'caps.ancestry': [70, 60, 1] }) }), {
    why: null,
    chain: [70, 60, 1],
  });
  assert.deepEqual(asked, [
    ['caps.peerPid', '9'],
    ['caps.ancestry', '70'],
  ]);
  const why = async (answers: Record<string, unknown>, o: any = {}) =>
    (await inspectPeer({ socket, appPid: 50, call: call(answers), ...o })).why;
  assert.equal(await why({ 'caps.peerPid': 70, 'caps.ancestry': [70, 50, 1] }), 'started by MoPilot');
  assert.equal(await why({ 'caps.peerPid': 70, 'caps.ancestry': [70] }), 'peer gone');
  assert.equal(await why({ 'caps.peerPid': 70, 'caps.ancestry': [71, 1] }), 'peer gone');
  assert.equal(await why({ 'caps.peerPid': 0 }), 'peer unknown');
  assert.equal(await why({ 'caps.peerPid': 70, 'caps.ancestry': null }), 'peer unknown');
  assert.equal(await why({ 'caps.peerPid': 70, 'caps.ancestry': [70, '1'] }), 'peer unknown');
  assert.equal(await why({}, { socket: {} }), 'no socket');
  assert.equal(await why({}, { socket: { _handle: { fd: -1 } } }), 'no socket');
  // the default core and app: none in a checkout without a core is a refusal, never a pass
  await inspectPeer({ socket }).then(
    (r: any) => assert.notEqual(r.why, null),
    () => undefined,
  );
});

test('sessionKey: the parent process and when it started; none for init, no parent, or no start time', async () => {
  assert.equal(await sessionKey([10, 20, 1], async (pid: number) => pid * 2), '20:40');
  assert.equal(await sessionKey([10, 1], async () => 5), null);
  assert.equal(await sessionKey([10], async () => 5), null);
  assert.equal(await sessionKey([10, 20], async () => null), null);
  assert.equal(await sessionKey([10, 20], async () => 1.5), null);
  assert.equal(await sessionKey([10, 20], async () => Promise.reject(new Error('gone'))), null);
});

test('on Windows the named pipe has no peer to check: the token decides', async () => {
  const real = new CommandLineServer({ dir: tmp(), platform: 'win32', remote: () => null, registry: () => null, records: () => null });
  assert.deepEqual(await real.peerCheck({ socket: {} }), { why: null, chain: [] });
  const unix = new CommandLineServer({ dir: tmp(), platform: 'linux', remote: () => null, registry: () => null, records: () => null });
  assert.equal(unix.peerCheck, inspectPeer);
  // the core's start times by default: none in a checkout without a core
  await unix.admission.o.started(process.pid).then(
    () => undefined,
    () => undefined,
  );
});

test('a listening endpoint does not keep the process alive', () => {
  const dir = tmp();
  const script = `
    const { CommandLineServer } = require(${JSON.stringify(path.join(import.meta.dirname, '..', 'electron/cli/server.cjs'))});
    const s = new CommandLineServer({ dir: ${JSON.stringify(dir)}, remote: () => null, registry: () => null, records: () => null });
    s.listen().then((a) => console.log('listening', typeof a));
  `;
  const out = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 20_000 });
  assert.match(out, /^listening string/);
});
