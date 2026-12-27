// What Resources' End cuts off, read from the real owners: ptys that run a program of their own, Codex's Remote Control and
// voice, ACP agents (starting, kept apart, unable to reopen a chat) and work that began after the page last read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { createRequire } from 'node:module';
import { setup as codexSetup } from './support/codex-adapter/fixture.ts';
import { CWD, INIT, KEY, cleanup, setup as acpSetup } from './support/acp-host/fixture.ts';
import { waitFor } from './support/waitFor.ts';
import { useFakePaths } from './support/ports/paths.ts';

const require = createRequire(import.meta.url);
const { createClaudeHarness } = require('../electron/harness/claude/index.cjs');
const { resourceAgents, kindsOf } = require('../electron/harness/resourceAgents.cjs');
const { codexProcesses, claudeProcesses, acpProcesses } = require('../electron/harness/routeProcesses.cjs');
const resources = require('../electron/app/ipc/resources.cjs');
const pty = require('../electron/platform/pty.cjs');
const { runScript } = require('../electron/platform/envScripts.cjs');
const { Terminals } = require('../electron/harness/acp/clientMethods.cjs');

after(cleanup);

function ipc(o: Record<string, unknown>) {
  const handlers = new Map<string, (...a: unknown[]) => any>();
  resources.register({ handle: (c: string, fn: any) => handlers.set(c, fn) }, { app: {}, live: {} }, o);
  return (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
}

const adapters = (more: Record<string, unknown>) => ({
  server: () => null,
  codex: () => null,
  accounts: () => null,
  acpHost: () => null,
  claude: { agents: async () => [] },
  background: async () => 0,
  ...more,
});

/** `work`, or 'waiting' when it has not answered in `ms`. */
const within = (work: Promise<unknown>, ms = 3000) => {
  let timer: NodeJS.Timeout;
  const late = new Promise((resolve) => (timer = setTimeout(() => resolve('waiting'), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

const posix = { skip: process.platform === 'win32' };
test('a pty that runs a program of its own is a running command, and End asks before it kills it', posix, async () => {
  const script = runScript(process.cwd(), 'sleep 30; echo done');
  const agentTerminals = new Terminals(pty);
  const { terminalId } = agentTerminals.create('owner', { command: 'sleep', args: ['30'], cwd: process.cwd() });
  const keys = () => pty.list().map((t: any) => t.key);
  const mine = keys().filter((k: string) => k.startsWith('script:') || k === `acp:${terminalId}`);
  try {
    assert.equal(mine.length, 2);
    assert.deepEqual(
      pty.list().map((t: any) => [t.running, t.command !== '']),
      [
        [true, true],
        [true, true],
      ],
    );
    const call = ipc({ agents: {} });
    for (const key of mine) {
      // the page last saw an idle shell: main says what runs, and ends nothing
      const answer = await call('resources:endTerminal', key, false);
      assert.equal(answer.running, true);
      assert.ok(keys().includes(key));
      assert.equal(await call('resources:endTerminal', key, true), true);
    }
    assert.equal(await call('resources:endTerminal', 'gone', true), false);
    await waitFor(() => !keys().length, 'the ended ptys', { timeoutMs: 30_000 });
  } finally {
    for (const key of keys()) pty.kill(key);
    await script;
  }
});

const link = (status: string) => ({ status, serverName: 'mac', installationId: 'i', environmentId: 'env' });
const served = { proc: {}, pids: () => [1], stop: () => undefined };

test('Codex End asks while Remote Control is on: the link goes with the app-server and stays off', async () => {
  const { a } = codexSetup({
    'remoteControl/enable': () => link('connected'),
    'remoteControl/disable': () => link('disabled'),
  });
  const row = async () => (await codexProcesses({ server: () => served, codex: () => a, background: async () => 0 }).agents())[0];
  assert.equal((await row()).remote, undefined);
  await a.api('remoteControlSet', [true]);
  assert.equal((await row()).remote, 'off');
  // wanted and failing, the app-server tries again on its own; a link it reports without a press here counts too
  a.remoteControl.onStatus(link('errored'));
  assert.equal((await row()).remote, 'off');
  await a.api('remoteControlSet', [false]);
  assert.equal((await row()).remote, undefined);
  a.remoteControl.onStatus(link('connecting'));
  assert.equal((await row()).remote, 'off');
});

test('a Codex voice conversation is something End cuts off, turn or not', async () => {
  const { a } = codexSetup({ 'thread/realtime/start': () => ({}), 'thread/realtime/stop': () => ({}) });
  const row = async () => (await codexProcesses({ server: () => served, codex: () => a, background: async () => 0 }).agents())[0];
  assert.equal((await row()).voice, false);
  await a.request('thread/realtime/start', { threadId: 't' });
  const speaking = await row();
  assert.deepEqual([speaking.turn, speaking.voice], [false, true]);
  await a.request('thread/realtime/stop', { threadId: 't' });
  assert.equal((await row()).voice, false);
});

test('an ACP agent that is still starting holds up neither the list nor the End of another', async () => {
  const t = acpSetup({ resolveBin: () => new Promise(() => {}) });
  void t.host.agent('fake').catch(() => undefined);
  let ended = 0;
  const all = resourceAgents(
    adapters({
      acpHost: () => t.host,
      claude: { agents: async () => [{ id: 'claude:k', harness: 'claude', end: () => ended++ }] },
    }),
  );
  const listed: any = await within(all.list());
  assert.notEqual(listed, 'waiting');
  assert.deepEqual(
    listed.map((a: any) => a.id),
    ['claude:k'],
  );
  assert.equal(await within(all.end('claude:k', {})), true);
  assert.equal(ended, 1);
  t.host.agents.clear();
});

test("a native server that does not answer about its background work counts as having some, and doesn't hold the list up", async () => {
  const entry = Promise.resolve({ pid: 40, backgroundTasks: () => new Promise(() => {}) });
  const host = { agents: new Map([['opencode', entry]]), codingAgents: new Map(), chats: new Map() };
  const found: any = await within(acpProcesses({ host: () => host, harness: 'opencode' }).agents());
  assert.notEqual(found, 'waiting');
  assert.equal(found[0].background, true);
});

test("a turn that starts while the agent's background work is read is in the answer", async () => {
  const chat: any = { chatId: 'c', prompting: null, sessionId: 's' };
  const agent: any = {
    pid: 41,
    backgroundTasks: async () => ((chat.prompting = {}), { shells: [], agents: [] }),
  };
  chat.agent = agent;
  const host = { agents: new Map([['opencode', Promise.resolve(agent)]]), codingAgents: new Map(), chats: new Map([['k', chat]]) };
  const [found] = await acpProcesses({ host: () => host, harness: 'opencode' }).agents();
  assert.equal(found.turn, true);
});

test("an ACP agent that can't reopen a chat loses what was said when it ends", async () => {
  for (const [caps, forgets] of [
    [{}, true],
    [{ loadSession: true }, false],
    [{ sessionCapabilities: { resume: {} } }, false],
  ] as const) {
    const t = acpSetup({ handlers: { initialize: () => INIT(caps) } });
    await t.host.agent('fake');
    const rows = async () => (await acpProcesses({ host: () => t.host, harness: 'fake' }).agents())[0];
    // a process no chat is on has nothing to lose
    assert.equal((await rows()).forgets, false);
    await t.host.ensure(KEY, { cwd: CWD });
    const found = (await acpProcesses({ host: () => t.host, harness: 'fake' }).agents()).find((a: any) => a.chats.length);
    assert.equal(found.forgets, forgets, JSON.stringify(caps));
  }
});

test('the process of a chat kept apart is listed with its harness and ends like any other', async () => {
  const t = acpSetup({ quirks: () => ({ label: 'Fake', args: ['acp'], isolation: { env: () => ({}), mode: { mode: 'ask' } } }) });
  t.host.isolated = () => true;
  await t.host.ensure(KEY, { cwd: CWD });
  assert.deepEqual([t.host.agents.size, t.host.isolatedAgents.size], [0, 1]);
  assert.deepEqual(kindsOf(t.host), ['codex', 'claude', 'acp:fake']);
  const all = resourceAgents(adapters({ acpHost: () => t.host }));
  const [found] = await all.list();
  assert.deepEqual([found.id, found.chats, found.pids], [`acp:${KEY}`, [KEY], [4242]]);
  assert.equal(await all.end(found.id, found), true);
  assert.deepEqual([t.host.isolatedAgents.size, t.host.chats.size, t.sp.procs[0].stdin.ended], [0, 0, true]);
});

test('work that began after the page read is not stopped unasked: main answers with what runs now', async () => {
  const session: any = { chatId: 'c1', tree: { root: 10 } };
  const retired: string[] = [];
  const claude = claudeProcesses({
    sessions: () => new Map([['k', session]]),
    started: new Map(),
    retire: async (key: string) => retired.push(key),
    keepAlive: () => false,
  });
  const all = resourceAgents(adapters({ claude }));
  const call = ipc({ agents: all });
  const [shown] = await all.list();
  assert.equal(shown.turn, false);
  session.busy = true;
  const answer = await call('resources:endAgent', 'claude:k', shown);
  assert.deepEqual([answer.turn, answer.chats, 'pids' in answer, 'end' in answer], [true, ['c1'], false, false]);
  assert.deepEqual(retired, []);
  // told about the turn, or about less than the person was told, it ends
  assert.equal(await call('resources:endAgent', 'claude:k', answer), true);
  assert.deepEqual(retired, ['k']);
  // a window that says nothing was shown nothing
  assert.equal((await call('resources:endAgent', 'claude:k')).turn, true);
  assert.equal(await call('resources:endAgent', 'claude:other', shown), false);
});

test('work that begins while the other harnesses are still listed is seen before the end', async () => {
  let turn = false;
  let ended = 0;
  let reads = 0;
  const claude = {
    agents: async () => {
      // the first read is the one that finds the row; the second is the one the decision is made on
      if (++reads > 1) turn = true;
      return [{ id: 'claude:k', harness: 'claude', turn, end: () => ended++ }];
    },
  };
  const answer = await resourceAgents(adapters({ claude })).end('claude:k', { turn: false });
  assert.equal(answer.turn, true);
  assert.equal(ended, 0);
});

test('an agent that goes while the others are listed is gone, not ended', async () => {
  let reads = 0;
  const claude = { agents: async () => (reads++ ? [] : [{ id: 'claude:k', harness: 'claude', end: () => assert.fail('ended') }]) };
  assert.equal(await resourceAgents(adapters({ claude })).end('claude:k', {}), false);
  assert.equal(reads, 2);
});

test('a Claude Code CLI answering a wake-up it started itself is a running turn: End asks, a restart waits', async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-claude-woken-'));
  useFakePaths(t, cwd);
  let close = () => {};
  const closed = new Promise<void>((resolve) => (close = resolve));
  let answering = false;
  const claude = createClaudeHarness({
    sdk: async () => ({
      query: ({ prompt }: { prompt: AsyncIterable<unknown> }) => ({
        close: () => close(),
        async *[Symbol.asyncIterator]() {
          await prompt[Symbol.asyncIterator]().next();
          yield { type: 'result', subtype: 'success' };
          // a background command finished: the CLI reads its result with no message sent
          yield { type: 'assistant', uuid: 'u2', message: { id: 'm2', role: 'assistant', content: [] } };
          answering = true;
          await closed;
        },
      }),
    }),
  });
  claude.register({ handle: () => undefined }, () => true);
  // main listens for each process start, which is what a restart for a changed config goes by
  claude.setProcessListener(() => undefined);
  const sessionId = '00000000-0000-4000-8000-000000000009';
  const key = `claude:${sessionId}`;
  await claude.send(key, { bin: process.execPath, sessionId, cwd }, { role: 'user', content: 'Run the tests.' });
  try {
    await waitFor(() => answering, 'the wake-up answer', { timeoutMs: 30_000 });
    const all = resourceAgents(adapters({ claude: claude.routeProcesses }));
    const shown = (await all.list()).find((a: any) => a.id === `claude:${key}`);
    assert.equal(shown.turn, true);
    // a row the page read before the answer began ends nothing
    assert.equal((await all.end(shown.id, { turn: false })).turn, true);
    // nor does restarting what a changed config left behind
    assert.deepEqual(await claude.routeProcesses.restartIdle(Date.now() + 60_000), { restarted: 0, busy: 1 });
    assert.deepEqual(
      (await claude.routeProcesses.list()).map((p: any) => p.busy),
      [true],
    );
  } finally {
    close();
  }
});

test('an opencode turn of work after its prompt answered is a running turn: End asks, a restart waits', async () => {
  const t = acpSetup({ quirks: () => ({ label: 'Fake', args: ['acp'], lateWork: true }) });
  await t.host.ensure(KEY, { cwd: CWD });
  await t.host.send(KEY, { blocks: [{ type: 'text', text: 'build it in the background' }] }, { uuid: 'u1', human: 1 });
  await waitFor(() => t.events.some((e) => e.kind === 'turnEnd'), 'the prompt answered');
  const chat = t.host.chats.get(KEY);
  t.sp.procs[0].notify('session/update', {
    sessionId: chat.sessionId,
    update: { sessionUpdate: 'tool_call', toolCallId: 'edit', status: 'in_progress' },
  });
  await waitFor(() => t.events.some((e) => e.kind === 'turnStart' && e.late), 'the late turn');
  const processes = acpProcesses({ host: () => t.host, harness: 'fake' });
  const all = resourceAgents(adapters({ acpHost: () => t.host }));
  const [shown] = await all.list();
  assert.equal(shown.turn, true);
  assert.equal((await all.end(shown.id, { turn: false, forgets: true })).turn, true);
  assert.deepEqual(await processes.restartIdle(Number.MAX_SAFE_INTEGER), { restarted: 0, busy: 1 });
  assert.deepEqual(
    (await processes.list()).map((p: any) => p.busy),
    [true],
  );
  assert.equal(t.sp.procs[0].stdin.ended, false);
});
