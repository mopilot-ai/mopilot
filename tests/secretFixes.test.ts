// Saved secrets, the review's cases: tools that act get the value, held stream text is given at its end.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { createInbound } = require('../shared/secretInbound.cjs');
const { wireSecrets } = require('../electron/app/secretsWiring.cjs');
const { redactor: appRedactor } = require('../shared/secretRedact.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');

const temp = () => mkdtempSync(path.join(tmpdir(), 'secrets-fix-'));

test('a tool that types or runs gets the value; a tool that keeps or shows text gets name and dots', () => {
  const got: any[] = [];
  const live: any = { controller: {}, chats: {}, chatDeletion: {}, capabilities: { register() {}, invoke: (...a: any[]) => got.push(a) } };
  appRedactor.add('STRIPE_KEY', 'sk_live_value_for_tools');
  wireSecrets({ live, userData: temp(), every: (() => ({ unref() {} })) as any });
  const args = { text: 'sk_live_value_for_tools' };
  const acts = ['browser_type', 'chrome_form_input', 'computer_type', 'desktop_type', 'ios_simulator_control', 'run_in_terminal'];
  // another server's tool behind the gateway, the other emulator, and the older names
  acts.push('mcp_github_create_secret', 'android_emulator_control', 'this_mac_control', 'sage_browser_type');
  for (const tool of acts) live.capabilities.invoke('c', 's', tool, args, {});
  assert.ok(got.every((a) => a[3] === args));
  for (const tool of ['send_message', 'set_session_title', 'create_scheduled_task']) live.capabilities.invoke('c', 's', tool, args, {});
  for (const a of got.slice(-3)) assert.deepEqual(a[3], { text: `STRIPE_KEY ${DOTS}` });
});

test("what takes the place of the registry class's invoke after the wiring runs, for tools that act and tools that show", async () => {
  const live: any = { controller: {}, chats: {}, chatDeletion: {}, capabilities: new Registry() };
  for (const name of ['browser_get_page_text', 'read_chat'])
    live.capabilities.register({ name, policy: 'observe', handler: async () => 'an answer' });
  wireSecrets({ live, userData: temp(), every: (() => ({ unref() {} })) as any });
  const before = Registry.prototype.invoke;
  const held: string[] = [];
  Registry.prototype.invoke = function (...args: any[]) {
    held.push(args[2]);
    return before.apply(this, args);
  };
  try {
    for (const name of ['browser_get_page_text', 'read_chat']) assert.equal((await live.capabilities.invoke('c', 's', name, {})).ok, true);
  } finally {
    Registry.prototype.invoke = before;
  }
  assert.deepEqual(held, ['browser_get_page_text', 'read_chat']);
});

test("an approval's answer runs what the agent asked, not the card's redacted copy", () => {
  const redactor = createRedactor();
  const asked = { command: 'curl -H sk-value-123456', description: 'call', questions: [{ q: 'ok' }] };
  const none = { behavior: 'allow', updatedInput: asked };
  const about = { updatedInput: asked };
  assert.equal(redactor.restore(about, none), none);
  redactor.add('K', 'sk-value-123456');
  assert.deepEqual(redactor.restore(about, { behavior: 'deny' }), { behavior: 'deny' });
  const card = redactor.value(asked);
  assert.notEqual(card.command, asked.command);
  const answer = redactor.restore(about, { behavior: 'allow', updatedInput: { ...card, description: 'edited', answers: {} } });
  assert.deepEqual(answer.updatedInput, { ...asked, description: 'edited', answers: {} });
  assert.deepEqual(redactor.restore(undefined, none).updatedInput, asked);
});

test('a Codex tool call runs with what the agent wrote; its approval requests are redacted', () => {
  const redactor = createRedactor();
  redactor.add('K', 'sk-value-123456');
  const inbound = createInbound(redactor);
  const call = { id: 1, method: 'item/tool/call', params: { tool: 'browser_type', arguments: { text: 'sk-value-123456' } } };
  assert.deepEqual(inbound.codex(call), [call]);
  const ask = { id: 2, method: 'item/commandExecution/requestApproval', params: { command: 'echo sk-value-123456' } };
  assert.equal(inbound.codex(ask)[0].params.command, `echo K ${DOTS}`);
  assert.equal(
    inbound.codexInto(ask, (m: any) => m.id),
    2,
  );
});

