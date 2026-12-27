// The `mopilot` command (host/src/appCli.mjs): argv to one request, the endpoint found where the app wrote it, the token
// said first, the answer printed for a person or as JSON, and exit codes a script can tell apart: 2 usage, 3 the app is
// not running, 4 refused (a wrong token, another protocol).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import edition from '../shared/edition.json' with { type: 'json' };

const cli = await import('../host/src/appCli.mjs');
/** argv's request, read loosely: each case knows which shape it gets */
const parseArgs = (argv: string[], env?: Record<string, string>): any => cli.parseArgs(argv, env);
const { endpointFile, readEndpoint, pidAlive, request, humanText, main, EXIT, PROFILE, SPECS, HELP, CliFailure } = cli;

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

test('the default data folder is the app’s', () => {
  assert.equal(PROFILE, edition.desktop.profile);
});

test('parseArgs: each command’s words, options and the text after them', () => {
  assert.deepEqual(parseArgs([]), { help: true });
  assert.deepEqual(parseArgs(['help']), { help: true });
  assert.deepEqual(parseArgs(['chat', 'list', '--help']), { help: true });
  assert.deepEqual(parseArgs(['chat', 'new', '--harness', 'codex', '--worktree', 'fix', 'the', 'build', '--json']), {
    command: 'chat.new',
    args: { harness: 'codex', worktree: true, text: 'fix the build' },
    json: true,
    timeout: null,
    stdin: null,
  });
  assert.deepEqual(parseArgs(['chat', 'list', '--limit=5', '--archived', '--timeout', '9']), {
    command: 'chat.list',
    args: { limit: 5, archived: true },
    json: false,
    timeout: 9,
    stdin: null,
  });
  assert.deepEqual(parseArgs(['chat', 'send', 'c1', '--', '--not-an-option']).args, { chat: 'c1', text: '--not-an-option' });
  assert.deepEqual(parseArgs(['chat', 'send', 'c1', '-']).stdin, 'text');
  assert.deepEqual(parseArgs(['open', 'c1']), { command: 'open', args: { chat: 'c1' }, json: false, timeout: null, stdin: null });
  assert.deepEqual(parseArgs(['terminal', 'run', '--chat', 'c1', 'npm', 'test']).args, { chat: 'c1', command: 'npm test' });
  // a tool command's chat from MOPILOT_CHAT when --chat is left out
  assert.deepEqual(parseArgs(['session', 'list'], { MOPILOT_CHAT: 'c9' }).args, { chat: 'c9' });
  assert.deepEqual(parseArgs(['session', 'list', '--chat', 'c1'], { MOPILOT_CHAT: 'c9' }).args, { chat: 'c1' });
  for (const spec of Object.values<any>(SPECS)) assert.ok(HELP.includes(spec.summary));
});

test('parseArgs: what is not a command, an option or a value of the right kind is a usage error', () => {
  const usage = (argv: string[], re: RegExp, env = {}) => assert.throws(() => parseArgs(argv, env), re);
  usage(['chat'], /Unknown command: mopilot chat\./);
  usage(['rm', '-rf'], /Unknown command/);
  usage(['chat', 'list', '--permission', 'full'], /--permission is not an option/);
  usage(['chat', 'list', '--archived=yes'], /takes no value/);
  usage(['chat', 'list', '--limit'], /needs a value/);
  usage(['chat', 'list', '--limit', 'ten'], /whole number/);
  usage(['chat', 'stop'], /mopilot chat stop <chat>/);
  usage(['chat', 'send', 'c1'], /mopilot chat send/);
  usage(['chat', 'list', 'extra'], /Unexpected: extra/);
  usage(['session', 'list'], /--chat <id> or MOPILOT_CHAT/);
});

test('endpointFile: the launcher’s variable, else the app’s data folder on each system', () => {
  assert.equal(endpointFile({ MOPILOT_CLI_ENDPOINT: '/x/e.json' }), '/x/e.json');
  assert.equal(endpointFile({}, 'darwin', '/Users/a'), `/Users/a/Library/Application Support/${PROFILE}/cli/endpoint.json`);
  assert.equal(endpointFile({}, 'linux', '/home/a'), `/home/a/.config/${PROFILE}/cli/endpoint.json`);
  assert.equal(endpointFile({ XDG_CONFIG_HOME: '/cfg' }, 'linux', '/home/a'), `/cfg/${PROFILE}/cli/endpoint.json`);
  assert.equal(endpointFile({ MOPILOT_USER_DATA: '/d' }, 'linux', '/home/a'), '/d/cli/endpoint.json');
  assert.equal(endpointFile({}, 'win32', 'C:\\Users\\a'), `C:\\Users\\a\\AppData\\Roaming\\${PROFILE}\\cli\\endpoint.json`);
  assert.equal(endpointFile({ APPDATA: 'D:\\R' }, 'win32', 'C:\\Users\\a'), `D:\\R\\${PROFILE}\\cli\\endpoint.json`);
  assert.equal(typeof endpointFile({}), 'string');
});

