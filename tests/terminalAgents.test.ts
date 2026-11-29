// shared/terminalAgents.mjs: terminal chat kinds and keys, user commands, what a launch runs, and what a hook event says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TERMINAL_PRESETS,
  hookStatus,
  isTerminal,
  launchFor,
  launchOf,
  newUserAgentId,
  parseTerminalKey,
  sessionIdOf,
  terminalKind,
  terminalPreset,
  userAgents,
  validAgentId,
} from '../shared/terminalAgents.mjs';
import { parseKind } from '../shared/harnessKind.mjs';

test('a terminal kind and key name their agent and session, and nothing else reads as one', () => {
  assert.equal(terminalKind('aider'), 'terminal:aider');
  assert.equal(isTerminal('terminal:aider:x'), true);
  assert.equal(isTerminal('acp:kimi:x'), false);
  assert.equal(isTerminal(null), false);
  assert.deepEqual(parseTerminalKey('terminal:u-ab1:9f'), { agent: 'u-ab1', id: '9f' });
  assert.equal(parseTerminalKey('terminal:aider'), null);
  assert.equal(parseTerminalKey('terminal:Aider:x'), null);
  assert.equal(parseTerminalKey('terminal:a:b:c'), null);
  assert.equal(parseTerminalKey(undefined), null);
  assert.deepEqual(parseKind('terminal:aider'), { family: 'terminal', basic: null, agent: 'aider' });
});

test('agent ids are a preset or a user command of its own spelling', () => {
  assert.equal(validAgentId('claude'), true);
  assert.equal(validAgentId('nope'), false);
  assert.equal(validAgentId('u-1a2b'), true);
  assert.equal(validAgentId('u-'), false);
  assert.equal(validAgentId(3), false);
  assert.equal(terminalPreset('codex')?.label, 'Codex');
  assert.equal(terminalPreset('nope'), null);
  assert.ok(TERMINAL_PRESETS.every((p) => validAgentId(p.id)));
  assert.equal(newUserAgentId('AB-12!cdEF99887766'), 'u-ab12cdef9988');
  assert.equal(newUserAgentId('!!'), 'u-0');
});

test('user commands from prefs keep only rows with an id, a label and a command, each id once', () => {
  assert.deepEqual(userAgents('x'), []);
  assert.deepEqual(
    userAgents([
      null,
      'row',
      { id: 'u-a', label: ' Mine ', command: ' run me ' },
      { id: 'u-a', label: 'dup', command: 'x' },
      { id: 'bad', label: 'x', command: 'y' },
      { id: 'u-b', label: '', command: 'y' },
      { id: 'u-c', label: 'x', command: 3 },
      { id: 'u-d', label: 3, command: 'y' },
    ]),
    [{ id: 'u-a', label: 'Mine', command: 'run me' }],
  );
});

test('a launch runs a preset with its arguments and resume, or a user command as typed', () => {
  assert.deepEqual(launchFor('goose', []), {
    agent: 'goose',
    label: 'Goose',
    argv: ['goose', 'session'],
    command: null,
    hooks: null,
    resumes: null,
  });
  assert.deepEqual(launchFor('claude', [], 's1')?.argv, ['claude', '--resume', 's1']);
  assert.equal(launchFor('claude', [], 's1')?.resumes, 's1');
  // a preset with no resume takes no session
  assert.deepEqual(launchFor('aider', [], 's1')?.argv, ['aider']);
  assert.equal(launchFor('aider', [], 's1')?.resumes, null);
  assert.deepEqual(launchFor('u-a', [{ id: 'u-a', label: 'Mine', command: 'mine --go' }]), {
    agent: 'u-a',
    label: 'Mine',
    argv: null,
    command: 'mine --go',
    hooks: null,
    resumes: null,
  });
  assert.equal(launchFor('u-gone', []), null);
});

test('a saved launch reads back only when it is one', () => {
  const good = { agent: 'claude', label: 'Claude Code', argv: ['claude'], command: null, hooks: 'claude', resumes: 's' };
  assert.deepEqual(launchOf(good), good);
  assert.deepEqual(launchOf({ agent: 'u-a', command: 'x', hooks: 'claude' }), {
    agent: 'u-a',
    label: 'u-a',
    argv: null,
    command: 'x',
    hooks: null,
    resumes: null,
  });
  assert.equal(launchOf({ ...good, hooks: 'other' })?.hooks, null);
  assert.equal(launchOf(null), null);
  assert.equal(launchOf({ agent: 'claude', argv: ['claude'], command: 'x' }), null);
  assert.equal(launchOf({ agent: 'claude' }), null);
  assert.equal(launchOf({ agent: 'claude', argv: [1] }), null);
  assert.equal(launchOf({ agent: 'nope', argv: ['x'] }), null);
  assert.equal(launchOf({ agent: 'u-a', command: '  ' }), null);
});

test('hook events say working, waiting or done, and name the agent session', () => {
  const claude = (name: string, extra = {}) => hookStatus({ hook_event_name: name, session_id: 's1', ...extra });
  assert.deepEqual(claude('UserPromptSubmit'), { status: 'working', session: 's1', message: null });
  assert.deepEqual(claude('PostToolUse'), { status: 'working', session: 's1', message: null });
  assert.deepEqual(claude('Notification', { message: ' Needs permission ' }), {
    status: 'waiting',
    session: 's1',
    message: 'Needs permission',
  });
  // the idle reminder after a finished turn asks nothing
  assert.deepEqual(claude('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' }), {
    status: null,
    session: 's1',
    message: null,
  });
  // a session id that could read as an option, or any other shape, names no session
  assert.equal(hookStatus({ hook_event_name: 'Stop', session_id: '--skip-checks' })?.session, null);
  assert.equal(hookStatus({ type: 'agent-turn-complete', 'thread-id': 'a b' })?.session, null);
  assert.equal(sessionIdOf('0199a-b_c.d'), '0199a-b_c.d');
  assert.equal(sessionIdOf(3), null);
  assert.deepEqual(claude('Stop'), { status: 'done', session: 's1', message: null });
  assert.deepEqual(claude('SessionStart'), { status: null, session: 's1', message: null });
  assert.equal(claude('PreCompact'), null);
  assert.deepEqual(hookStatus({ hook_event_name: 'Stop', session_id: '' }), { status: 'done', session: null, message: null });
  assert.deepEqual(hookStatus({ type: 'agent-turn-complete', 'thread-id': 't1', 'last-assistant-message': 'All set' }), {
    status: 'done',
    session: 't1',
    message: 'All set',
  });
  assert.equal(hookStatus({ type: 'other' }), null);
  assert.equal(hookStatus([]), null);
  assert.equal(hookStatus('x'), null);
});
