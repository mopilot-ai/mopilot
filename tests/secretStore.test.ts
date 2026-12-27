// Saved secrets: what is taken for a key, the vault's files and expiry, the request_secret card, its tool, IPC and wiring.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { detectSecret, handedOver, secretName, secretNote } from '../shared/secretShape.mjs';

const require = createRequire(import.meta.url);
const { createRedactor, formsOf, DOTS } = require('../shared/secretRedact.cjs');
const { createInbound } = require('../shared/secretInbound.cjs');
const { createSecretVault, KEEP_MS } = require('../electron/platform/secretVault.cjs');
const { createSecretRequests } = require('../electron/session/secretRequests.cjs');
const { registerSecretTools } = require('../electron/capabilities/tools/secretTools.cjs');
const { wireSecrets } = require('../electron/app/secretsWiring.cjs');
const ipc = require('../electron/app/ipc/secrets.cjs');

const KEY = 'sk-proj-Ab3dE9fGh1JkLm2NoPq4RsTu';
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (v: string) => Buffer.from(Buffer.from(v).map((b) => b ^ 0x5a)),
  decryptString: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a)).toString(),
};
const temp = () => mkdtempSync(path.join(tmpdir(), 'secrets-'));

test('a vendor key with a random body is a secret, with or without NAME=; public, short and ordinary text is not', () => {
  assert.deepEqual(detectSecret(`  ${KEY}\n`), { name: 'OPENAI_API_KEY', value: KEY });
  assert.deepEqual(detectSecret(`export MY_KEY="${KEY}"`), { name: 'MY_KEY', value: KEY });
  for (const text of [
    `NEXT_PUBLIC_KEY=${KEY}`,
    'pk_live_Ab3dE9fGh1JkLm2NoPq4',
    'sk-xxxxxxxxxxxxxxxxxxxx',
    'sk-abc',
    'sk-abcdefghijklmnopqrst',
    '3f2b9c1d4e5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c',
    '550e8400-e29b-41d4-a716-446655440000',
    `use ${KEY} please`,
    KEY + 'a'.repeat(600),
  ])
    assert.equal(detectSecret(text), null, text);
  assert.equal(secretName('my key-2!'), 'my_key_2_');
});

test('the note names each file and no value, and a handoff takes it out wherever it stands', () => {
  const note = secretNote([{ name: 'A', path: '/x y/A' }]);
  assert.match(note, /Saved secret A is in the file "\/x y\/A"/);
  assert.equal(handedOver(`> do it\n> ${note}\n`), '> do it\n>');
});

test('the value and its base64 and URL forms are replaced, deeply, and across streamed chunks', () => {
  const redactor = createRedactor();
  const same = { a: [KEY] };
  assert.equal(redactor.value(same), same);
  assert.equal(redactor.stream('k', 'x'), 'x');
  redactor.add('K', `${KEY}/+=`);
  const value = `${KEY}/+=`;
  for (const [form, kind] of [
    [value, ''],
    [encodeURIComponent(value), ' (URL)'],
    [Buffer.from(value).toString('base64'), ' (base64)'],
    [Buffer.from(`${value}\n`).toString('base64'), ' (base64)'],
  ])
    assert.equal(redactor.text(`a ${form} b`), `a K${kind} ${DOTS} b`, form);
  assert.ok(formsOf(value).size >= 4);
  const map = new Map();
  const kept = { n: 1, s: 'plain', map, list: ['plain'] };
  assert.equal(redactor.value(kept), kept);
  assert.deepEqual(redactor.value({ a: [value, 2], b: null }), { a: [`K ${DOTS}`, 2], b: null });
  const out = [redactor.stream('k', `is ${value.slice(0, 9)}`), redactor.stream('k', `${value.slice(9)} ok s`), redactor.flush('k')];
  assert.equal(out.join(''), `is K ${DOTS} ok s`);
  assert.equal(redactor.flush('k'), '');
});

