// A move and the Claude Code session behind the chat, over the real Claude module: an edit not sent yet stays cut in the
// copy, a scheduled wake-up or cron job holds the chat, and a fork into the new folder lands there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fakes, home, load, tmp } from './support/electron-claude.ts';
import { TO, world } from './support/chat-move-world.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { projectFolder } = require('../electron/harness/claude/linkedFork.cjs');
// the kit answers for the SDK's name: the transcript work here is the real SDK's, loaded by its file
const sdkFile = path.join(import.meta.dirname, '..', 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'sdk.mjs');
const real = await import(pathToFileURL(sdkFile).href);

const SID = '11111111-1111-4111-8111-111111111111';
const id = (n: number) => `${String(n).repeat(8)}-2222-4222-8222-222222222222`;
const [Q1, A1, Q2, A2] = [id(1), id(2), id(3), id(4)];
const OLD = path.join(tmp, 'alpha');
fs.mkdirSync(OLD);
const bin = path.join(tmp, 'claude-bin');
fs.writeFileSync(bin, '', { mode: 0o755 });
fakes.versions[bin] = '2.1.0';

const fileOf = async (cwd: string, sid: string) => path.join(home, '.claude', 'projects', await projectFolder(cwd), `${sid}.jsonl`);

async function transcript() {
  const file = await fileOf(OLD, SID);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const entry = (type: string, uuid: string, parentUuid: string | null, text: string, at: number) => ({
    type,
    uuid,
    parentUuid,
    sessionId: SID,
    cwd: OLD,
    timestamp: `2026-01-01T00:00:0${at}.000Z`,
    message: { role: type, content: [{ type: 'text', text }] },
  });
  const lines = [
    entry('user', Q1, null, 'q1', 0),
    entry('assistant', A1, Q1, 'a1', 1),
    { type: 'file-history-snapshot', messageId: Q2, snapshot: {} },
    entry('user', Q2, A1, 'q2', 2),
    entry('assistant', A2, Q2, 'a2', 3),
  ];
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
}

/** The Claude module over the real SDK's transcript functions, and main's move IPC over it. */
function app(t: any, turns = 2) {
  const c = load();
  fakes.exists = (p: unknown) => fs.existsSync(String(p));
  for (const name of ['forkSession', 'getSessionMessages', 'getSubagentMessages']) fakes.sdk[name] = real[name];
  const w = world(t, 'claude', { turns });
  w.chats.commit({ ...w.record(), segments: [{ ...w.record().segments[0], nativeId: SID }] });
  const handlers: Record<string, any> = {};
  register(
    { handle: (name: string, fn: any) => (handlers[name] = fn), on() {} } as any,
    {
      live: {
        controller: { remote: {}, state: { get: () => w.session }, drain() {} },
        switchRunner: w.runner,
        chats: w.chats,
        claudeTurns: { registerSession() {} },
        codex: { turnChanges: { copy() {} } },
      },
      claude: c.claude,
    } as any,
  );
  return { c, w, handlers };
}

const texts = (messages: any[]) => messages.map((m) => m.message.content[0].text);

test('a chat rewound by Edit and not sent yet does not get the removed messages back when it moves', async (t) => {
  await transcript();
  const { c, w, handlers } = app(t);
  const key = `claude:${SID}`;
  assert.equal((await c.call('claude:rewind', key, { bin, cwd: OLD, sessionId: SID }, Q2, false)).canRewind, true);
  assert.deepEqual(texts(await c.claude.messages(SID)), ['q1', 'a1']);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  const made = w.record().segments.at(-1).nativeId;
  assert.deepEqual(texts(await c.claude.messages(made)), ['q1', 'a1']);
  // the copy itself ends there, so a restart brings nothing back either
  assert.doesNotMatch(fs.readFileSync(await fileOf(TO.cwd, made), 'utf8'), /"q2"|"a2"/);
});