test('readEndpoint: no file, a broken one, or an app that is gone is "not running"', () => {
  const notRunning = (fn: () => unknown) =>
    assert.throws(fn, (e: any) => e instanceof CliFailure && e.exit === EXIT.notRunning && /not running/.test(e.message));
  notRunning(() => readEndpoint('/nowhere/endpoint.json'));
  notRunning(() => readEndpoint('f', { readFile: () => '{' }));
  notRunning(() => readEndpoint('f', { readFile: () => 'null' }));
  notRunning(() => readEndpoint('f', { readFile: () => '{"address":1,"token":"t"}' }));
  notRunning(() => readEndpoint('f', { readFile: () => '{"address":"a","token":"t","pid":5}', alive: () => false }));
  assert.deepEqual(readEndpoint('f', { readFile: () => '{"address":"a","token":"t","pid":5}', alive: () => true }), {
    address: 'a',
    token: 't',
  });
  assert.deepEqual(readEndpoint('f', { readFile: () => '{"address":"a","token":"t"}' }), { address: 'a', token: 't' });
});

test('pidAlive: this process is, a pid nobody has is not', () => {
  assert.equal(pidAlive(process.pid), true);
  assert.equal(pidAlive(2 ** 22 + 12345), false);
  // pid 1 exists but is not ours to signal (unless the tests run as root): still running
  if (process.platform !== 'win32' && process.getuid?.() !== 0) assert.equal(pidAlive(1), true);
});

/** A fake app on a unix socket: answers each line with `reply(message)` (lines; none: say nothing). */
async function fakeApp(reply: (m: any, socket: net.Socket) => string[] | void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-cli-'));
  roots.push(dir);
  const address = path.join(dir, 's.sock');
  const seen: any[] = [];
  const server = net.createServer((socket) => {
    let buf = '';
    socket.on('data', (c) => {
      buf += c;
      for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
        const m = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        seen.push(m);
        for (const l of reply(m, socket) ?? []) socket.write(l);
      }
    });
  });
  await new Promise<void>((r) => server.listen(address, r));
  return { address, seen, close: () => server.close() };
}
const line = (m: any) => `${JSON.stringify(m)}\n`;
const welcoming = (answer: any) => (m: any) =>
  m.type === 'hello' ? [line({ type: 'welcome', version: 1, app: 'x' })] : [line({ id: m.id, ...answer })];

test('request: hello with the token, then the command; its result, or its error with the exit code', async () => {
  const ok = await fakeApp(welcoming({ ok: true, result: { chats: [] } }));
  assert.deepEqual(await request({ address: ok.address, token: 'tok' }, 'chat.list', { limit: 1 }), { chats: [] });
  assert.deepEqual(ok.seen, [
    { type: 'hello', token: 'tok', version: 1 },
    { id: 1, command: 'chat.list', args: { limit: 1 } },
  ]);
  ok.close();
  const failing = await fakeApp(welcoming({ ok: false, error: { code: 'gone', message: 'That chat is gone.' } }));
  await assert.rejects(
    request({ address: failing.address, token: 't' }, 'chat.stop', {}),
    (e: any) => e.exit === EXIT.failed && e.code === 'gone',
  );
  failing.close();
  const bare = await fakeApp(welcoming({ ok: false }));
  await assert.rejects(
    request({ address: bare.address, token: 't' }, 'x', {}),
    (e: any) => e.code === 'failed' && /command failed/.test(e.message),
  );
  bare.close();
});