test("each harness's messages arrive redacted, a split delta included", () => {
  const redactor = createRedactor();
  redactor.add('K', KEY);
  const inbound = createInbound(redactor);
  const [head, tail] = [KEY.slice(0, 8), KEY.slice(8)];
  const delta = (text: string) => ({ type: 'stream_event', event: { index: 0, delta: { text } } });
  const claude = [delta(head), delta(tail), delta('!')].map((m) => inbound.claude('c', m)[0].event.delta.text);
  assert.equal(claude.join(''), `K ${DOTS}!`);
  assert.equal(inbound.claude('c', { type: 'assistant', text: KEY })[0].text, `K ${DOTS}`);
  const codex = (d: string) => ({ method: 'item/commandExecution/outputDelta', params: { threadId: 't', itemId: 'i', delta: d } });
  assert.equal([head, tail, '.'].map((d) => inbound.codex(codex(d))[0].params.delta).join(''), `K ${DOTS}.`);
  assert.equal(inbound.codex({ id: 1, result: { out: KEY } })[0].result.out, `K ${DOTS}`);
  const chunk = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  const said = [chunk(head), chunk(tail), chunk(' s')].flatMap((u) => inbound.acp('a', u));
  said.push(...inbound.acp('a', { sessionUpdate: 'tool_call', title: KEY }));
  assert.equal(said.map((u) => u.content?.text ?? u.title).join(''), `K ${DOTS} sK ${DOTS}`);
  assert.deepEqual(inbound.acp('a', chunk('plain')), [chunk('plain')]);
  inbound.acp('a', chunk(head));
  assert.deepEqual(inbound.acpEnd('a'), [chunk(head)]);
});

test('the vault keeps the value encrypted, writes a 0600 file, and takes it away after a day, on archive and on delete', () => {
  const root = temp();
  let now = Date.now();
  const redactor = createRedactor();
  const open = () => createSecretVault({ root: () => root, safe: () => safe, redactor, now: () => now });
  const vault = open();
  const saved = vault.save('chat', 'API', KEY);
  assert.equal(readFileSync(saved.path, 'utf8'), KEY);
  assert.equal(statSync(saved.path).mode & 0o777, 0o600);
  assert.equal(statSync(path.dirname(saved.path)).mode & 0o777, 0o700);
  assert.ok(!readFileSync(path.join(root, 'index.json'), 'utf8').includes(KEY));
  assert.equal(redactor.text(KEY), `API ${DOTS}`);
  assert.deepEqual(vault.find('chat', 'API'), saved);
  assert.equal(vault.find('other', 'API'), null);
  assert.equal(vault.save('chat', 'API', `${KEY}2`).path, saved.path);
  assert.ok(!JSON.stringify(vault.list()).includes(KEY));

  // a message not sent yet: claimed by the chat its note goes to
  const unsent = vault.save(null, 'API', 'unsent-value');
  const second = vault.save(null, 'API', 'second-value');
  assert.notEqual(unsent.path, second.path);
  vault.claim('new', `see ${unsent.path}`);
  vault.claim('new', 'nothing');
  assert.equal(vault.find('new', 'API').id, unsent.id);

  now += KEEP_MS + 1000;
  const old = new Date(now - KEEP_MS - 5000);
  utimesSync(saved.path, old, old);
  vault.sweep();
  assert.ok(!existsSync(saved.path));
  assert.ok(!existsSync(second.path), 'never sent, so gone');
  assert.equal(vault.list().length, 2);
  vault.sweep();
  assert.equal(vault.use(saved.id).path, saved.path);
  assert.ok(existsSync(saved.path));
  assert.equal(vault.use('none'), null);
  vault.chatArchived('chat');
  assert.ok(!existsSync(saved.path));
  assert.equal(vault.chatDeleted('chat'), true);
  assert.equal(vault.chatDeleted('chat'), false);
  assert.equal(vault.remove(unsent.id), true);
  assert.deepEqual(vault.list(), []);

  // another start reads the index back into the redactor
  vault.save('c', 'B', 'later-value');
  const fresh = createRedactor();
  createSecretVault({ root: () => root, safe: () => safe, redactor: fresh }).load();
  assert.equal(fresh.text('later-value'), `B ${DOTS}`);
  writeFileSync(path.join(root, 'index.json'), 'broken');
  assert.throws(() => open().list(), 'an unreadable index is said to be one');
  open().save('c', 'B', 'later-value');
  const aside = readdirSync(root).filter((name) => name.includes('.unread-'));
  assert.deepEqual(
    aside.map((name) => readFileSync(path.join(root, name), 'utf8')),
    ['broken'],
    'and is never saved over: the next secret puts it aside',
  );
  assert.throws(() => createSecretVault({ root: temp, safe: () => null, redactor }).save('c', 'B', 'xxxx'), /encrypt/);
});

