// What is read back holds no saved value: a Claude Code chat's pages, turns and replies, on its worker and in this thread, a
// background task's output, an ACP chat stored before its value was a secret, and what one chat is told of another.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fakes, load, fakeBin, home, lastQuery, until } from './support/electron-claude.ts';

const require = createRequire(import.meta.url);
const { redactor, createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { createTranscripts } = require('../electron/harness/claude/transcripts.cjs');
const { openHistory } = require('../electron/platform/claudeHistory.cjs');
const { proseTurns } = require('../shared/assistantReplies.mjs');
const { createTranscriptReader } = require('../electron/platform/claudeTranscriptRead.cjs');
const { wireSecrets } = require('../electron/app/secretsWiring.cjs');
const { ItemsLog } = require('../electron/platform/itemsLog.cjs');
const { readChatTurns } = require('../electron/harness/items/acpTranslator.cjs');
const { listChats } = require('../electron/harness/acp/history.cjs');
const { createAdopter } = require('../electron/harness/acp/adopt.cjs');
const acpIpc = require('../electron/harness/acp/ipc.cjs');

const VALUE = 'history "value" 7f3Kq9';
const absent = (where: string, seen: unknown) => {
  const text = Buffer.isBuffer(seen) ? String(seen) : JSON.stringify(seen);
  for (const form of [VALUE, JSON.stringify(VALUE).slice(1, -1)])
    for (const said of [form, JSON.stringify(form).slice(1, -1)]) assert.ok(!text.includes(said), `${where} holds the secret`);
  assert.ok(text.includes(`HIST ${DOTS}`) || text.includes(`HIST (JSON) ${DOTS}`), `${where} says its name`);
};

const SID = '00000000-0000-4000-8000-000000000009';
const at = (n: number) => `2026-01-01T00:00:0${n}Z`;
const messages = [
  { type: 'user', uuid: 'p1', timestamp: at(0), message: { content: 'print it' } },
  {
    type: 'assistant',
    uuid: 'a1',
    timestamp: at(1),
    message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: `echo '${VALUE}'` } }] },
  },
  {
    type: 'user',
    uuid: 'r1',
    timestamp: at(2),
    message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: JSON.stringify({ key: VALUE }) }] },
  },
  {
    type: 'assistant',
    uuid: 'a2',
    timestamp: at(3),
    message: { id: 'm2', content: [{ type: 'text', text: `It is ${VALUE}.` }], stop_reason: 'end_turn' },
  },
];
const state: any = {
  sdk: async () => ({
    getSessionMessages: async () => messages,
    listSessions: async () => [
      { sessionId: SID, summary: `about ${VALUE}`, cwd: '/w' },
      { sessionId: 'other', cwd: '/w' },
    ],
    getSessionInfo: async () => ({ sessionId: SID, customTitle: `Use ${VALUE}`, firstPrompt: VALUE }),
  }),
  resumeAt: new Map(),
};
const worker = {
  read: async (req: any) => {
    const read = await openHistory(messages, 'chat', '/w', { key: SID });
    if (!req.replies) return { read, kept: false, whole: true };
    const { allTurns } = require('../electron/platform/claudeHistory.cjs');
    return proseTurns(await allTurns(read));
  },
};

test('with no secret saved a page crosses as the bytes the core gave', async () => {
  assert.equal(createRedactor().json(Buffer.from('{}')).length, 2);
  const page = Buffer.from(JSON.stringify({ turns: [] }));
  const other = createRedactor();
  other.add('X', 'something else');
  assert.equal(other.json(page), page);
});

for (const [where, turnsWorker] of [
  ['on the worker', worker],
  ['in this thread', null],
] as const)
  test(`every read of a Claude Code chat says name and dots, ${where}`, async () => {
    redactor.add('HIST', VALUE);
    const t = createTranscripts(state, turnsWorker);
    const diffs = () => ({ 'h-p1': `+${VALUE}` });
    const page = await t.windowPage(SID, { chatId: 'chat' }, { liveTurn: () => null, diffs });
    absent('the page', page.page);
    absent('its diffs', page.diffs);
    assert.equal(JSON.parse(String(page.page)).turns.length, 1);
    assert.deepEqual((await t.windowPage(SID, {}, undefined)).diffs, {});
    absent('a page for main', (await t.turns(SID, {})).page);
    absent('every turn (a harness switch, an export)', await t.allTurns(SID, {}));
    absent('the recent turns (read_chat)', await t.recentTurns(SID, { bytes: 4096 }));
    absent('the replies', await t.replies(SID, {}));
    // the first message is the person's, the title was made of what was said
    assert.deepEqual(await t.info(SID), { sessionId: SID, customTitle: `Use HIST ${DOTS}`, firstPrompt: VALUE });
    absent('a search', await t.searchSessions('about'));
  });

