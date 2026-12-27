// What is covered and what is not: a value that can be told from a word, never a label again, never the person's own words, and
// never a field the app works with. Undo reads what git reads.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { setup as codexAdapter } from './support/codex-adapter/fixture.ts';
import { messageOf } from '../src/store/failedTurnRetry.ts';
import { canHide } from '../shared/secretShape.mjs';

const require = createRequire(import.meta.url);
const { redactor, createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { inbound } = require('../shared/secretInbound.cjs');
const { register } = require('../electron/app/ipc/files.cjs');
const { TurnChanges } = require('../electron/session/turnChanges.cjs');
const { chatFolderGuard } = require('../electron/session/chatFolderGuard.cjs');
const { createSessionList } = require('../electron/harness/claude/sessionList.cjs');
const { createTranscripts } = require('../electron/harness/claude/transcripts.cjs');
const { openHistory } = require('../electron/platform/claudeHistory.cjs');
const { wireSecrets } = require('../electron/app/secretsWiring.cjs');
const { patchWithValues } = require('../electron/app/secretPatch.cjs');
const acpIpc = require('../electron/harness/acp/ipc.cjs');

const temp = (name: string) => mkdtempSync(path.join(tmpdir(), `secret-${name}-`));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const run = async (cmd: string, args: string[], { cwd }: { cwd: string }) => {
  try {
    return { ok: true, code: 0, stdout: execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: 'pipe' }), stderr: '' };
  } catch (error: any) {
    return { ok: false, code: error.status, stdout: String(error.stdout), stderr: String(error.stderr) };
  }
};
const handlers = new Map<string, (...a: any[]) => any>();
register({ handle: (name: string, fn: any) => handlers.set(name, fn) }, { run, live: {}, app: { getPath: () => tmpdir() } } as any);
const applyPatch = (cwd: string, patch: string, reverse: boolean) => handlers.get('git:applyPatch')!({}, cwd, patch, reverse, 'other chat');
/** A folder with `file` changed from `before` to `after`, and git's own diff of it. */
function changed(name: string, before: string, after: string) {
  const cwd = temp('diff');
  git(cwd, 'init', '-q');
  const file = path.join(cwd, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, before);
  git(cwd, 'add', '.');
  writeFileSync(file, after);
  return { cwd, file, diff: git(cwd, 'diff') };
}

const KEY = 'sk-proj-Ab3dEf6hIj9kLm2nOp5q';
redactor.add('db_password1', 'password1');
redactor.add('DB_PASSWORD', 'postgres_dev');
redactor.add('OPENAI_API_KEY', KEY);

test('only a value that can be told from a word or a number is looked for in output', () => {
  const words = [
    'postgres',
    'password',
    'PASSWORD',
    'hunter2',
    'abc12',
    '123456789012345',
    'correcthorsebat',
    '\u043f\u0430\u0440\u043e\u043b\u044c\u043f\u0430',
  ];
  const told = ['password1', 'Postgres', 'pass-word', '1234567890123456', 'correcthorsebatt', 'two\nlines'];
  const r = createRedactor();
  for (const [i, value] of [...words, ...told].entries()) r.add(`S${i}`, value);
  for (const value of words) {
    assert.equal(canHide(value), false, value);
    for (const form of [value, Buffer.from(value).toString('base64')]) assert.equal(r.text(`is ${form}.`), `is ${form}.`);
  }
  for (const [i, value] of told.entries()) {
    assert.equal(canHide(value), true, value);
    assert.equal(r.text(`is ${value}.`), `is S${words.length + i} ${DOTS}.`);
  }
});

/** Numbers that look random and are the same in every run. */
function dice(seed: number) {
  let x = seed;
  const below = (n: number) => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return Math.floor((x / 2147483648) * n);
  };
  const pick = <T>(from: ArrayLike<T>) => from[below(from.length)];
  const word = (letters: string, least: number, most: number) =>
    Array.from({ length: least + below(most - least + 1) }, () => pick(letters)).join('');
  return { below, pick, word };
}