function cards() {
  const open = new Map<string, (v: unknown) => void>();
  const asked: any[] = [];
  let n = 0;
  const broker = {
    ask(chatId: string, kind: string, params: any) {
      const id = `card-${++n}`;
      asked.push({ id, chatId, kind, params });
      const p: any = new Promise((resolve) => open.set(id, resolve));
      p.id = id;
      return p;
    },
    answer(id: string, result: unknown) {
      const resolve = open.get(id);
      open.delete(id);
      resolve?.(result);
      return !!resolve;
    },
  };
  return { broker, asked, open };
}

test('request_secret: Save and Use saved give name and path, Decline holds for the turn, a new message declines', async () => {
  const redactor = createRedactor();
  const root = temp();
  const vault = createSecretVault({ root: () => root, safe: () => safe, redactor });
  const { broker, asked, open } = cards();
  const requests = createSecretRequests({ vault, broker: () => broker, harnessOf: () => 'claude' });
  const tools: any[] = [];
  registerSecretTools(
    { register: (t: any) => (tools.push(t), () => {}) },
    { owner: (ctx: any) => ctx.chat, onMachine: (id: string) => id === 'far', requests },
  );
  const call = (chat: string, args = { name: 'my key', reason: 'to call it' }) => tools[0].handler(args, { chat });

  const first = call('a');
  assert.deepEqual(asked[0].params, { harness: 'claude', name: 'my_key', reason: 'to call it', saved: false });
  assert.equal(requests.answer(asked[0].id, {}), false, 'nothing saved to use');
  assert.equal(requests.answer(asked[0].id, { value: KEY }), true);
  const given = await first;
  assert.equal(readFileSync(given.path, 'utf8'), KEY);
  assert.ok(!JSON.stringify([given, asked]).includes(KEY));
  assert.equal(requests.answer(asked[0].id, null), false);

  const again = call('a');
  assert.equal(asked[1].params.saved, true);
  requests.answer(asked[1].id, {});
  assert.equal((await again).path, given.path);

  const no = call('a', { name: 'T', reason: '' });
  requests.answer(asked[2].id, null);
  assert.equal((await no).declined, true);
  assert.equal((await call('a', { name: 'T', reason: '' })).declined, true);
  assert.equal(asked.length, 3, 'not asked again in this turn');
  requests.turnStarted('a');
  const newMessage = call('a', { name: 'T' } as any);
  requests.declinePending('b');
  requests.declinePending('a');
  assert.equal((await newMessage).declined, true);

  // the card went away unanswered: that is not a Decline
  requests.turnStarted('a');
  const gone = call('a', { name: 'T', reason: '' });
  broker.answer(asked.at(-1).id, null);
  await gone;
  void call('a', { name: 'T', reason: '' });
  assert.equal(asked.length, 6);
  assert.ok(open.size === 1);

  await assert.rejects(call('far'), /another machine/);
  await assert.rejects(call('a', { name: '', reason: '' }), /name/);
  const none = createSecretRequests({ vault, broker: () => undefined, harnessOf: () => 'x' });
  assert.equal(await none.request('a', 'Z', '', null), null);
});

