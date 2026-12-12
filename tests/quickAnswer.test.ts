// What the menu bar may answer without opening the chat: only a command Lock Screen triage allows and the row shows whole, on every harness; every other card is held.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { QUICK_COMMAND_MAX, commandText, quickAnswerOf } from '../shared/quickAnswer.mjs';

const require = createRequire(import.meta.url);
const { cardOf } = require('../electron/capabilities/browser/chromePanelCards.cjs');
const quick = (approval: any, folder?: any) => quickAnswerOf(approval, cardOf(approval, ''), folder);
const bash = (command: string) => ({ method: 'claude/permission', params: { toolName: 'Bash', input: { command } } });
/** A chat folder at /w/app holding src/ and src/a.ts. */
const folder = {
  editable: () => false,
  within: (dir: string) => dir === '/w/app',
  readable: (file: string) => (file === 'src' ? ('directory' as const) : file === 'src/a.ts' ? ('file' as const) : null),
};

test('commands that only read are offered; those naming a path need the chat folder', () => {
  for (const command of ['git status', 'git log --oneline main', 'pwd', 'ls', 'which -a node']) assert.ok(quick(bash(command)), command);
  for (const command of ['ls src', 'cat src/a.ts', "grep -n 'two words' src/a.ts"]) {
    assert.equal(quick(bash(command)), null, command);
    assert.equal(quick(bash(command), folder)?.command, command);
  }
});

test('tests and builds, deletes, publishing, chaining and what a row cannot show whole are held, folder or not', () => {
  for (const command of [
    '',
    'npm test',
    'pytest',
    'cargo build',
    'go test',
    'make check',
    'tsc',
    'rm src/a.ts',
    'npm publish',
    'git push origin main',
    'git diff --output=x',
    'curl https://pay.example/charge',
    'git status && rm -rf /',
    'git status | sh',
    'cat src/a.ts > out',
    'cat /etc/passwd',
    'git status\nrm x',
    'cat\u00a0src/a.ts',
    "grep '\u202e' src/a.ts",
    `git log ${'-1 '.repeat(QUICK_COMMAND_MAX)}`,
  ])
    assert.equal(quick(bash(command), folder), null, JSON.stringify(command));
});

test('a shell wrapper reads as the script it runs; anything else stays as asked', () => {
  assert.equal(commandText(['bash', '-lc', 'npm test']), 'npm test');
  assert.equal(commandText(['/bin/zsh', '-c', 'ls']), 'ls');
  assert.equal(commandText(['git', 'status']), 'git status');
  assert.equal(commandText(['bash', '-x', 'a']), 'bash -x a');
  assert.equal(commandText(['git', 1]), '');
  assert.equal(commandText("/bin/zsh -lc 'npm test'"), 'npm test');
  assert.equal(commandText('npm test'), 'npm test');
  assert.equal(commandText(undefined), '');
});

test("Claude Code's, Codex's and a basic harness's safe commands offer Allow once and Deny", () => {
  assert.deepEqual(
    quick({ method: 'claude/permission', params: { toolName: 'Bash', input: { command: 'git status', description: 'Show changes' } } }),
    {
      command: 'git status',
      folder: '',
      allow: 'once',
      deny: 'deny',
    },
  );
  assert.deepEqual(
    quick({ method: 'item/commandExecution/requestApproval', params: { command: ['bash', '-lc', ' git status '], cwd: '/w/app' } }, folder),
    {
      command: 'git status',
      folder: '/w/app',
      allow: 'once',
      deny: 'deny',
    },
  );
  assert.equal(quick({ method: 'execCommandApproval', params: { command: ['git', 'status'] } })?.command, 'git status');
  // a folder it was not shown, or one outside the chat's
  const codex = (cwd: string) => ({ method: 'item/commandExecution/requestApproval', params: { command: 'pwd', cwd } });
  assert.equal(quick(codex('/w/app')), null);
  assert.equal(quick(codex('/elsewhere'), folder), null);
  const acp = {
    method: 'acp/permission',
    params: {
      toolCall: { kind: 'execute', title: 'Show changes', rawInput: { command: 'git status' } },
      options: [
        { optionId: 'always', kind: 'allow_always' },
        { optionId: 'once', kind: 'allow_once' },
        { optionId: 'no', kind: 'reject_once' },
      ],
    },
  };
  assert.deepEqual(quick(acp), { command: 'git status', folder: '', allow: 'o0', deny: 'deny' });
});