test('covering twice is covering once, and what was covered can be read back, whatever the names, values and texts', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const { below, pick, word } = dice(seed);
    const r = createRedactor();
    // few letters, so names, values and texts hold each other all the time
    const values: string[] = [];
    const names: string[] = [];
    for (let i = 0; i < 4; i++) {
      const value = `${pick(['', ...values, ...names])}${word('aB1_', 6, 9)}${pick(['', '"x', "'", '/ ', '1a'])}`;
      const name = `${pick(['', 'a', ...names, ...values.filter((v) => /^\w+$/.test(v))])}${word('aB1_', 1, 3)}`;
      values.push(value);
      names.push(name);
      r.add(name, value);
    }
    const forms = values.flatMap((v) => [v, JSON.stringify(v).slice(1, -1), encodeURIComponent(v), v.replaceAll("'", "'\\''")]);
    const plain = () => pick(['', ' ', 'a', '_', 'B1', '\u2022', ' (2)', '(', '. ', '\n', ...names]);
    const text = Array.from({ length: 1 + below(12) }, () => (below(2) ? pick(forms) : plain())).join('');
    const once = r.text(text);
    assert.equal(r.text(once), once, `seed ${seed}: ${JSON.stringify(text)}`);
    assert.deepEqual(
      r.reveal(once, () => true),
      { text, lost: [] },
      `seed ${seed}: ${JSON.stringify(once)}`,
    );
    // an agent's own words in the shape of a label, in any place
    const labelled = Array.from({ length: 8 }, () =>
      pick([text, `${pick(names)} ${DOTS}`, `${pick(names)} (JSON) ${DOTS}`, DOTS, 'x']),
    ).join('');
    const covered = r.text(labelled);
    assert.equal(r.text(covered), covered, `seed ${seed}: ${JSON.stringify(labelled)}`);
  }
});

test('a label stays as it is, also when it comes in pieces, and what only looks like one does not', () => {
  const r = createRedactor();
  r.add('db_password1', 'password1');
  r.reserve('old_password1', 1);
  const once = `url = postgres://app:db_password1 ${DOTS}@localhost`;
  assert.equal(r.text('url = postgres://app:password1@localhost'), once);
  assert.equal(r.text(once), once);
  assert.equal(r.text(`old_password1 ${DOTS} and password1`), `old_password1 ${DOTS} and db_password1 ${DOTS}`);
  assert.equal(r.text(`none ${DOTS} password1`), `none ${DOTS} db_password1 ${DOTS}`);
  assert.equal(r.text(`db_password1 (password1) ${DOTS}`), `db_db_password1 ${DOTS} (db_password1 ${DOTS}) ${DOTS}`);
  assert.equal(
    ['is db_pass', 'word1 ', DOTS.slice(0, 2), DOTS.slice(2), '.'].map((s) => r.stream('k', s)).join(''),
    `is db_password1 ${DOTS}.`,
  );
  // two values side by side, and one behind words that would make its name another's
  r.add('KEY', 'a-longer-value-1');
  r.add('API_KEY', 'value-of-the-api');
  for (const text of ['a-longer-value-1password1', 'API_a-longer-value-1', '\u2022a-longer-value-1'])
    assert.deepEqual(
      r.reveal(r.text(text), () => true),
      { text, lost: [] },
    );
});

test('Undo of a saved turn gives a value back whose name holds it', async () => {
  const before = 'url = postgres://app:password1@localhost/app\n';
  const { cwd, file, diff } = changed('db.ini', before, 'url = env(DATABASE_URL)\n');
  const taken = new TurnChanges(
    async () => 'tree',
    async () => diff,
    null,
    (dir: string) => dir,
  );
  await taken.begin('c', cwd);
  const live = await taken.finish('c', 'u');
  assert.ok(live.includes(`app:db_password1 ${DOTS}@localhost`));
  assert.equal(taken.saved('c', 'u'), live);
  assert.equal(taken.restore('c', [{ id: 'u' }])[0].diff, live);
  assert.equal((await applyPatch(cwd, taken.saved('c', 'u'), true)).ok, true);
  assert.equal(readFileSync(file, 'utf8'), before);
});

