// A chat's task list is kept current (electron/session/orchestration/listReminder.cjs): after a run of tool calls that
// end with no update_task_list, the agent is shown the list again as context the user doesn't see. Claude Code takes it
// after its next tool call (a PostToolUse hook, or PostToolUseFailure), Codex as a developer note added to its running
// thread; a sub-agent's calls don't count, a harness with no such channel (ACP) is sent nothing, and an update, a
// wrap_up or a new turn starts the count again.
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { orchestration } from './support/orchestration-harness.ts';
import { loadMain, unloadMain } from './support/electron-main-harness.ts';

const require = createRequire(import.meta.url);
const { createOrchestration } = require('../electron/app/orchestration.cjs');
const { prepareSessionTools } = require('../electron/harness/claude/sessionTools.cjs');
const { CodexAdapter } = require('../electron/harness/codex.cjs');
const { dropListOnSwitch } = require('../electron/session/orchestration/turnBox.cjs');

after(() => unloadMain());

/** Claude Code reminds its agent of its own list after 10 turns without an update. */
const REMIND_AFTER = 10;

const ITEMS = [
  { content: 'Merge the earlier change', status: 'in_progress' },
  { content: 'Map the code', status: 'in_progress' },
  { content: 'Write it', status: 'pending' },
];

/** The app's orchestrator over a fake controller: chat `top` with its harness's live events. */
function app(t: any, { codexFails = false } = {}) {
  const h = orchestration();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'list-reminder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  h.records.set('top', { id: 'top', segments: [], meta: {} });
  const controller: any = h.controller;
  let current = true;
  controller.chatOf = () => 'top';
  // a sub-agent's thread is charged to its chat, whose own thread is `thread`
  controller.requestChat = () => 'top';
  controller.requestThread = () => 'thread';
  controller.isCurrentSource = () => current;
  const noted: [string, string][] = [];
  const live: any = {
    controller,
    chats: h.orch.o.chats,
    peerRuntime: { readReference: async () => ({ turns: [] }), referenceWindow: () => true },
    codex: {
      chatName: () => null,
      noteModel: async (threadId: string, text: string) => {
        noted.push([threadId, text]);
        if (codexFails) throw new Error('method not found');
      },
    },
  };
  const orch = createOrchestration({
    file: path.join(dir, 'orchestration.json'),
    live,
    prefs: () => ({}),
    starter: { prefs: () => ({}) },
    usable: async () => true,
    send: async () => ({ started: true }),
    projectOf: async () => dir,
    worktreeInfo: () => null,
    owner: (c: any) => c.chatId,
    ipcMain: { handle: () => {} },
    broadcastAll: () => {},
  });
  let n = 0;
  const claudeCall = (parent: string | null = null, failed = false) => {
    const id = `tool${++n}`;
    const emit = (type: string, content: unknown[]) =>
      controller.onLiveEvent('claude', {
        kind: 'message',
        key: 'claude:s',
        msg: { type, parent_tool_use_id: parent, message: { content } },
      });
    emit('assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } }]);
    emit('user', [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: failed }]);
  };
  const codexCall = (threadId = 'thread') => {
    const item = { id: `item${++n}`, type: 'commandExecution', command: 'ls', status: 'completed' };
    controller.onLiveEvent('codex', { method: 'item/started', params: { threadId, turnId: 'turn', item } });
    controller.onLiveEvent('codex', { method: 'item/completed', params: { threadId, turnId: 'turn', item } });
  };
  const times = (count: number, call: () => void) => {
    for (let i = 0; i < count; i++) call();
  };
  return {
    h,
    orch,
    controller,
    noted,
    claudeCall,
    codexCall,
    times,
    take: (): string | null => orch.listReminder.take('top'),
    /** the agent sends its list: the handler runs, then the harness reports that call's own end */
    list: (call: () => void = claudeCall) => {
      orch.taskList('top', { items: ITEMS });
      call();
    },
    left: () => {
      current = false;
    },
  };
}