test("text held back at a block's or a turn's end is given then, and never glued onto the next reply", () => {
  const redactor = createRedactor();
  redactor.add('K', 'sk-value-123456');
  const inbound = createInbound(redactor);
  const delta = (text: string, index = 0, parent: string | null = null) => ({
    type: 'stream_event',
    parent_tool_use_id: parent,
    event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text } },
  });
  const event = (type: string) => ({ type: 'stream_event', event: { type, index: 0 } });
  const textOf = (out: any[]) => out.map((m) => m.event?.delta?.text ?? '').join('');
  for (const ending of [{ type: 'assistant' }, event('content_block_stop'), event('message_stop'), { type: 'result' }]) {
    assert.equal(textOf(inbound.claude('a', delta('See the results'))), 'See the result');
    const out = inbound.claude('a', ending);
    assert.equal(textOf(out), 's');
    assert.equal(out[0].event.delta.type, 'text_delta');
    assert.equal(textOf(inbound.claude('a', delta('Done'))), 'Done');
  }
  // a sub-agent's block of the same number is its own stream, and another message does not end it
  inbound.claude('a', delta('has s', 0, 'tool-1'));
  assert.deepEqual(inbound.claude('a', { type: 'assistant' }), [{ type: 'assistant' }]);
  assert.equal(textOf(inbound.claude('a', delta('Done'))), 'Done');
  assert.equal(textOf(inbound.claude('a', { type: 'result' })), 's');
  // a reply cut off with no end of its own is dropped when the next one starts
  inbound.claude('a', delta('has s'));
  inbound.claude('a', event('message_start'));
  assert.equal(textOf(inbound.claude('a', delta('Done'))), 'Done');

  const codex = (method: string, params: object) => inbound.codex({ method, params: { threadId: 't', ...params } });
  for (const [method, params] of [
    ['item/completed', { item: { id: 'i' } }],
    ['turn/completed', {}],
  ] as const) {
    assert.equal(codex('item/agentMessage/delta', { itemId: 'i', delta: 'See the results' })[0].params.delta, 'See the result');
    const out = codex(method, params);
    assert.deepEqual(
      out.map((m: any) => [m.method, m.params.delta]),
      [
        ['item/agentMessage/delta', 's'],
        [method, undefined],
      ],
    );
  }
});

test("a session's messages come through redacted, in order", async () => {
  const redactor = createRedactor();
  redactor.add('K', 'sk-value-123456');
  const source = (async function* () {
    yield { type: 'assistant', text: 'sk-value-123456' };
  })();
  const out: any[] = [];
  for await (const msg of createInbound(redactor).claudeStream('k', source)) out.push(msg);
  assert.deepEqual(out, [{ type: 'assistant', text: `K ${DOTS}` }]);
});

const { createSecretVault, KEEP_MS } = require('../electron/platform/secretVault.cjs');
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (v: string) => Buffer.from(Buffer.from(v).map((b) => b ^ 0x5a)),
  decryptString: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a)).toString(),
};

test('no secret of a message is written over another: one name, in either case, with two values gets a number', () => {
  const root = temp();
  const vault = createSecretVault({ root: () => root, safe: () => safe, redactor: createRedactor() });
  const read = (list: { name: string; path: string }[]) => list.map((s) => [s.name, readFileSync(s.path, 'utf8')]);
  for (const chat of ['chat', null]) {
    const saved = vault.saveAll(chat, [
      { name: 'TOKEN', value: 'live-value' },
      { name: 'token', value: 'test-value' },
    ]);
    assert.deepEqual(read(saved), [
      ['TOKEN', 'live-value'],
      ['token_2', 'test-value'],
    ]);
    assert.notEqual(saved[0].path.toLowerCase(), saved[1].path.toLowerCase());
  }
  // a later message: the same value is the same file, another one does not replace it
  assert.deepEqual(read(vault.saveAll('chat', [{ name: 'Token', value: 'live-value' }])), [['TOKEN', 'live-value']]);
  assert.deepEqual(read(vault.saveAll('chat', [{ name: 'TOKEN', value: 'third-value' }])), [['TOKEN_3', 'third-value']]);
  const long = 'A'.repeat(64);
  vault.save('chat', long, 'long-one');
  assert.equal(vault.saveAll('chat', [{ name: long, value: 'long-two' }])[0].name, `${'A'.repeat(62)}_2`);
  // the card's Save replaces what the name held, in either case
  assert.deepEqual(read([vault.save('chat', 'tOkEn', 'rotated-value')]), [['TOKEN', 'rotated-value']]);
  assert.equal(vault.find('chat', 'token').name, 'TOKEN');
});

test('a file read through the day stays for a day after its last read', () => {
  const root = temp();
  let now = Date.now();
  const open = () => createSecretVault({ root: () => root, safe: () => safe, redactor: createRedactor(), now: () => now });
  const vault = open();
  const { path: file } = vault.save('c', 'DAILY', 'daily-value');
  const saved = now;
  // two reads a day apart, the disk moving the access time only the first time after each change of it
  for (const hours of [20, 40]) {
    const { atime, mtime } = statSync(file);
    assert.ok(atime <= mtime, 'armed: the next read is seen');
    utimesSync(file, new Date(saved + hours * 3_600_000), mtime);
    now = saved + (hours + 1) * 3_600_000;
    vault.sweep();
    assert.ok(existsSync(file));
    assert.equal(open().list()[0].usedAt, saved + hours * 3_600_000, 'the last use is kept');
  }
  now = saved + 40 * 3_600_000 + KEEP_MS + 1;
  vault.sweep();
  assert.ok(!existsSync(file));
});

test('a real read of the file is seen by the next sweep', async () => {
  const root = temp();
  const vault = createSecretVault({ root: () => root, safe: () => safe, redactor: createRedactor(), now: () => Date.now() });
  const { path: file } = vault.save('c', 'R', 'read-value');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const before = vault.list()[0].usedAt;
  readFileSync(file);
  vault.sweep();
  // a disk mounted noatime keeps the time of saving
  assert.ok(vault.list()[0].usedAt >= before);
  if (process.platform === 'darwin') assert.ok(vault.list()[0].usedAt > before);
});