test("Undo is not refused for a label beside a hunk's numbers or in the lines that name a file", async () => {
  const env = (port: number) => `OPENAI_API_KEY=${KEY}\n#1\n#2\n#3\n#4\n#5\nPORT=${port}\n`;
  const one = changed('.env', env(1), env(2));
  assert.match(one.diff, /@@ OPENAI_API_KEY=/);
  const shown = redactor.value(one.diff);
  assert.ok(!shown.includes(KEY));
  assert.deepEqual(await applyPatch(one.cwd, shown, true), { ok: true, code: 0, stdout: '', stderr: '' });
  assert.equal(readFileSync(one.file, 'utf8'), env(1));

  // the names of the folder and the file stay: the app opens and undoes by them
  const two = changed('postgres_dev/a.txt', 'one\n--- a/postgres_dev\n', 'two\n');
  const three = changed(`${KEY}.txt`, 'one\n', 'two\n');
  for (const { cwd, file, diff } of [two, three]) {
    const patch = redactor.value(diff);
    assert.deepEqual(patch.split('\n').slice(0, 4), diff.split('\n').slice(0, 4));
    assert.equal(patch.includes('\n---- a/'), diff.includes('\n---- a/'));
    const before = readFileSync(file, 'utf8');
    assert.equal((await applyPatch(cwd, patch, true)).ok, true);
    assert.equal((await applyPatch(cwd, patch, false)).ok, true);
    assert.equal(readFileSync(file, 'utf8'), before);
  }
  // the secret is gone since: beside the numbers and in a name its label is refused for nothing, in a line it is
  const label = `OPENAI_API_KEY (base64) ${DOTS}`;
  const late = `diff --git a/x b/x ${label}\n--- a/x ${label}\n+++ b/x\n@@ -1 +1 @@ ${label}\n-a\n+b\ndiff --git a/y b/y\nrename to ${label}`;
  assert.deepEqual(
    patchWithValues(late, true, () => false),
    { patch: late, lost: [] },
  );
  assert.deepEqual(patchWithValues(`@@ -1 +1 @@\n-${label}`, true, () => false).lost, ['OPENAI_API_KEY (base64)']);
});

const shown = `DB_PASSWORD ${DOTS}`;

test('a field the app works with passes as it is; what an agent wrote, printed or changed is covered', async () => {
  const cwd = path.join(temp('cwd'), 'postgres_dev');
  mkdirSync(cwd);
  const thread = { id: 't1', cwd, path: `${cwd}/rollout.jsonl`, name: 'On postgres_dev', gitInfo: { branch: 'postgres_dev' } };
  const { a, server, events } = codexAdapter({ 'thread/start': () => ({ thread, cwd, model: 'postgres_dev' }) });
  const answer = await a.request('thread/start', { cwd });
  assert.deepEqual(answer, { thread: { ...thread, name: `On ${shown}` }, cwd, model: 'postgres_dev' });
  // main stats this folder before each send
  const restore = async () => ({ ok: false, error: 'The project folder is gone' });
  await chatFolderGuard({ chatProject: async () => answer.thread.cwd, state: () => ({}), restore } as any)({ chatId: 'c' });
  const change = { path: `${cwd}/a.sql`, kind: { type: 'add' }, diff: '+postgres_dev' };
  const item = (o: object) => {
    server.notify('item/completed', { threadId: 't1', turnId: 'u', item: { id: 'f', ...o } });
    return events.at(-1)!.e.params.item;
  };
  assert.deepEqual(item({ type: 'fileChange', changes: [change] }).changes, [{ ...change, diff: `+${shown}` }]);
  const call = item({ type: 'mcpToolCall', tool: 't', arguments: { id: 'postgres_dev', path: cwd, [`k/postgres_dev`]: 1 } });
  assert.deepEqual(call.arguments, { id: shown, path: cwd.replace('postgres_dev', shown), [`k/${shown}`]: 1 });

  const rows = [{ sessionId: 's', cwd, gitBranch: 'postgres_dev', summary: 'about postgres_dev', firstPrompt: 'use postgres_dev' }];
  const list = createSessionList(
    async () => ({ listSessions: async () => rows }) as any,
    async () => {},
  );
  assert.deepEqual(await list(0), [{ ...rows[0], summary: `about ${shown}` }]);

  const kept = {
    type: 'postgres_dev',
    files: ['postgres_dev/a.ts'],
    changes: { [`${cwd}/a.sql`]: { type: 'add' } },
    modelId: 'postgres_dev',
  };
  assert.equal(redactor.value(kept), kept);
  const covered = { name: 'Use postgres_dev', url: 'http://x/postgres_dev', profile: 'postgres_dev', 'a-postgres_dev': 1 };
  assert.deepEqual(redactor.value(covered), { name: `Use ${shown}`, url: `http://x/${shown}`, profile: shown, [`a-${shown}`]: 1 });

  // the arguments of a tool that opens, starts or lists
  const got: any[] = [];
  const live: any = { controller: {}, chats: {}, chatDeletion: {}, capabilities: { register() {}, invoke: (...x: any[]) => got.push(x) } };
  wireSecrets({ live, userData: temp('args'), every: (() => ({ unref() {} })) as any });
  live.capabilities.invoke('c', 's', 'start_session', { cwd, title: 'postgres_dev', prompt: 'use postgres_dev' }, {});
  assert.deepEqual(got[0][3], { cwd, title: shown, prompt: `use ${shown}` });
});

