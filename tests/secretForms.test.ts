// The forms a saved value comes out in (shared/secretRedact.cjs): each has a label that says what it stands for and can be turned
// back, a text cut inside a value hides the rest of it, and a stored label never means another value.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { createInbound } = require('../shared/secretInbound.cjs');
const { createSecretVault } = require('../electron/platform/secretVault.cjs');

const LONG = `test-key-${'Ab3dE9fGh1JkLm2NoPq4RsTuVw5XyZ'.repeat(4)}`.slice(0, 109);
const PEM = `-----BEGIN PRIVATE KEY-----\n${'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj'}\nq1w2e3r4\nshrt\n-----END PRIVATE KEY-----\n`;
const any = () => true;
const wrapped = (text: string, columns: number) =>
  Buffer.from(text)
    .toString('base64')
    .replace(new RegExp(`.{${columns}}`, 'g'), '$&\n');

test('a value escaped for JSON, a shell or an address, and base64 broken into lines, is replaced', () => {
  const redactor = createRedactor();
  const odd = `pa"ss\\w0rd'9x/é`;
  redactor.add('ODD', odd);
  redactor.add('LONG', LONG);
  assert.equal(redactor.text(JSON.stringify({ p: odd })), `{"p":"ODD (JSON) ${DOTS}"}`);
  assert.equal(redactor.text(`echo '${odd.replaceAll("'", "'\\''")}'`), `echo 'ODD (shell) ${DOTS}'`);
  assert.equal(redactor.text(`?p=${encodeURIComponent(odd)}&x`), `?p=ODD (URL) ${DOTS}&x`);
  assert.equal(redactor.text(odd), `ODD ${DOTS}`);
  for (const columns of [64, 76])
    for (const read of [LONG, `${LONG}\n`]) {
      const shown = redactor.text(wrapped(read, columns)).trimEnd().split('\n');
      assert.ok(shown.length > 1);
      for (const line of shown) assert.equal(line, `LONG (base64) ${DOTS}`, `${columns} columns`);
    }
  const bytes = Buffer.from(`${odd}\n`).toString('base64');
  const forUrls = bytes.replaceAll('+', '-').replaceAll('/', '_');
  for (const form of [bytes, bytes.replace(/=+$/, ''), forUrls]) assert.equal(redactor.text(`(${form})`), `(ODD (base64) ${DOTS})`);
  // what follows a value is not part of it
  assert.equal(redactor.text(`${LONG}==1`), `LONG ${DOTS}==1`);
});

test("a private key's lines are replaced one by one and whole, but not the marks around it", () => {
  const redactor = createRedactor();
  redactor.add('PEM', PEM);
  assert.equal(redactor.text(PEM), `PEM ${DOTS}\n`);
  const listed = PEM.split('\n').map((line, i) => `  ${i + 1}  ${line}`);
  const shown = redactor.text(listed.join('\n')).split('\n');
  assert.equal(shown[0], listed[0]);
  assert.equal(shown[1], `  2  PEM (line 2) ${DOTS}`);
  assert.equal(shown[3], `  4  PEM (line 4) ${DOTS}`);
  assert.equal(shown[4], listed[4], 'a line too short to be told from ordinary text');
  assert.equal(shown[5], listed[5]);
  const diff = PEM.split('\n').map((line) => `-${line}`);
  assert.deepEqual(
    diff.map((line) => redactor.reveal(redactor.text(line), any)),
    diff.map((text) => ({ text, lost: [] })),
  );
  assert.deepEqual(redactor.reveal(`-PEM ${DOTS}`, any).lost, ['PEM'], 'several lines would break the line they stand in');
});

test('every form but base64 is turned back exactly; what can not be is named and left', () => {
  const redactor = createRedactor();
  const odd = `pa"ss'w0rd/9`;
  redactor.add('ODD', odd);
  redactor.add('MY_ODD', 'another-value-1');
  const all = `a ${odd} b ${JSON.stringify(odd)} c ${encodeURIComponent(odd)} d ${odd.replaceAll("'", "'\\''")} another-value-1 X${odd}`;
  assert.notEqual(redactor.text(all), all);
  assert.deepEqual(redactor.reveal(redactor.text(all), any), { text: all, lost: [] });
  assert.deepEqual(
    redactor.reveal(`+MY_ODD ${DOTS}`, (form: string) => form === odd),
    { text: `+MY_ODD ${DOTS}`, lost: ['MY_ODD'] },
  );
  const encoded = redactor.text(Buffer.from(odd).toString('base64'));
  assert.deepEqual(redactor.reveal(`+${encoded}`, any), { text: `+${encoded}`, lost: ['ODD (base64)'] });
  for (const plain of ['no label', `Password ${DOTS}`, `${DOTS} at the start`, `(${DOTS}`])
    assert.deepEqual(redactor.reveal(plain, any), { text: plain, lost: [] });
});

test('a key of an object that holds a value is replaced too, the names of a protocol are not', () => {
  const redactor = createRedactor();
  redactor.add('K', 'result');
  redactor.add('Q', 'question-value-1');
  const answers = { 'Use question-value-1?': 'yes', result: 'question-value-1' };
  assert.deepEqual(redactor.value(answers), { [`Use Q ${DOTS}?`]: 'yes', result: `Q ${DOTS}` });
  const at = { when: new Date(0), list: ['x'] };
  assert.equal(redactor.value(at), at);
});