test("the wiring: a send declines and claims, a turn start, archive and delete reach the vault, tools' arguments are redacted", async () => {
  const userData = temp();
  const sent: any[] = [];
  const got: any[] = [];
  const { broker, asked } = cards();
  const tools: any[] = [];
  const live: any = {
    controller: { send: (...a: any[]) => (sent.push(a), 'sent'), ref: () => ({ kind: 'codex' }) },
    computerUse: { broker },
    chats: { records: new Map() },
    chatDeletion: {},
    capabilities: { register: (t: any) => tools.push(t), invoke: (...a: any[]) => got.push(a) },
  };
  const { secrets } = require('../electron/platform/ports/secrets.cjs');
  const { installSecrets } = require('../electron/platform/ports/secrets.cjs');
  const before = installSecrets(() => safe);
  let sweep = () => {};
  try {
    assert.ok(secrets.safeStorage());
    wireSecrets({ live, userData, every: ((fn: () => void) => ((sweep = fn), { unref() {} })) as any });
    sweep();
    const saved = live.secrets.vault.save(null, 'W', 'wired-value');
    const request = live.secrets.requests.request('c', 'N', '', null);
    live.controller.send('c', { peer: true, opts: { human: true }, text: 'hello' });
    // a scheduled run, a heartbeat included, carries no mark of a person: the card stays
    live.controller.send('c', { text: 'run the check', opts: {} });
    live.controller.send('c', { text: 'from main', opts: { human: false } });
    assert.equal(asked.length, 1);
    assert.equal(await Promise.race([request, Promise.resolve('waiting')]), 'waiting');
    assert.equal(live.controller.send('c', { text: `use ${saved.path}`, opts: { human: true } }), 'sent');
    assert.equal(await request, null);
    assert.equal(live.secrets.vault.find('c', 'W').id, saved.id);
    live.controller.onStarting({ chatId: 'c' });
    live.capabilities.invoke('c', 's', 'send_message', { text: 'wired-value' }, {});
    assert.deepEqual(got[0][3], { text: `W ${DOTS}` });
    live.chats.onChange('c', { meta: {} });
    assert.ok(existsSync(saved.path));
    live.chats.onChange('c', { meta: { archived: 1 } });
    assert.ok(!existsSync(saved.path));
    live.chatDeletion.onDeleted({ chatId: 'c' });
    assert.deepEqual(live.secrets.vault.list(), []);
    // no keychain: the send still goes
    writeFileSync(path.join(userData, 'secrets', 'index.json'), 'broken');
    const other: any = { ...live, controller: { send: () => 'sent' }, capabilities: null, chats: {}, chatDeletion: {} };
    wireSecrets({ live: other, userData });
    assert.equal(other.controller.send('c', {}), 'sent');
    wireSecrets({ live: { ...other, controller: {} }, userData });
    // a chat of this Mac takes the tool, one of a Host does not
    const owned = { get: (chat: string) => ({ hostId: chat === 'far' ? 'h1' : 'local' }) };
    const here: any = {
      ...live,
      hostOwnership: owned,
      controller: {},
      chatDeletion: {},
      capabilities: { register: (t: any) => tools.push(t), invoke() {} },
    };
    here.chats = { records: new Map([['near', { meta: {}, segments: [{ kind: 'codex', nativeId: 'n' }] }]]) };
    wireSecrets({ live: here, userData: temp() });
    const tool = tools.at(-1);
    await assert.rejects(async () => tool.handler({ name: 'N' }, { chatId: 'none', segmentId: 'none' }), /own/);
    const { segmentKey } = require('../electron/platform/segmentOwner.cjs');
    // this Mac's chat gets a card: with no broker here, the answer is a no rather than "another machine"
    here.computerUse = undefined;
    const answer = await tool.handler({ name: 'N', reason: 'r' }, { chatId: 'near', segmentId: segmentKey('codex', 'n') });
    assert.equal(answer.declined, true);
  } finally {
    installSecrets(before);
  }
});

test('IPC takes values in and gives none back', async () => {
  const handlers: any = {};
  const live: any = {};
  ipc.register({ handle: (name: string, fn: any) => (handlers[name] = (...a: any[]) => fn({}, ...a)) } as any, { live } as any);
  assert.throws(() => handlers['secrets:list'](), /not ready/);
  const answers: any[] = [];
  const root = temp();
  live.secrets = {
    vault: createSecretVault({ root: () => root, safe: () => safe, redactor: createRedactor() }),
    requests: { answer: (...a: any[]) => answers.push(a) },
  };
  const [one] = handlers['secrets:save']('c', [{ name: 'a b', value: KEY }]);
  assert.equal(one.name, 'a_b');
  handlers['secrets:save'](null, [{ name: 'n', value: KEY }]);
  assert.throws(() => handlers['secrets:save']('c', 'no'), /No secrets/);
  for (const bad of [{}, { name: 'x' }, { name: 'x', value: '' }]) assert.throws(() => handlers['secrets:save']('c', [bad]), /needs/);
  handlers['secrets:answer']('id', { value: 'v' });
  handlers['secrets:answer']('id', { value: 3 });
  handlers['secrets:answer']('id', null);
  assert.deepEqual(answers, [
    ['id', { value: 'v' }],
    ['id', { value: undefined }],
    ['id', null],
  ]);
  const rows = handlers['secrets:list']();
  assert.deepEqual(
    rows.map((r: any) => r.chatId),
    ['c', null],
  );
  assert.ok(!JSON.stringify(rows).includes(KEY));
  assert.equal(handlers['secrets:remove'](one.id), true);
});
