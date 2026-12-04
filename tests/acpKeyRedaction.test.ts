// A saved or typed sign-in key never leaves its harness's process in what it says: stderr (also cut across writes), the errors it answers with, and the reason it didn't start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fakeSpawn } from './support/electron-acp-fake.ts';

const require = createRequire(import.meta.url);
const { createRedactor } = require('../electron/harness/acp/redact.cjs');
const { AcpAgent } = require('../electron/harness/acp/agent.cjs');
const { tryTypedKey } = require('../electron/harness/acp/signin.cjs');
const { startAgent } = require('../electron/harness/acp/launch.cjs');
const { ServeProcess } = require('../electron/harness/opencode/native/process.cjs');
const { nativeOptions } = require('../electron/harness/acp/native.cjs');
const { quirks } = require('../electron/harness/quirks/index.cjs');

const KEY = 'zk-live-0123456789';
const MARK = '[REDACTED:key]';
const tick = () => new Promise((r) => setImmediate(r));

test('a value is hidden whole or cut anywhere across two chunks; other text passes unchanged', () => {
  for (let cut = 1; cut < KEY.length; cut++) {
    const r = createRedactor([KEY]);
    const out = r.push(`bad key ${KEY.slice(0, cut)}`) + r.push(`${KEY.slice(cut)} refused\n`) + r.end();
    assert.equal(out, `bad key ${MARK} refused\n`, `cut at ${cut}`);
  }
  const r = createRedactor([KEY, `${KEY}-long`, 'tiny', KEY, 7 as any]);
  assert.equal(r.push(`${KEY}-long and tiny`) + r.end(), `${MARK} and tiny`, 'the longer value goes whole; a short one is no key');
  const short = createRedactor([KEY]);
  assert.equal(short.push('ends z'), 'ends ');
  assert.equal(short.end(), 'z', 'a few characters that only looked like a start come out at the end');
  const cutOff = createRedactor([KEY]);
  assert.equal(cutOff.push(`said ${KEY.slice(0, 10)}`) + cutOff.end(), `said ${MARK}`);
  const none = createRedactor();
  assert.equal(none.push(Buffer.from(KEY)) + none.end(), KEY);
  const untouched = { message: KEY };
  assert.equal(none.error(untouched).message, KEY);
});

test('values that overlap, whole or cut, leave no part behind', () => {
  const r = createRedactor(['abcdef', 'abcdefXYZ123']);
  assert.equal(r.push('k=abcdefXY') + r.push('Z123 done') + r.end(), `k=${MARK} done`);
  const crossed = createRedactor(['123456', '456789']);
  assert.equal(crossed.push('x123456') + crossed.push('789y') + crossed.end(), `x${MARK}y`);
});

test('after the process ended, a late chunk says nothing: it may be the rest of a value', () => {
  const r = createRedactor([KEY]);
  const first = r.push(`key ${KEY.slice(0, 12)}`) + r.end();
  assert.equal(first + r.push(`${KEY.slice(12)}\n`), `key ${MARK}`);
  const plain = createRedactor();
  plain.end();
  assert.equal(plain.push('late'), 'late', 'with nothing to hide, nothing changes');
});

test('a value in an error’s detail is hidden before the words are cut short', async () => {
  const { agent, end } = agentWith([KEY], {
    authenticate: () => {
      throw Object.assign(new Error('Internal error'), { code: -32603, data: `${'x'.repeat(285)} ${KEY}` });
    },
  });
  await agent.initialize();
  await assert.rejects(agent.request('authenticate', { methodId: 'api-key' }), (error: Error) => {
    assert.ok(!error.message.includes(KEY.slice(0, 8)), error.message);
    return true;
  });
  end();
});

test('an error loses the value from its words and its detail and stays the same object', () => {
  const r = createRedactor([KEY]);
  const error = Object.assign(new Error(`key ${KEY} refused`), {
    code: -32000,
    said: KEY,
    data: { tried: [KEY, 1, null] },
  });
  assert.equal(r.error(error), error);
  assert.deepEqual([error.message, error.said, error.data, error.code], [`key ${MARK} refused`, MARK, { tried: [MARK, 1, null] }, -32000]);
  assert.ok(!String(error.stack).includes(KEY));
  assert.equal(r.error('text'), 'text');
  assert.equal(r.error(null), null);
});

