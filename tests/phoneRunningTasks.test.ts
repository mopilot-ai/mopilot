// A chat's running sub-agents and background commands for a paired phone (flag phone.runningTasks, remote methods chat.tasks and chat.taskStop): what each harness can say, nothing where it cannot, and stopping.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { rig } from './support/remote-kit.ts';
import { tick } from './support/async-scenarios.ts';
import { parseParams } from '../shared/remote/schema.mjs';
import { explainRequest } from '../scripts/mobile-dev-host/format.mjs';

const require = createRequire(import.meta.url);
const flags = require('../electron/platform/flags.cjs');
const { createPhoneTasks } = require('../electron/app/phoneTasks.cjs');
const { CodexBackgroundWork } = require('../electron/harness/codexBackgroundWork.cjs');
const { createPhoneLists } = require('../electron/app/chromePanelPhoneLists.cjs');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-phone-tasks-'));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
function flag(on: boolean) {
  flags
    .initFlags({
      file: path.join(scratch, `flags-${on}.json`),
      url: 'http://127.0.0.1:9/api/flags',
      channel: () => 'stable',
      version: '0.0.0',
      fetch: async () => {
        throw new Error('offline');
      },
      override: { 'phone.runningTasks': on },
    })
    .stop();
}

/** A Claude Code task output file, where only such a file may be read. */
function outputFile(id: string, text: string) {
  const dir = path.join(scratch, 'x', 'tasks');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.output`);
  fs.writeFileSync(file, text);
  return file;
}

function live(over: Record<string, any> = {}) {
  const calls: any[] = [];
  const state: Record<string, any> = { tasks: [] };
  const hosts = new Map<string, string>();
  const value: any = {
    controller: {
      ref: (chatId: string) => ({ kind: chatId.split('/')[0], id: `${chatId}-native` }),
      state: { get: () => state },
      onClaudeControl: (...a: any[]) => calls.push(['noted', ...a]),
    },
    claudeTurns: { api: { isLive: (key: string) => key === 'k1', control: async (...a: any[]) => void calls.push(['control', ...a]) } },
    hostPhone: { hostOf: (id: string) => hosts.get(id), runsElsewhere: (id: string) => id.endsWith('gone') },
    codex: {
      backgroundWork: { tasks: () => [], read: (id: string) => calls.push(['read', id]) },
      call: async (...a: any[]) => void calls.push(['call', ...a]),
      request: async (...a: any[]) => void calls.push(['request', ...a]),
      turnOf: new Map([['child', 'turn-9']]),
    },
    ...over,
  };
  return { live: value, calls, state, hosts };
}
const claudeTask = (id: string, over: object = {}) => ({
  id,
  type: 'local_agent',
  description: `Task ${id}`,
  status: 'running',
  source: { kind: 'claude', key: 'k1' },
  startedAt: 1000,
  ...over,
});

test('Claude Code: the running tasks of this Mac’s chat, a command’s latest output on request, and Stop', async () => {
  const file = outputFile('b1', `${'x'.repeat(5000)}END`);
  const r = live();
  r.state.tasks = [
    claudeTask('a1', { toolUses: 3, latestTool: 'Read' }),
    claudeTask('b1', { type: 'local_bash', command: 'npm test', output: { kind: 'file', path: file }, startedAt: null }),
    claudeTask('b2', {
      type: 'local_bash',
      command: '',
      description: '',
      status: 'pending',
      output: { kind: 'file', path: `${file}.nope` },
    }),
    claudeTask('done', { status: 'completed' }),
    claudeTask('quiet', { ambient: true }),
    claudeTask('bare', { source: undefined }),
    claudeTask('old', { source: { kind: 'claude', key: 'closed' } }),
  ];
  const { runningTasks } = createPhoneTasks({ live: r.live, turnsOf: () => [] });
  const listed = await runningTasks.list('claude/c');
  assert.ok(listed.now > 0);
  assert.deepEqual(listed.tasks, [
    { id: 'claude:a1', kind: 'agent', title: 'Task a1', startedAt: 1000, toolUses: 3, latestTool: 'Read', stoppable: true },
    { id: 'claude:b1', kind: 'command', title: 'npm test', stoppable: true },
    { id: 'claude:b2', kind: 'command', title: 'Background command', startedAt: 1000, stoppable: true },
    { id: 'claude:bare', kind: 'agent', title: 'Task bare', startedAt: 1000, stoppable: false },
    { id: 'claude:old', kind: 'agent', title: 'Task old', startedAt: 1000, stoppable: false },
  ]);
  const detail = await runningTasks.list('claude/c', 'claude:b1');
  assert.equal(detail.tasks[1].output.length, 4000);
  assert.ok(detail.tasks[1].output.endsWith('END'));
  assert.equal('output' in detail.tasks[0], false);
  // an output that cannot be read leaves the task as it is
  const missing = await runningTasks.list('claude/c', 'claude:b2');
  assert.equal('output' in missing.tasks[2], false);

  assert.equal(await runningTasks.stop('claude/c', 'claude:a1'), true);
  assert.deepEqual(r.calls, [
    ['noted', 'k1', 'stopTask'],
    ['control', 'k1', 'stopTask', 'a1'],
  ]);
  assert.equal(await runningTasks.stop('claude/c', 'claude:old'), false, 'its session is gone');
  assert.equal(await runningTasks.stop('claude/c', 'claude:done'), false);
  assert.equal(r.calls.length, 2);
});

test('a chat on a machine lists only what the machine tells the Mac, without Stop or output', async () => {
  const r = live();
  r.hosts.set('claude/h', 'studio');
  r.hosts.set('claude/l', 'local');
  r.state.tasks = [claudeTask('a1', { type: 'local_bash', command: 'make', output: { kind: 'file', path: '/x' } })];
  const { runningTasks } = createPhoneTasks({ live: r.live, turnsOf: () => assert.fail('not read') });
  for (const chatId of ['claude/h', 'claude/gone']) {
    const [task] = (await runningTasks.list(chatId, 'claude:a1')).tasks;
    assert.equal(task.stoppable, false);
    assert.equal('output' in task, false);
    assert.equal(await runningTasks.stop(chatId, 'claude:a1'), false);
  }
  assert.equal((await runningTasks.list('claude/l')).tasks[0].stoppable, true);
  r.hosts.set('codex/h', 'studio');
  r.hosts.set('acp:kimi/h', 'studio');
  assert.deepEqual((await runningTasks.list('codex/h')).tasks, []);
  assert.deepEqual((await runningTasks.list('acp:kimi/h')).tasks, []);
});

test('Codex: main’s commands and sub-agents, stopped by ending the process or the agent’s turn', async () => {
  const r = live();
  r.live.codex.backgroundWork.tasks = (threadId: string) => {
    assert.equal(threadId, 'codex/c-native');
    return [
      { id: 'agent:child', kind: 'agent', title: 'Review the diff', startedAt: 5, threadId: 'child' },
      { id: 'agent:idle', kind: 'agent', threadId: 'idle' },
      { id: 'command:p1', kind: 'command', title: 'sleep 9', processId: 'p1' },
    ];
  };
  const { runningTasks } = createPhoneTasks({ live: r.live, turnsOf: () => [] });
  assert.deepEqual((await runningTasks.list('codex/c')).tasks, [
    { id: 'agent:child', kind: 'agent', title: 'Review the diff', startedAt: 5, stoppable: true },
    { id: 'agent:idle', kind: 'agent', title: 'Agent', stoppable: true },
    { id: 'command:p1', kind: 'command', title: 'sleep 9', stoppable: true },
  ]);
  assert.equal(await runningTasks.stop('codex/c', 'command:p1'), true);
  assert.equal(await runningTasks.stop('codex/c', 'agent:child'), true);
  await assert.rejects(runningTasks.stop('codex/c', 'agent:idle'), /already ended/);
  assert.deepEqual(r.calls, [
    ['call', 'thread/backgroundTerminals/terminate', { threadId: 'codex/c-native', processId: 'p1' }, 5000],
    ['read', 'codex/c-native'],
    ['request', 'turn/interrupt', { threadId: 'child', turnId: 'turn-9' }],
  ]);
});

test('an ACP agent: only the sub-agent calls of the running turn, never stoppable; nothing once the turn ended', async () => {
  const r = live();
  const agent = (status: string) => ({ key: 'a', description: 'Search the code', status, startedAt: null, toolUses: 0, latestTool: null });
  let turns: any[] = [
    { status: 'completed', items: [{ id: 'old', agent: agent('running') }] },
    {
      status: 'inProgress',
      items: [{ id: 'c1', agent: agent('running') }, { id: 'c2', agent: agent('completed') }, { id: 'm', type: 'agentMessage' }, null],
    },
  ];
  const { runningTasks } = createPhoneTasks({ live: r.live, turnsOf: () => turns });
  assert.deepEqual((await runningTasks.list('acp:kimi/c')).tasks, [
    { id: 'acp:c1', kind: 'agent', title: 'Search the code', stoppable: false },
  ]);
  assert.equal(await runningTasks.stop('acp:kimi/c', 'acp:c1'), false);
  turns = [{ status: 'completed', items: turns[1].items }];
  assert.deepEqual((await runningTasks.list('acp:kimi/c')).tasks, []);
});

test('a list is bounded', async () => {
  const r = live();
  r.state.tasks = Array.from({ length: 30 }, (_, i) => claudeTask(`t${i}`, { description: 'y'.repeat(500), latestTool: 'z'.repeat(200) }));
  const { tasks } = await createPhoneTasks({ live: r.live, turnsOf: () => [] }).runningTasks.list('claude/c');
  assert.equal(tasks.length, 20);
  assert.equal(tasks[0].title.length, 200);
  assert.equal(tasks[0].latestTool.length, 80);
});

test('Codex background work names and times what it saw start, and forgets with the app-server', async () => {
  let now = 100;
  const turning = new Set<string>();
  const parents = new Map<string, string>();
  const reads: ((value: unknown) => void)[] = [];
  const w = new CodexBackgroundWork({
    list: () => new Promise((resolve) => reads.push(resolve)),
    turning: () => turning,
    rootOf: (id: string) => parents.get(id) ?? id,
    ownCommand: () => false,
    shown: () => true,
    publish: () => {},
    timers: { setInterval: () => ({ unref() {} }), clearInterval: () => {} },
    now: () => now,
  });
  w.observe('item/started', { threadId: 't', item: { type: 'commandExecution', id: 'i1' } });
  w.observe('item/completed', { threadId: 't', item: { type: 'commandExecution', id: 'i1' } });
  w.observe('item/completed', {
    threadId: 't',
    item: {
      type: 'collabAgentToolCall',
      tool: 'spawnAgent',
      id: 's',
      prompt: '  Review the diff\nthoroughly',
      receiverThreadIds: ['child'],
    },
  });
  w.observe('item/completed', { threadId: 't', item: { type: 'collabAgentToolCall', tool: 'spawnAgent', id: 's2', prompt: 'p' } });
  parents.set('child', 't');
  turning.add('child');
  turning.add('stranger');
  now = 200;
  w.observe('turn/started', { threadId: 'child' });
  w.observe('turn/completed', { threadId: 't' });
  reads.shift()!({
    data: [
      { itemId: 'i1', processId: 7, command: 'npm run dev' },
      { itemId: 'never', processId: 8, command: 'tail' },
    ],
  });
  await tick();
  assert.deepEqual(w.tasks('t'), [
    { id: 'agent:child', kind: 'agent', title: 'Review the diff', startedAt: 200, threadId: 'child' },
    { id: 'command:7', kind: 'command', title: 'npm run dev', startedAt: 100, processId: 7 },
    { id: 'command:8', kind: 'command', title: 'tail', startedAt: undefined, processId: 8 },
  ]);
  w.observe('turn/completed', { threadId: 'child' });
  assert.equal(w.tasks('t')[0].startedAt, undefined);
  // what is remembered is bounded
  for (let i = 0; i < 600; i++) w.observe('item/started', { threadId: 't', item: { type: 'commandExecution', id: `n${i}` } });
  assert.equal(w.commandStarts.size, 500);
  w.clear();
  assert.deepEqual([w.commandStarts.size, w.agentNames.size, w.agentStarts.size], [0, 0, 0]);
  turning.clear();
  assert.deepEqual(w.tasks('t'), []);
});

test('the methods exist only while the flag is on, for a chat the phone may read, and Stop only for a paired phone', async () => {
  const asked: any[] = [];
  const r = rig({
    ops: {
      runningTasks: {
        on: () => flags.isEnabled('phone.runningTasks'),
        refuses: (chatId: string) => chatId === 'bot-chat',
        list: async (...a: any[]) => (asked.push(['list', ...a]), { now: 1, tasks: [] }),
        stop: async (...a: any[]) => (asked.push(['stop', ...a]), true),
      },
    },
  });
  const phone = r.phone('p1');
  const ok = (a: any) => (assert.equal(a.ok, true, JSON.stringify(a.error)), a.result);
  flag(false);
  assert.equal(ok(await phone.ask('machine.hello')).capabilities.runningTasks, false);
  assert.match((await phone.ask('chat.tasks', { chatId: 'c1' })).error.message, /Update MoPilot/);
  flag(true);
  assert.equal(ok(await phone.ask('machine.hello')).capabilities.runningTasks, true);
  assert.deepEqual(ok(await phone.ask('chat.tasks', { chatId: 'c1' })), { now: 1, tasks: [] });
  ok(await phone.ask('chat.tasks', { chatId: 'c1', taskId: 'claude:a' }));
  assert.deepEqual(ok(await phone.ask('chat.taskStop', { chatId: 'c1', taskId: 'claude:a' })), { stopped: true });
  assert.equal((await phone.ask('chat.tasks', { chatId: 'nope' })).error.code, 'gone');
  // a bot's chat is refused as an unknown one, for the list and for Stop
  r.known.add('bot-chat');
  for (const [method, params] of [
    ['chat.tasks', { chatId: 'bot-chat' }],
    ['chat.taskStop', { chatId: 'bot-chat', taskId: 'x' }],
  ] as const)
    assert.equal((await phone.ask(method, params)).error.code, 'gone', method);
  assert.deepEqual(asked, [
    ['list', 'c1', undefined],
    ['list', 'c1', 'claude:a'],
    ['stop', 'c1', 'claude:a'],
  ]);
  const client = r.service.phones.get('p1').client;
  r.service.phones.delete('p1');
  await assert.rejects(r.service.call(client, 'chat.taskStop', { chatId: 'c1', taskId: 'x' }), /no longer paired/);
  // an older wiring without the lists
  const bare = rig().phone('p2');
  assert.equal(ok(await bare.ask('machine.hello')).capabilities.runningTasks, false);
  assert.match((await bare.ask('chat.tasks', { chatId: 'c1' })).error.message, /Update MoPilot/);
});

test('task ids are checked, and the panel’s lists carry the operations', () => {
  assert.deepEqual(parseParams('chat.tasks', { chatId: 'c1' }), { chatId: 'c1' });
  assert.deepEqual(parseParams('chat.taskStop', { chatId: 'c1', taskId: 'x' }), { chatId: 'c1', taskId: 'x' });
  for (const taskId of ['', 7, 'x'.repeat(201)]) assert.throws(() => parseParams('chat.tasks', { chatId: 'c1', taskId }), /running task/);
  assert.throws(() => parseParams('chat.taskStop', { chatId: 'c1' }), /running task/);
  flag(true);
  const lists = createPhoneLists({
    live: {},
    reachable: () => true,
    historyOf: async () => ({ turns: [] }),
    recent: async () => [],
    cwdOf: async () => null,
    projectCwd: () => null,
    prefs: () => ({}),
    turnsOf: () => [],
  });
  assert.equal(lists.runningTasks.on(), true);
});

test('a bot chat is refused by the lists themselves, and the ACP lists wait for the feed they are bound to', async () => {
  const r = live();
  r.live.chats = {
    records: new Map([
      ['bot-chat', { meta: { bot: 'molly' } }],
      ['momo-chat', { meta: { momo: 'main' } }],
      ['plain', { meta: {} }],
    ]),
  };
  const tasks = createPhoneTasks({ live: r.live });
  assert.equal(tasks.runningTasks.refuses('plain'), false);
  assert.equal(tasks.runningTasks.refuses('bot-chat'), true);
  assert.equal(tasks.runningTasks.refuses('momo-chat'), true);
  assert.equal(tasks.runningTasks.refuses('nobody'), false);
  assert.equal(createPhoneTasks({ live: { ...r.live, chats: undefined } }).runningTasks.refuses('plain'), false);
  assert.deepEqual((await tasks.runningTasks.list('acp:kimi/c')).tasks, [], 'no feed yet: nothing is listed');
  tasks.bindTaskTurns(() => [
    { status: 'inProgress', items: [{ id: 'c1', agent: { key: 'a', description: 'Search', status: 'running' } }] },
  ]);
  assert.equal((await tasks.runningTasks.list('acp:kimi/c')).tasks.length, 1);
});

test('the dev host says what each task request means', () => {
  assert.match(explainRequest('chat.tasks', { chatId: 'c1' }), /reads the running tasks of chat c1/);
  assert.match(explainRequest('chat.taskStop', { chatId: 'c1', taskId: 'x' }), /stops a running task in chat c1/);
});

test('a Claude Code chat main holds no state for lists nothing', async () => {
  const r = live();
  r.live.controller.state.get = () => undefined;
  assert.deepEqual((await createPhoneTasks({ live: r.live }).runningTasks.list('claude/c')).tasks, []);
});