const said = `set up postgres_dev with ${KEY}`;
const userItem = { type: 'userMessage', id: 'u', clientId: 'c', content: [{ type: 'text', text: said }] };

test('Retry, Edit and a send keep what the person wrote, live and read back, on every harness', async () => {
  const sent: any[] = [];
  const live: any = { controller: { send: (...a: any[]) => sent.push(a), ref: () => ({ kind: 'codex' }) }, chats: {}, chatDeletion: {} };
  wireSecrets({ live, userData: temp('again'), every: (() => ({ unref() {} })) as any });
  const again = (item: any) => {
    live.controller.send('c', { text: messageOf([item])!.text, opts: { human: true } });
    assert.equal(sent.at(-1)[1].text, said);
  };
  const turn = { id: 'u', status: 'failed', items: [userItem, { type: 'agentMessage', text: said }] };
  const reply = `set up ${shown} with OPENAI_API_KEY ${DOTS}`;
  const check = (turns: any[]) => {
    again(turns[0].items[0]);
    assert.equal(turns[0].items.at(-1).text, reply);
  };

  const row = { id: 'n', cwd: '/w', preview: said, turns: [turn] };
  const { a, server, events } = codexAdapter({ 'thread/read': () => ({ thread: row }), 'thread/turns/list': () => ({ data: [turn] }) });
  server.notify('item/started', { threadId: 'n', turnId: 'u', item: userItem });
  again(events.at(-1)!.e.params.item);
  const { thread } = await a.request('thread/read', { threadId: 'n' });
  assert.equal(thread.preview, said);
  check(thread.turns);
  check((await a.request('thread/turns/list', { threadId: 'n' })).data);

  const messages = [
    { type: 'user', uuid: 'p1', timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: said } },
    {
      type: 'assistant',
      uuid: 'a1',
      timestamp: '2026-01-01T00:00:01Z',
      message: { role: 'assistant', content: [{ type: 'text', text: said }] },
    },
  ];
  const reads = { read: async () => ({ read: await openHistory(messages, 'c', '/w', { key: 'sid' }), kept: false }) };
  const claude = createTranscripts({ sdk: async () => ({}), resumeAt: new Map() } as any, reads);
  check(JSON.parse(String((await claude.windowPage('sid', { chatId: 'c' }, undefined)).page)).turns);
  check((await claude.allTurns('sid', { chatId: 'c' })).turns ?? (await claude.allTurns('sid', { chatId: 'c' })));

  const ipc: any = {};
  acpIpc.register(
    { handle: (name: string, fn: any) => (ipc[name] = (...x: any[]) => fn({}, ...x)) } as any,
    { on() {} } as any,
    {
      broadcast() {},
      items: { history: async () => ({ page: Buffer.from(JSON.stringify({ turns: [turn] })), ids: [], activeTurnId: null }) },
    } as any,
  );
  check(JSON.parse(String((await ipc['acp:turns']('acp:kimi:one', 'a', '/w', {})).page)).turns);
});

test("what comes in a user's message and is an agent's or a tool's is covered", () => {
  const echo = (o: object, content: any = said) => inbound.claude('k', { type: 'user', message: { role: 'user', content }, ...o })[0];
  assert.equal(echo({}).message.content, said);
  assert.equal(echo({ origin: { kind: 'human' } }).message.content, said);
  const reply = `set up ${shown} with OPENAI_API_KEY ${DOTS}`;
  // what an agent asks its sub-agent, and what the CLI says in a user's place
  for (const o of [{ parent_tool_use_id: 't' }, { isMeta: true }, { isSynthetic: true }, { origin: { kind: 'task-notification' } }])
    assert.equal(echo(o).message.content, reply, JSON.stringify(o));
  const text = { type: 'text', text: said };
  const printed = echo({ tool_use_result: { stdout: said } }, [text, { type: 'tool_result', tool_use_id: 't', content: [text] }]);
  assert.deepEqual(printed.message.content, [text, { type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: reply }] }]);
  assert.equal(printed.tool_use_result.stdout, reply);
  const chunk = { sessionUpdate: 'user_message_chunk', content: text };
  assert.deepEqual(inbound.acp('k', chunk), [chunk]);
  assert.equal(redactor.value({ input: { role: 'user', text: said } }).input.text, reply);
  assert.equal(redactor.value({ role: 'user', text: said }, 'agent').text, reply);
});