test('a long tool result is clipped between words, so no half of a value is left', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'secret-clip-'));
  const file = path.join(dir, 'c.jsonl');
  const line = (content: string, uuid: string) =>
    JSON.stringify({ type: 'user', uuid, message: { content: [{ type: 'tool_result', tool_use_id: 't', content }] } });
  const key = 'clip-value-0123456789';
  const long = (before: string) => `${before.repeat(32 * 1024).slice(0, 32 * 1024 - 10)}${key}${'y'.repeat(300 * 1024)}`;
  // the first line of a file's end is part of a line
  writeFileSync(file, `${line('x', 'u0')}\n${line(long('ab '), 'u1')}\n${line(long('z'), 'u2')}\n`);
  const { readRecentMessages } = createTranscriptReader({ noteIgnored() {} });
  let given: any[] = [];
  const sdk = {
    getSessionMessages: async (_id: string, o: any) => {
      given = await o.sessionStore.load({});
      return [];
    },
  };
  await readRecentMessages(sdk, file, SID, undefined, { bytes: statSync(file).size - 5 });
  const shown = given.map((r) => r.message.content[0].content as string);
  assert.equal(shown.length, 2);
  assert.ok(!shown[0].includes('clip'), 'a word cut in two goes whole');
  assert.match(shown[0], /a?b?\n\u2026 \d+ more characters not read$/);
  assert.ok(shown[1].startsWith('z'.repeat(1000)) && shown[1].length > 32 * 1024, 'one endless word is cut where it was');
});

test("a background task's output shows dots, also where its end begins inside the value", async () => {
  const t = load();
  const dir = path.join(home, 'tasks');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'b1.output');
  redactor.add('TASK', 'task-output-value-Zx81');
  writeFileSync(file, 'got task-output-value-Zx81\n');
  assert.equal(await t.call('claude:taskOutput', 'b1', file), `got TASK ${DOTS}\n`);
  // the last 64 KB start at the value's sixth character
  writeFileSync(file, `task-output-value-Zx81${'.'.repeat(64 * 1024 - 17)}`);
  assert.match(await t.call('claude:taskOutput', 'b1', file), /^TASK \u2022{6}\.+$/);
});

test("a running command's cut output shows dots where it begins inside the value", async () => {
  const t = load();
  redactor.add('CUT', 'cut-output-value-Zx81');
  let output = { output: 'ut-output-value-Zx81 and on', truncated: true };
  fakes.onQuery = (q: any) => {
    q.getTaskOutput = async () => output;
  };
  const key = 'claude:cut';
  await t.claude.send(key, { bin: fakeBin('cut/claude'), sessionId: 'cut', ephemeral: true }, { role: 'user', content: 'go' });
  const start = (id: string) =>
    lastQuery().push({ type: 'system', subtype: 'task_started', task_type: 'local_bash', task_id: id, tool_use_id: `tu-${id}` });
  const shown = () => t.events.filter((e: any) => e.msg?.subtype === 'sage_bash_output').map((e: any) => e.msg.output);
  start('b1');
  await until('the cut output', () => shown().length === 1);
  // whole output is what the program wrote
  output = { output: 'ut-output-value-Zx81', truncated: false };
  start('b2');
  await until('the whole output', () => shown().length === 2);
  assert.deepEqual(shown(), [`CUT ${DOTS} and on`, 'ut-output-value-Zx81']);
  await t.call('claude:control', key, 'close');
  fakes.onQuery = null;
});