test('Claude Code: after enough tool results with no update, the list is due once, with every step and its status', (t) => {
  const f = app(t);
  f.list();
  f.times(REMIND_AFTER - 1, f.claudeCall);
  assert.equal(f.take(), null);
  // a failed call counts like any other
  f.claudeCall(null, true);
  const text = f.take()!;
  assert.match(text, /from MoPilot, not from the user/);
  assert.match(text, /update_task_list/);
  assert.match(text, /1\. \[in_progress\] Merge the earlier change\n2\. \[in_progress\] Map the code\n3\. \[pending\] Write it$/);
  assert.doesNotMatch(text, /before the user’s latest message/);
  assert.equal(f.take(), null);
  // still not updated: due again after as many more
  f.times(REMIND_AFTER, f.claudeCall);
  assert.match(f.take()!, /Map the code/);
  // only the ends are counted, so nothing of a call is held once it has been read
  assert.equal(f.orch.listReminder.events.pending.size, 0);
});

test('an update, wrap_up and a new turn each start the count again and drop a reminder that was waiting', async (t) => {
  const f = app(t);
  f.list();
  const starts = [
    () => {
      f.orch.taskList('top', { advance: true });
      f.claudeCall();
    },
    () => {
      f.orch.wrapUp('top', { recap: 'Done so far' });
      f.claudeCall();
    },
    () => f.controller.beforeDispatch({ chatId: 'top', kind: 'turn', item: { id: 'next', opts: {} }, ref: f.controller.ref('top') }),
  ];
  for (const start of starts) {
    f.times(REMIND_AFTER, f.claudeCall);
    await start();
    assert.equal(f.take(), null);
    f.times(REMIND_AFTER - 1, f.claudeCall);
    assert.equal(f.take(), null);
    f.claudeCall();
    assert.ok(f.take());
  }
});

test('a message steered into the running turn leaves the count, and the list is said to be from before it', async (t) => {
  const f = app(t);
  f.list();
  f.times(REMIND_AFTER - 1, f.claudeCall);
  await f.controller.beforeDispatch({
    chatId: 'top',
    kind: 'steer',
    item: { id: 's', opts: { human: true } },
    ref: f.controller.ref('top'),
  });
  f.claudeCall();
  assert.match(f.take()!, /still the plan from before the user’s latest message: send the whole list for that message/);
});

test('a sub-agent’s calls, a segment the chat left, a chat with no list and MoMo’s chats count nothing', (t) => {
  const f = app(t);
  f.times(REMIND_AFTER, f.claudeCall);
  assert.equal(f.take(), null);
  f.list();
  f.times(REMIND_AFTER, () => f.claudeCall('agent-call'));
  f.times(REMIND_AFTER, () => f.codexCall('sub-agent'));
  assert.equal(f.take(), null);
  assert.deepEqual(f.noted, []);
  f.h.records.get('top').meta.momo = 'main';
  f.times(REMIND_AFTER, f.claudeCall);
  assert.equal(f.take(), null);
  delete f.h.records.get('top').meta.momo;
  f.left();
  f.times(REMIND_AFTER, f.claudeCall);
  assert.equal(f.take(), null);
});

test('a reminder that was due is not given for a list that is gone', (t) => {
  const f = app(t);
  f.list();
  f.times(REMIND_AFTER, f.claudeCall);
  dropListOnSwitch(f.orch, 'top');
  assert.equal(f.take(), null);
});

test('Codex: the reminder is added to the chat’s running thread, and a Codex that refuses it is only noted', async (t) => {
  const f = app(t, { codexFails: true });
  f.list(f.codexCall);
  f.times(REMIND_AFTER - 1, () => f.codexCall());
  assert.deepEqual(f.noted, []);
  f.codexCall();
  assert.equal(f.noted.length, 1);
  assert.equal(f.noted[0][0], 'thread');
  assert.match(f.noted[0][1], /3\. \[pending\] Write it$/);
  // nothing waits for Claude Code's hook, and the refusal is not an unhandled rejection
  assert.equal(f.take(), null);
  await new Promise((r) => setImmediate(r));
});

test('a harness with no way to add context the user doesn’t see (ACP) is sent nothing', (t) => {
  const f = app(t);
  f.list();
  f.times(REMIND_AFTER, () =>
    f.controller.onLiveEvent('acp', {
      kind: 'update',
      key: 'acp:x',
      update: { sessionUpdate: 'tool_call', toolCallId: 'a', status: 'completed' },
    }),
  );
  assert.equal(f.take(), null);
  assert.deepEqual(f.noted, []);
});