test('a declined name is not asked again in the turn, in either case', async () => {
  const { createSecretRequests } = require('../electron/session/secretRequests.cjs');
  const asked: unknown[] = [];
  const broker = {
    ask: (...a: unknown[]) => (asked.push(a), Object.assign(Promise.resolve({ decision: 'decline' }), { id: 'x' })),
  };
  const vault = { find: () => null };
  const one = createSecretRequests({ vault, broker: () => broker, harnessOf: () => 'claude' });
  await one.request('c', 'TOKEN', '', null);
  await one.request('c', 'token', '', null);
  assert.equal(asked.length, 1);
});

test('a saved secret is handed to another chat by its id, which keeps its own copy of it', () => {
  const ipc = require('../electron/app/ipc/secrets.cjs');
  const handlers: any = {};
  const root = temp();
  const vault = createSecretVault({ root: () => root, safe: () => safe, redactor: createRedactor() });
  const live = { secrets: { vault } };
  ipc.register({ handle: (name: string, fn: any) => (handlers[name] = (...a: any[]) => fn({}, ...a)) }, { live });
  vault.save('a', 'DB', 'db-value-1');
  const [row] = handlers['secrets:list']();
  const [given] = handlers['secrets:save']('b', [{ name: 'DB', from: row.id }]);
  assert.equal(readFileSync(given.path, 'utf8'), 'db-value-1');
  assert.equal(vault.chatDeleted('a'), true);
  assert.ok(existsSync(given.path));
  assert.throws(() => handlers['secrets:save']('b', [{ name: 'DB', from: row.id }]), /was deleted/);
});

test('with the index unreadable, secret files still go with their chat and after a day', () => {
  const root = temp();
  let now = Date.now();
  let locked = false;
  const keychain = {
    ...safe,
    decryptString: (b: Buffer) => {
      if (locked) throw new Error('locked');
      return safe.decryptString(b);
    },
  };
  const open = () => createSecretVault({ root: () => root, safe: () => keychain, redactor: createRedactor(), now: () => now });
  const first = open();
  const deleted = first.save('gone', 'A', 'value-of-a').path;
  const archived = first.save('shelved', 'B', 'value-of-b').path;
  const old = first.save('kept', 'C', 'value-of-c').path;
  locked = true;
  const vault = open();
  assert.throws(() => vault.chatDeleted('gone'), /locked/);
  assert.ok(!existsSync(deleted));
  assert.throws(() => vault.chatArchived('shelved'), /locked/);
  assert.ok(!existsSync(archived));
  assert.throws(() => vault.sweep(), /locked/);
  assert.ok(existsSync(old));
  now += KEEP_MS + 60_000;
  assert.throws(() => vault.sweep(), /locked/);
  assert.ok(!existsSync(old));
});

test('an index another key wrote is put aside for the next secret; one that waits for the keychain still refuses', () => {
  const root = temp();
  const now = Date.now();
  let state: 'ours' | 'locked' | 'another key' = 'ours';
  const keychain = {
    ...safe,
    decryptString: (b: Buffer) => {
      if (state === 'another key' && b.equals(before)) throw new Error('wrong key');
      return safe.decryptString(b);
    },
  };
  const open = () =>
    createSecretVault({ root: () => root, safe: () => (state === 'locked' ? null : keychain), redactor: createRedactor(), now: () => now });
  open().save('c', 'OLD', 'value-of-old');
  const index = path.join(root, 'index.json');
  const written = readFileSync(index, 'utf8');
  const before = Buffer.from(JSON.parse(written).data, 'base64');
  state = 'locked';
  assert.throws(() => open().saveAll('c', [{ name: 'NEW', value: 'value-of-new' }]));
  assert.equal(readFileSync(index, 'utf8'), written, 'a locked keychain changes nothing');
  state = 'another key';
  const vault = open();
  assert.throws(() => vault.list(), /wrong key/);
  const [saved] = vault.saveAll('c', [{ name: 'NEW', value: 'value-of-new' }]);
  assert.equal(readFileSync(saved.path, 'utf8'), 'value-of-new');
  assert.equal(readFileSync(`${index}.unread-${now}`, 'utf8'), written, 'the old one is kept beside it');
  assert.deepEqual(
    open()
      .list()
      .map((s: any) => s.name),
    ['NEW'],
  );
});

test('a file no record owns, left by a write cut short, goes after a day', () => {
  const root = temp();
  let now = Date.now();
  const vault = createSecretVault({ root: () => root, safe: () => safe, redactor: createRedactor(), now: () => now });
  vault.sweep();
  const { path: file } = vault.save('c', 'E', 'value-of-e');
  const left = `${file}.1234.tmp`;
  writeFileSync(left, 'value-of-e');
  vault.sweep();
  assert.ok(existsSync(left));
  now += KEEP_MS + 60_000;
  vault.sweep();
  assert.ok(!existsSync(left));
});