test('an ACP chat stored before its value was a secret, and one taken in from its agent, are read with dots', async () => {
  const kept = 'stored-before-value-1';
  const dir = mkdtempSync(path.join(tmpdir(), 'secret-acp-'));
  const items = new ItemsLog(dir, { coalesceMs: 1 });
  const key = 'acp:kimi:one';
  items.append(key, { t: 'session', harness: 'kimi', sessionId: 's', cwd: '/w', at: 1 });
  items.append(key, { t: 'user', turnId: 't', user: { content: [{ type: 'text', text: 'try it' }] }, at: 1 });
  items.append(key, { t: 'title', name: `Try ${kept}`, auto: true, at: 1 });
  items.append(key, {
    t: 'update',
    turnId: 't',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `got ${kept}` } },
    at: 2,
  });
  items.append(key, { t: 'end', turnId: 't', stopReason: 'end_turn', at: 3 });
  await items.flush(key);
  redactor.add('OLD', kept);
  const clean = (where: string, seen: unknown) => {
    const text = Buffer.isBuffer(seen) ? String(seen) : JSON.stringify(seen);
    assert.ok(!text.includes(kept) && text.includes(`OLD ${DOTS}`), where);
  };
  clean('the turns main reads', await readChatTurns({ items }, key, 'chat', { cwd: '/w' }));
  clean('the chat list', await listChats(items, () => ({ harness: 'kimi', id: 'one' })));
  const handlers: any = {};
  acpIpc.register({ handle: (name: string, fn: any) => (handlers[name] = (...a: any[]) => fn({}, ...a)) }, { on() {}, items }, {
    broadcast() {},
    items: { history: async () => ({ page: Buffer.from(JSON.stringify({ turns: [kept] })), ids: [], activeTurnId: null }) },
  } as any);
  clean("a window's page", (await handlers['acp:turns'](key, 'chat', '/w', {})).page);

  const agentHome = mkdtempSync(path.join(tmpdir(), 'secret-adopt-'));
  const id = '11111111-2222-4333-8444-555555555555';
  const logs = path.join(agentHome, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  const lines = [
    { source: 'USER_EXPLICIT', type: 'USER_INPUT', content: `<USER_REQUEST>try it</USER_REQUEST>`, created_at: at(1) },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', content: `got ${kept}`, created_at: at(2) },
  ];
  writeFileSync(path.join(logs, 'transcript_full.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  const taken: any[] = [];
  const session = { id, updatedAt: 1, createdAt: 1 };
  const titles = new Map([[id, { title: `Use ${kept}`, folder: '/w' }]]);
  const adopter = createAdopter({
    items: { append: (_k: string, rec: any) => taken.push(rec) },
    chats: async () => [],
    home: agentHome,
    natives: [{ family: 'acp:antigravity', list: async () => ({ sessions: [session] }), titles: async () => titles }],
  } as any);
  clean('the list of sessions to take in', await adopter.list('antigravity'));
  await adopter.adopt('antigravity', id);
  clean('what is stored of one', taken);
});

test('no tool but request_secret names a secret file, and none that acts has its arguments changed', async () => {
  const file = `/u/secrets/files/${'a'.repeat(24)}/K`;
  const windows = JSON.stringify({ text: `C:\\u\\secrets\\files\\${'b'.repeat(24)}\\K` });
  const out = {
    content: [{ type: 'text', text: `see ${file}` }, { type: 'text', text: windows }, { type: 'image' }],
  };
  const got: any[] = [];
  const invoke = async (...a: any[]) => (got.push(a), out);
  const live: any = { controller: {}, chats: {}, chatDeletion: {}, capabilities: { register() {}, invoke } };
  redactor.add('ACT', 'acting-value-1');
  const userData = mkdtempSync(path.join(tmpdir(), 'secret-tools-'));
  wireSecrets({ live, userData, every: (() => ({ unref() {} })) as any });
  for (const tool of ['list_sessions', 'export_transcript', 'get_message_status', 'read_chat', 'list_chats']) {
    const text = JSON.stringify(await live.capabilities.invoke('c', 's', tool, {}, {}));
    assert.ok(!/a{24}|b{24}/.test(text), tool);
    assert.equal(text.match(/\(hidden\)/g)?.length, 2, tool);
  }
  assert.equal(await live.capabilities.invoke('c', 's', 'request_secret', {}, {}), out);
  const bare: any = { ...live, capabilities: { register() {}, invoke: async () => 'text' } };
  wireSecrets({ live: bare, userData, every: (() => ({ unref() {} })) as any });
  assert.equal(await bare.capabilities.invoke('c', 's', 'read_chat', {}, {}), 'text');
  for (const tool of ['remote_computer_call', 'routine_run', 'desktop_type']) {
    const args = { tool: 'computer_type', args: { text: 'acting-value-1' } };
    assert.equal(await live.capabilities.invoke('c', 's', tool, args, {}), out, tool);
    assert.equal(got.at(-1)[3], args, tool);
  }
});