test('the reminder due for a session is null before main’s orchestrator or its reminder exists', () => {
  const { listReminderDue } = require('../electron/session/orchestration/listReminder.cjs');
  assert.equal(listReminderDue(undefined, 'c'), null);
  assert.equal(listReminderDue({}, 'c'), null);
  const orchestrator = { listReminder: { take: (chatId: string) => (chatId === 'c' ? 'the list' : null) } };
  assert.equal(listReminderDue(orchestrator, 'c'), 'the list');
  assert.equal(listReminderDue(orchestrator, 'x'), null);
});

test('CodexAdapter.noteModel adds a developer item to the thread, not a message from the user', async () => {
  const sent: any[] = [];
  await CodexAdapter.prototype.noteModel.call({ request: async (...a: any[]) => void sent.push(a) }, 'thread', 'a note');
  const item = { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'a note' }] };
  assert.deepEqual(sent, [['thread/inject_items', { threadId: 'thread', items: [item] }]]);
});

/** The options a Claude Code session of a chat starts with, with MoPilot's tools `names`. */
async function claudeOptions(
  names: string[],
  listReminder?: (chatId: string) => string | null,
  started = { chatId: 'c1', chatOfProcess: () => 'c1' },
) {
  const options: any = { hooks: { PostToolUse: [{ hooks: ['theirs'] }] } };
  const state = {
    isolated: () => false,
    sageTools: {
      listReminder,
      registry: { list: () => names.map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })) },
      sessions: { open: () => ({ serverName: 'sage_x' }), end: () => {} },
    },
    sdk: async () => ({ createSdkMcpServer: (o: any) => o, tool: (...a: any[]) => a }),
  };
  await prepareSessionTools(
    state,
    { takesPluginDirs: () => false },
    '/cli',
    options,
    {},
    { chatId: started.chatId },
    'k1',
    started.chatOfProcess,
  );
  return options;
}

test('a Claude Code session with the task list gets the reminder after its own tool call, never in a sub-agent', async () => {
  const asked: string[] = [];
  let due: string | null = null;
  const options = await claudeOptions(['update_task_list'], (chatId) => {
    asked.push(chatId);
    const text = due;
    due = null;
    return text;
  });
  assert.deepEqual(options.hooks.PostToolUse[0], { hooks: ['theirs'] });
  for (const [event, matcher] of [
    ['PostToolUse', options.hooks.PostToolUse[1]],
    ['PostToolUseFailure', options.hooks.PostToolUseFailure[0]],
  ] as const) {
    const hook = matcher.hooks[0];
    assert.deepEqual(await hook({ tool_name: 'Bash' }), {});
    due = 'the list';
    assert.deepEqual(await hook({ tool_name: 'Bash', agent_id: 'sub' }), {});
    assert.deepEqual(await hook({ tool_name: 'Bash' }), { hookSpecificOutput: { hookEventName: event, additionalContext: 'the list' } });
  }
  assert.deepEqual(asked, ['c1', 'c1', 'c1', 'c1']);
});

test('a Claude Code session without the task list gets no hook', async () => {
  const options = await claudeOptions(['show_pane'], () => 'never');
  assert.deepEqual(options.hooks, { PostToolUse: [{ hooks: ['theirs'] }] });
});

test('a session whose tools cannot report the list is sent no reminder text', async () => {
  const options = await claudeOptions(['update_task_list']);
  assert.deepEqual(await options.hooks.PostToolUse[1].hooks[0]({ tool_name: 'Bash' }), {});
});

test('a session started without its chat finds it from the session, as an edit-message rewind does', async () => {
  const asked: string[] = [];
  const options = await claudeOptions(['update_task_list'], (chatId) => (asked.push(chatId), 'the list'), {
    chatId: '',
    chatOfProcess: () => 'from-process',
  });
  const hook = options.hooks.PostToolUse[1].hooks[0];
  assert.deepEqual(await hook({ tool_name: 'Bash' }), {
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'the list' },
  });
  assert.deepEqual(asked, ['from-process']);
});

test('main hands Claude Code’s sessions the reminder of a chat’s list; a chat with none due has none', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const h = await loadMain();
  await h.ready();
  const tools = h.claude.setTools.mock.calls.at(-1).arguments[0];
  assert.equal(tools.listReminder('no-such-chat'), null);
});