test('request: a refusal, an answer it can’t read, a close or no answer in time each end it', async () => {
  const refusing = await fakeApp(() => [
    line({ type: 'error', error: { code: 'unauthorized', message: 'MoPilot refused this connection.' } }),
  ]);
  await assert.rejects(
    request({ address: refusing.address, token: 't' }, 'x', {}),
    (e: any) => e.exit === EXIT.refused && e.code === 'unauthorized',
  );
  refusing.close();
  const old = await fakeApp(() => [line({ type: 'error', error: { code: 'version', message: 'Update the mopilot command.' } })]);
  await assert.rejects(request({ address: old.address, token: 't' }, 'x', {}), (e: any) => e.exit === EXIT.refused && e.code === 'version');
  old.close();
  const vague = await fakeApp(() => [line({ type: 'error' })]);
  await assert.rejects(
    request({ address: vague.address, token: 't' }, 'x', {}),
    (e: any) => e.exit === EXIT.failed && e.message === 'Refused.',
  );
  vague.close();
  const garbled = await fakeApp(() => ['nope\n']);
  await assert.rejects(request({ address: garbled.address, token: 't' }, 'x', {}), (e: any) => e.code === 'bad_reply');
  garbled.close();
  const odd = await fakeApp(() => [line({ type: 'other' })]);
  await assert.rejects(request({ address: odd.address, token: 't' }, 'x', {}), (e: any) => e.code === 'bad_reply');
  odd.close();
  const hangUp = await fakeApp((_m, s) => void s.end());
  await assert.rejects(request({ address: hangUp.address, token: 't' }, 'x', {}), (e: any) => e.code === 'closed');
  hangUp.close();
  const silent = await fakeApp(() => undefined);
  await assert.rejects(request({ address: silent.address, token: 't' }, 'x', {}, { timeoutMs: 20 }), (e: any) => e.code === 'timeout');
  silent.close();
  // nobody listens there: the app is not running
  await assert.rejects(
    request({ address: path.join(os.tmpdir(), 'no-such.sock'), token: 't' }, 'x', {}),
    (e: any) => e.exit === EXIT.notRunning,
  );
  // another socket error is a plain failure
  const fake: any = () => {
    const s: any = new net.Socket();
    setImmediate(() => s.emit('error', Object.assign(new Error('weird'), { code: 'EWEIRD' })));
    return s;
  };
  await assert.rejects(
    request({ address: 'x', token: 't' }, 'x', {}, { connect: fake }),
    (e: any) => e.code === 'failed' && e.message === 'weird',
  );
});

test('humanText: a chat list as rows, text as text, the rest as JSON', () => {
  assert.equal(
    humanText('chat.list', { chats: [{ id: 'a', state: 'idle', title: 'One' }, { id: 'b' }], more: true }),
    'a\tidle\tOne\nb\t\t\n(more: use --offset)',
  );
  assert.equal(humanText('chat.list', { chats: [], more: false }), '');
  assert.equal(humanText('terminal.read', 'line'), 'line');
  assert.equal(humanText('chat.stop', { stopped: true }), '{\n  "stopped": true\n}');
});

const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: { write: (s: string) => out.push(s) }, stderr: { write: (s: string) => err.push(s) } };
};

test('main: help, usage, a result, --json, stdin as the text, and each failure’s exit code', async () => {
  const endpoint = () => ({ address: 'a', token: 't' });
  let o = io();
  assert.equal(await main({ argv: [], env: {}, ...o }), EXIT.ok);
  assert.equal(o.out.join(''), HELP);
  o = io();
  assert.equal(await main({ argv: ['nope'], env: {}, ...o }), EXIT.usage);
  assert.match(o.err.join(''), /Unknown command/);
  o = io();
  const sent: any[] = [];
  const send = async (...a: any[]) => (sent.push(a), { stopped: true });
  assert.equal(await main({ argv: ['chat', 'stop', 'c1', '--timeout', '2'], env: {}, ...o, send, endpoint }), EXIT.ok);
  assert.equal(o.out.join(''), '{\n  "stopped": true\n}\n');
  assert.deepEqual(sent[0], [{ address: 'a', token: 't' }, 'chat.stop', { chat: 'c1' }, { timeoutMs: 2000 }]);
  o = io();
  assert.equal(await main({ argv: ['chat', 'stop', 'c1', '--json'], env: {}, ...o, send, endpoint }), EXIT.ok);
  assert.equal(o.out.join(''), '{"ok":true,"result":{"stopped":true}}\n');
  assert.deepEqual(sent[1][3], { timeoutMs: null });
  o = io();
  const stdin = Readable.from(['line one\n', 'line two\n']);
  assert.equal(await main({ argv: ['chat', 'send', 'c1', '-'], env: {}, ...o, stdin, send, endpoint }), EXIT.ok);
  assert.equal(sent[2][2].text, 'line one\nline two');
  const failing = async () => {
    throw new CliFailure(EXIT.notRunning, 'not_running', 'MoPilot is not running.');
  };
  o = io();
  assert.equal(await main({ argv: ['chat', 'list'], env: {}, ...o, send: failing, endpoint }), EXIT.notRunning);
  assert.equal(o.err.join(''), 'mopilot: MoPilot is not running.\n');
  o = io();
  assert.equal(await main({ argv: ['chat', 'list', '--json'], env: {}, ...o, send: failing, endpoint }), EXIT.notRunning);
  assert.equal(o.out.join(''), '{"ok":false,"error":{"code":"not_running","message":"MoPilot is not running."}}\n');
  o = io();
  const thrown = async () => {
    throw new Error('odd');
  };
  assert.equal(await main({ argv: ['chat', 'list'], env: {}, ...o, send: thrown, endpoint }), EXIT.failed);
  assert.equal(o.err.join(''), 'mopilot: odd\n');
  o = io();
  const raw = async () => {
    throw 'text';
  };
  assert.equal(await main({ argv: ['chat', 'list'], env: {}, ...o, send: raw, endpoint }), EXIT.failed);
  assert.equal(o.err.join(''), 'mopilot: text\n');
  // the real endpoint reader: no app at that endpoint
  o = io();
  assert.equal(await main({ argv: ['chat', 'list'], env: { MOPILOT_CLI_ENDPOINT: '/nowhere/e.json' }, ...o }), EXIT.notRunning);
});