test('a fork of a chat rewound by Edit and not sent yet leaves the removed messages out, also into another folder', async (t) => {
  await transcript();
  const { c } = app(t);
  assert.equal((await c.call('claude:rewind', `claude:${SID}`, { bin, cwd: OLD, sessionId: SID }, Q2, false)).canRewind, true);
  for (const cwd of [undefined, TO.cwd]) {
    const { sessionId } = await c.call('claude:fork', SID, null, false, cwd);
    assert.deepEqual(texts(await c.claude.messages(sessionId)), ['q1', 'a1']);
  }
});

test("the copy has the chat's own name, not a fork's", async (t) => {
  await transcript();
  const { c, w, handlers } = app(t);
  const [first] = await real.listSessions({ dir: OLD });
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: true });
  const made = w.record().segments.at(-1).nativeId;
  const info = (await real.listSessions({ dir: TO.cwd })).find((s: any) => s.sessionId === made);
  assert.equal(info.customTitle, first.firstPrompt);
  // a fork is still named as one
  const { sessionId } = await c.call('claude:fork', SID, null, false, OLD);
  assert.match((await real.listSessions({ dir: OLD })).find((s: any) => s.sessionId === sessionId).customTitle, / \(fork\)$/);
});

test('a scheduled wake-up or cron job holds the chat until it is stopped, also one left on an earlier agent', async (t) => {
  const { c, w, handlers } = app(t);
  const key = `claude:${SID}`;
  const use = (name: string, input: object) => ({
    type: 'assistant',
    uuid: id(9),
    message: { content: [{ type: 'tool_use', name, input }] },
  });
  let answer: any[] = [];
  fakes.onQuery = (q: any) => (q.reply = () => [...answer, { type: 'result', subtype: 'success' }]);
  const run = async (name: string, input: object) => {
    answer = [use(name, input)];
    await c.claude.send(key, { bin, cwd: OLD, sessionId: SID, resume: true }, { type: 'user', uuid: id(8), message: { content: 'go' } });
    await waitFor(() => !c.claude.ownBusy(key));
  };
  const blocked = () => handlers['chats:movePreview']({}, 'chat').blocked;
  // the world's label of an agent is its kind
  const HELD = 'Ask claude to stop its scheduled wake-up first';

  assert.equal(blocked(), null);
  await run('ScheduleWakeup', { delaySeconds: 600 });
  assert.equal(blocked(), HELD);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', TO), { ok: false, error: HELD });
  await run('ScheduleWakeup', { stop: true });
  assert.equal(blocked(), null);
  await run('CronCreate', { cron: '*/5 * * * *', prompt: 'check' });
  assert.equal(blocked(), HELD);
  // the chat is on another agent now: the old CLI still wakes
  w.chats.commit({
    ...w.record(),
    segments: [
      { ...w.record().segments[0], count: 1 },
      { ...w.record().segments[0], kind: 'codex', start: 1 },
    ],
  });
  assert.equal(blocked(), HELD);
  await c.call('claude:control', key, 'close');
  assert.equal(blocked(), null);
});

test('a fork asked into another folder is copied there, cut at its turn, and may be discarded', async (t) => {
  await transcript();
  const { c } = app(t);
  c.claude.setChatNames(() => false);
  const { sessionId } = await c.call('claude:fork', SID, Q1, true, TO.cwd);
  const file = await fileOf(TO.cwd, sessionId);
  const records = fs
    .readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
    .filter((r) => r.type === 'user' || r.type === 'assistant');
  assert.deepEqual(
    records.map((r) => [r.message.content[0].text, r.cwd, r.sessionId]),
    [
      ['q1', TO.cwd, sessionId],
      ['a1', TO.cwd, sessionId],
    ],
  );
  assert.equal(fs.existsSync(await fileOf(OLD, sessionId)), false);
  // a fork left half made goes again
  await c.call('claude:discardFork', sessionId);
});