test('a card that asks for more, or is not a command, is held for the chat', () => {
  const run = (params: object) => quick({ method: 'item/commandExecution/requestApproval', params: { command: 'git status', ...params } });
  assert.equal(run({ networkApprovalContext: { host: 'x' } }), null);
  assert.equal(run({ additionalPermissions: {} }), null);
  assert.equal(run({ grantRoot: '/' }), null);
  assert.equal(run({ reason: 'Allow running outside the sandbox with network?' }), null);
  const claude = (params: object, input: object = {}) =>
    quick({ method: 'claude/permission', params: { toolName: 'Bash', input: { command: 'git status', ...input }, ...params } });
  assert.ok(claude({}, { timeout: 5 }));
  assert.equal(claude({}, { dangerouslyDisableSandbox: true }), null);
  assert.equal(claude({}, { run_in_background: true }), null);
  assert.equal(claude({ blockedPath: '/etc' }), null);
  assert.equal(claude({ decisionReason: 'Safety check' }), null);
  const acp = (toolCall: object, options: object[] | undefined, warning?: string) =>
    quick({ method: 'acp/permission', params: { toolCall, options, warning } });
  const once = [{ optionId: 'y', kind: 'allow_once' }];
  const call = { kind: 'execute', rawInput: { command: 'git status' } };
  assert.equal(acp(call, once, 'This deletes files'), null);
  assert.equal(acp({ ...call, kind: 'delete' }, once), null);
  assert.equal(acp(call, [{ optionId: 'a', kind: 'allow_always' }]), null);
  assert.equal(acp(call, undefined), null);
  assert.equal(quickAnswerOf({ method: 'acp/permission', params: { toolCall: call, options: 'all' } }, { choices: [] }), null);
  assert.equal(acp({ kind: 'execute' }, once), null);
  assert.equal(acp({ ...call, rawInput: { command: 'ls', workdir: '/Users/x/.aws' } }, once), null);
  assert.equal(acp({ ...call, rawInput: { command: 'ls', env: {} } }, once), null);
  assert.equal(acp({ ...call, locations: [{ path: '/Users/x/.aws' }] }, once), null);
  assert.ok(acp({ ...call, locations: [] }, once));
  assert.equal(quick({ method: 'item/fileChange/requestApproval', params: {} }), null);
  assert.equal(quick({ method: 'claude/permission', params: { toolName: 'ExitPlanMode', input: {} } }), null);
  assert.equal(quick({ method: 'sage/computerConfirm', params: { kind: 'computerConfirm', macOnly: 'payment' } }), null);
});

test('a card without both plain choices, or with a held or confirmed one, is never one click', () => {
  const approval = { method: 'item/commandExecution/requestApproval', params: { command: 'git status' } };
  const yes = { key: 'once' };
  const no = { key: 'deny' };
  for (const card of [
    null,
    { inApp: true },
    { macOnly: true },
    { kind: 'plan', choices: [yes, no] },
    {},
    { choices: [yes] },
    { choices: [no] },
    { choices: [{ ...yes, hold: true }, no] },
    { choices: [{ ...yes, confirm: 'Sure?' }, no] },
  ])
    assert.equal(quickAnswerOf(approval, card), null, JSON.stringify(card));
  assert.ok(quickAnswerOf(approval, { choices: [yes, no] }));
  assert.equal(quickAnswerOf({ method: 'execCommandApproval' }, { choices: [yes, no] }), null);
  assert.equal(quickAnswerOf({ method: 'acp/permission' }, { choices: [yes, no] }), null);
});