test('the mopilot executable runs main with this process’s argv and environment', () => {
  const bin = path.join(import.meta.dirname, '..', 'host/bin/mopilot.mjs');
  assert.equal(execFileSync(process.execPath, [bin, 'help'], { encoding: 'utf8' }), HELP);
  let code = 0;
  try {
    execFileSync(process.execPath, [bin, 'chat', 'list'], {
      env: { ...process.env, MOPILOT_CLI_ENDPOINT: '/nowhere/e.json' },
      stdio: 'pipe',
    });
  } catch (e: any) {
    code = e.status;
  }
  assert.equal(code, EXIT.notRunning);
});

test('chat new prints only the chat id on stdout, so $(mopilot chat new …) is the id; the access goes to stderr and into --json', async () => {
  const endpoint = () => ({ address: 'a', token: 't' });
  const send = async () => ({ chatId: 'c9', access: 'Approve for me', warning: 'Waiting to be sent.' });
  let o = io();
  assert.equal(await main({ argv: ['chat', 'new', '--harness', 'codex', 'hi'], env: {}, ...o, send, endpoint }), EXIT.ok);
  assert.equal(o.out.join(''), 'c9\n');
  assert.equal(o.err.join(''), 'Access: Approve for me\nWaiting to be sent.\n');
  o = io();
  assert.equal(await main({ argv: ['chat', 'new', '--harness', 'codex', 'hi', '--json'], env: {}, ...o, send, endpoint }), EXIT.ok);
  assert.deepEqual(JSON.parse(o.out.join('')), {
    ok: true,
    result: { chatId: 'c9', access: 'Approve for me', warning: 'Waiting to be sent.' },
  });
  assert.equal(o.err.join(''), '');
  o = io();
  await main({ argv: ['chat', 'new', '--harness', 'codex', 'hi'], env: {}, ...o, send: async () => ({ chatId: 'c1' }), endpoint });
  assert.deepEqual([o.out.join(''), o.err.join('')], ['c1\n', '']);
});

test('chat list names a harness whose chats it lacks on stderr, never among the rows, and in --json (#6568)', async () => {
  const endpoint = () => ({ address: 'a', token: 't' });
  const result = { chats: [{ id: 'c1', title: 'One' }], more: false, unavailable: [{ harness: 'claude', error: 'claude list timed out' }] };
  let o = io();
  assert.equal(await main({ argv: ['chat', 'list'], env: {}, ...o, send: async () => result, endpoint }), EXIT.ok);
  assert.deepEqual([o.out.join(''), o.err.join('')], ['c1\t\tOne\n', 'Missing: claude chats (claude list timed out)\n']);
  o = io();
  await main({ argv: ['chat', 'list', '--json'], env: {}, ...o, send: async () => result, endpoint });
  assert.deepEqual([JSON.parse(o.out.join('')), o.err.join('')], [{ ok: true, result }, '']);
  o = io();
  await main({ argv: ['chat', 'list'], env: {}, ...o, send: async () => ({ chats: [] }), endpoint });
  assert.equal(o.err.join(''), '');
});