const agentWith = (secrets: string[], handlers = {}) => {
  const fake = fakeSpawn(handlers);
  // no pid: nothing here may signal a real process
  const agent = new AcpAgent({
    harness: 'zai',
    command: 'zai',
    env: {},
    cwd: '/',
    spawnFn: (command: string, args: string[], options: object) => Object.assign(fake.spawnFn(command, args, options), { pid: undefined }),
    secrets,
    onRequest: async () => null,
  });
  agent.start();
  const proc = fake.procs[0] as any;
  /** The process ends by itself, its output read to the end. */
  const end = () => {
    proc.exit(1);
    proc.stdout.emit('end');
  };
  return { agent, proc, end };
};

test('an agent echoing its key on stderr or in an error repeats it nowhere', async () => {
  const { agent, proc, end } = agentWith([KEY], {
    authenticate: () => {
      throw Object.assign(new Error(`invalid key ${KEY}`), { code: -32000 });
    },
  });
  const heard: string[] = [];
  agent.on('stderr', (text: string) => heard.push(text));
  await agent.initialize();
  proc.stderr.emit('data', `using ${KEY.slice(0, 5)}`);
  proc.stderr.emit('data', `${KEY.slice(5)}\n`);
  await tick();
  await assert.rejects(agent.request('authenticate', { methodId: 'api-key' }), (error: Error) => {
    assert.ok(!error.message.includes(KEY));
    assert.match(error.message, /invalid key \[REDACTED:key\]/);
    return true;
  });
  // one cut off by the exit
  proc.stderr.emit('data', `last ${KEY.slice(0, 12)}`);
  await tick();
  const exited = new Promise<any>((r) => agent.once('exit', r));
  end();
  const info = await exited;
  assert.equal(info.stderr, `using ${MARK}\nlast ${MARK}`);
  assert.ok(!heard.join('').includes(KEY.slice(0, 12)));
  assert.equal(agent.stderr.text, info.stderr);
});

test('a try with a typed key hides it, and every saved one, from the failure', async () => {
  const typed = 'typed-key-abcdef';
  const fake = fakeSpawn({
    authenticate: () => {
      throw new Error(`refused ${typed} not ${KEY}`);
    },
  });
  const host = {
    quirksOf: () => quirks('gemini'),
    resolveBin: async () => '/bin/zai',
    envOf: () => ({}),
    secretsFn: () => [KEY],
    network: async (env: object) => env,
    cwd: '/',
    dataDir: '/tmp',
    spawnFn: fake.spawnFn,
  };
  await assert.rejects(
    tryTypedKey(host, 'gemini', 'api-key', { Z_KEY: typed, Z_BASE_URL: 'https://z.example' }, new AbortController().signal),
    (error: Error) => {
      assert.ok(!error.message.includes(typed) && !error.message.includes(KEY), error.message);
      return true;
    },
  );
  const secretsFn = () => [];
  assert.equal(nativeOptions({ secretsFn }).secretsFn, secretsFn);
});

test('a harness’s own server keeps the key out of its stderr too', async () => {
  const child: any = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: () => {},
    pid: undefined,
  });
  const server = new ServeProcess({
    command: 'opencode',
    env: {},
    cwd: '/',
    spawnFn: () => child,
    secrets: [KEY],
  });
  const heard: string[] = [];
  server.on('stderr', (text: string) => heard.push(text));
  const started = server.start();
  child.stderr.write(`auth ${KEY} rejected\nkey ${KEY.slice(0, 9)}`);
  await tick();
  child.emit('error', new Error('boom'));
  await assert.rejects(started, /boom/);
  assert.equal(server.exited.stderr, `auth ${MARK} rejected\nkey ${MARK}`);
  assert.ok(!heard.join('').includes(KEY.slice(0, 9)));
});

test('a harness that fails to start while echoing its key keeps it out of why it didn’t', async () => {
  const fake = fakeSpawn({
    initialize: () => {
      throw new Error(`cannot use ${KEY}`);
    },
  });
  const host = {
    quirksOf: () => ({ label: 'Fake', bins: ['fake'], args: [], env: {} }),
    envOf: () => ({}),
    mcpEnvOf: () => ({}),
    resolveBin: async () => process.execPath,
    admittedFn: async () => null,
    secretsFn: () => [KEY],
    nativeOn: () => false,
    cwd: '/',
    dataDir: '/tmp',
    // no pid: nothing here may signal a real process
    spawnFn: (command: string, args: string[], options: object) => Object.assign(fake.spawnFn(command, args, options), { pid: undefined }),
    onAgentExit: () => {},
    chats: new Map(),
  };
  await assert.rejects(startAgent(host, 'fake'), (error: Error) => {
    assert.ok(!error.message.includes(KEY), error.message);
    assert.match(error.message, /didn't start: cannot use \[REDACTED:key\]/);
    return true;
  });
  (fake.procs[0] as any).exit(1);
  (fake.procs[0] as any).stdout.emit('end');
});