test('the start of a cut text that is the end of a value goes too', () => {
  const redactor = createRedactor();
  assert.equal(redactor.tail('anything'), 'anything');
  redactor.add('LONG', LONG);
  assert.equal(redactor.tail(`${LONG.slice(1)} and on`), `LONG ${DOTS} and on`);
  assert.equal(redactor.tail(`${LONG.slice(-4)}\nnext ${LONG}`), `LONG ${DOTS}\nnext LONG ${DOTS}`);
  assert.equal(redactor.tail(LONG.slice(-3)), LONG.slice(-3), 'three characters say nothing');
  assert.equal(redactor.tail(`${LONG} whole`), `LONG ${DOTS} whole`);
  // a cut inside a character
  const word = createRedactor();
  word.add('W', '\u00e9\u00e9-secret-word');
  assert.equal(word.tail('\ufffd\u00e9-secret-word.'), `\ufffdW ${DOTS}.`);
  // the end of one value is the start of another, which stands there whole
  const two = createRedactor();
  two.add('A', 'first-abcd');
  two.add('B', 'abcd-second');
  assert.ok(!two.tail('abcd-second.').includes('second'));
});

test('a value that begins with another one is streamed as one, and never in part', () => {
  const redactor = createRedactor();
  redactor.add('SHORT', 'hunter2-a');
  redactor.add('LONGER', 'hunter2-a-and-more');
  const say = (...chunks: string[]) => [...chunks.map((c) => redactor.stream('s', c)), redactor.flush('s')].join('');
  assert.equal(say('is hunter2', '-a', '-and', '-more.'), `is LONGER ${DOTS}.`);
  assert.equal(say('is hunter2-a', ' ok'), `is SHORT ${DOTS} ok`);
  assert.equal(say('is hunter2-a'), `is SHORT ${DOTS}`, 'held to the end, and still not in the clear');
  assert.equal(say('hunter2-a-and-moreh', 'at'), `LONGER ${DOTS}hat`);
  // its last letter begins another value: the whole one is not cut there
  redactor.add('ENDS', 'value-ends-h');
  assert.equal(redactor.stream('e', 'is value-ends-h'), `is ENDS ${DOTS}`);
  assert.equal(redactor.holding('e'), false);
});

test('two values of one name have two labels, and a label keeps its value over restarts, deletes and a lost index', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'secret-numbers-'));
  const safe = {
    isEncryptionAvailable: () => true,
    encryptString: (v: string) => Buffer.from(v).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
  };
  const open = () => {
    const redactor = createRedactor();
    return { redactor, vault: createSecretVault({ root: () => root, safe: () => safe, redactor }) };
  };
  const a = open();
  const first = a.vault.save('one', 'API', 'value-of-one');
  a.vault.save('two', 'API', 'value-of-two');
  a.vault.save('three', 'API', 'value-of-one');
  assert.equal(a.redactor.text('value-of-one value-of-two'), `API ${DOTS} API (2) ${DOTS}`);
  assert.equal(a.redactor.reveal(`API ${DOTS} API (2) ${DOTS}`, any).text, 'value-of-one value-of-two');
  // saved again in another order: the numbers stay
  a.vault.save('one', 'API', 'value-of-one');
  let next = open();
  next.vault.load();
  assert.equal(next.redactor.text('value-of-one value-of-two'), `API ${DOTS} API (2) ${DOTS}`);
  next.vault.remove(first.id);
  next.vault.chatDeleted('three');
  assert.equal(next.redactor.reveal(`API ${DOTS}`, any).text, 'value-of-one', 'known until MoPilot quits');
  next = open();
  next.vault.save('four', 'API', 'value-of-four');
  assert.equal(next.redactor.text('value-of-four'), `API (3) ${DOTS}`, 'no number is given twice');
  assert.deepEqual(next.redactor.reveal(`API ${DOTS}`, any), { text: `API ${DOTS}`, lost: ['API'] });
  const file = path.join(root, 'labels.json');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { API: 3 });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  // the index of another key: its labels are still a secret's
  writeFileSync(path.join(root, 'index.json'), 'broken');
  next = open();
  assert.throws(() => next.vault.load());
  assert.deepEqual(next.redactor.reveal(`API (2) ${DOTS}`, any).lost, ['API (2)']);
  writeFileSync(file, 'broken');
  next = open();
  next.vault.save('five', 'API', 'value-of-five');
  assert.equal(next.redactor.text('value-of-five'), `API ${DOTS}`);
});

test("an ACP thought ends before the reply starts, and a part of Codex's reasoning before the next", () => {
  const redactor = createRedactor();
  const inbound = createInbound(redactor);
  redactor.add('K', 'sk-value-123456');
  const chunk = (sessionUpdate: string, text: string) => ({ sessionUpdate, content: { type: 'text', text } });
  const said = [
    chunk('agent_thought_chunk', 'I should list the files'),
    chunk('agent_message_chunk', 'Here is the answers'),
    chunk('agent_thought_chunk', 'done'),
  ].flatMap((u) => inbound.acp('a', u));
  assert.deepEqual(
    said.map((u) => [u.sessionUpdate.slice(6, 13), u.content.text]),
    [
      ['thought', 'I should list the file'],
      ['thought', 's'],
      ['message', 'Here is the answer'],
      ['message', 's'],
      ['thought', 'done'],
    ],
  );
  const codex = (kind: string, delta: string, at: object) =>
    inbound.codex({ method: `item/reasoning/${kind}/delta`, params: { threadId: 't', itemId: 'i', delta, ...at } });
  for (const [kind, key] of [
    ['summaryText', 'summaryIndex'],
    ['text', 'contentIndex'],
  ]) {
    const out = [...codex(kind, 'Listing files', { [key]: 0 }), ...codex(kind, 'Reading', { [key]: 1 })];
    assert.deepEqual(
      out.map((m: any) => [m.params[key], m.params.delta]),
      [
        [0, 'Listing file'],
        [0, 's'],
        [1, 'Reading'],
      ],
    );
  }
});
