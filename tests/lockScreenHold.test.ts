// Lock Screen triage (#6151): the sealed card a Mac's push carries, and what each harness's approval lets a notification do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cardFresh, CARD_MAX_AGE_MS, createCardPush, detailText, MAX_CARD_BLOB_BYTES } from '../shared/remote/cardPush.mjs';
import { lockFacts } from '../shared/lockScreenHold.mjs';
import { safeEditPath } from '../shared/lockScreenFiles.mjs';
import { CARD_PUSH_PAD_BYTES } from '../shared/remote/pushSettings.mjs';
import { prim } from './support/remoteKit.ts';

const require = createRequire(import.meta.url);
const { cardOf } = require('../electron/capabilities/browser/chromePanelCards.cjs');
const cards = createCardPush(prim);

/* -- the sealed card ------------------------------------------------ */

const sealBase = {
  key: new Uint8Array(32).fill(3),
  ref: 'ref1',
  requestId: 'v1',
  rev: 0,
  card: {
    machine: 'Studio Mac',
    title: 'Fix flaky login',
    agent: 'Codex',
    tool: 'execute',
    line: 'git status',
  },
  at: 5_000_000,
  pad: CARD_PUSH_PAD_BYTES,
};
const openOf = (sealed: string) => cards.open({ sealed, ref: 'ref1', keys: [sealBase.key] })!.card;

test('a Mac card: details carry title, agent and line; minimal carries the ids alone; both are one length', () => {
  const full = cards.seal({ ...sealBase, detail: 'full' })!;
  const bare = cards.seal({ ...sealBase, detail: 'minimal' })!;
  assert.equal(full.length, bare.length, 'the relay cannot tell them apart');
  assert.deepEqual(openOf(bare), { at: 5000 });
  assert.equal(detailText(openOf(bare)), null);
  assert.deepEqual(detailText(openOf(full)), {
    title: 'Fix flaky login',
    body: 'Codex wants to run a command\ngit status · Studio Mac',
  });
  const titled = openOf(cards.seal({ ...sealBase, detail: 'minimal', titled: true })!);
  assert.deepEqual(detailText(titled), { title: 'Fix flaky login', body: '' });
  assert.deepEqual(detailText({ agent: 'Claude Code', tool: 'question' }), {
    title: 'MoPilot',
    body: 'Claude Code has a question',
  });
  assert.deepEqual(detailText({ agent: 'Pi', tool: 'edit', question: true, machine: 'Mac' }), {
    title: 'Mac',
    body: 'Pi has a question\nMac',
  });
});

test('long text in a wide script gives up its longest parts and still fits; the ids always do', () => {
  const wide = '漢'.repeat(400);
  const sealed = cards.seal({
    ...sealBase,
    requestId: 'r'.repeat(255),
    detail: 'full',
    card: {
      machine: wide,
      title: wide,
      agent: wide,
      tool: 'execute',
      line: wide,
      stat: wide,
    },
  })!;
  assert.ok(Buffer.from(sealed, 'base64url').length <= MAX_CARD_BLOB_BYTES);
  const card = cards.open({ sealed, ref: 'ref1', keys: [sealBase.key] })!.card;
  assert.equal(card.line, undefined);
  assert.equal(card.agent?.length, 32);
});

test('a stamped card is fresh for a day; an unstamped one is not judged by age', () => {
  assert.equal(cardFresh({ at: 100 }, 100_000 + CARD_MAX_AGE_MS), true);
  assert.equal(cardFresh({ at: 100 }, 100_001 + CARD_MAX_AGE_MS), false);
  assert.equal(cardFresh({}, Number.MAX_SAFE_INTEGER), true);
});

/* -- what a notification may do, per harness ------------------------ */

/** A chat folder at /w, judged by name alone (the real one is in lockScreenAllow.test.ts). */
const anywhere = { editable: () => true, within: () => true, readable: () => 'file' as const };
const inW = {
  editable: (f: string) => f.startsWith('/w/') && safeEditPath(f.slice(3)),
  within: (d: string) => d === '/w',
  readable: (f: string) => (f.startsWith('..') ? null : ('file' as const)),
};
const facts = (a: any) => lockFacts(a, cardOf(a, 'Agent'), inW);
const codex = (command: unknown, more: object = {}) => ({
  id: 1,
  method: 'item/commandExecution/requestApproval',
  params: { command, ...more },
});
const claude = (toolName: string, input: object, more: object = {}) => ({
  id: 'cperm-1',
  method: 'claude/permission',
  params: { toolName, input, ...more },
});
const acp = (
  kind: string | undefined,
  title = 'git status',
  options = [{ optionId: 'a', kind: 'allow_once' }],
  more: object = {},
  rawInput?: object,
) => ({
  id: 'acp-1',
  method: 'acp/permission',
  params: {
    toolCall: { kind, title, ...(rawInput ? { rawInput } : kind === 'execute' ? { rawInput: { command: title } } : {}) },
    options,
    ...more,
  },
});
const acpEdit = (rawInput: object, call: object = {}) => ({
  id: 'acp-2',
  method: 'acp/permission',
  params: { toolCall: { kind: 'edit', title: 'Edit', rawInput, ...call }, options: [{ optionId: 'a', kind: 'allow_once' }] },
});

test('safe commands and ordinary edits of Codex, Claude Code and ACP agents may be allowed once or denied', () => {
  assert.deepEqual(facts(codex(['git', 'status'])), { tool: 'execute', line: 'git status', allow: 'once', deny: 'deny' });
  assert.equal(facts(codex(['/bin/zsh', '-lc', 'git status'], { cwd: '/w' })).allow, 'once');
  assert.deepEqual(facts({ id: 2, method: 'execCommandApproval', params: { command: ['ls'] } }), {
    tool: 'execute',
    line: 'ls',
    allow: 'once',
    deny: 'deny',
  });
  assert.equal(facts(claude('Bash', { command: 'cat README.md' })).allow, 'once');
  assert.deepEqual(facts(claude('Edit', { file_path: '/w/a.ts' })), { tool: 'edit', line: '/w/a.ts', allow: 'once', deny: 'deny' });
  // a notebook runs: it is named, not allowed
  assert.deepEqual(
    [
      facts(claude('NotebookEdit', { notebook_path: '/w/n.ipynb' })).line,
      facts(claude('NotebookEdit', { notebook_path: '/w/n.ipynb' })).allow,
    ],
    ['/w/n.ipynb', null],
  );
  const patch = { id: 4, method: 'applyPatchApproval', params: { fileChanges: { '/w/a.ts': { type: 'update' } } } };
  assert.deepEqual(facts(patch), { tool: 'edit', line: '/w/a.ts', allow: 'once', deny: 'deny' });
  assert.deepEqual(facts(acp('execute')), { tool: 'execute', line: 'git status', allow: 'o0', deny: 'deny' });
  assert.equal(facts(acpEdit({ path: '/w/a.ts' })).allow, 'o0');
  assert.equal(facts(acpEdit({}, { locations: [{ path: '/w/a.ts' }] })).allow, 'o0');
  assert.equal(facts(acpEdit({ patchText: '*** Begin Patch\n*** Update File: /w/a.ts\n*** End Patch' })).allow, 'o0');
});

test('everything else holds Allow and keeps Deny: other commands, network access, grants and tools that cannot be read', () => {
  const held: [any, string][] = [
    [codex(['bash', '-lc', 'rm -rf build']), 'delete'],
    [claude('Bash', { command: 'rmdir old' }), 'delete'],
    [codex('sudo ls'), 'execute'],
    [codex('npm install left-pad'), 'execute'],
    [codex('git pull'), 'execute'],
    [codex('make'), 'execute'],
    [codex('git status', { networkApprovalContext: { host: 'x' } }), 'fetch'],
    [{ id: 5, method: 'applyPatchApproval', params: { fileChanges: { '/w/a.ts': { type: 'delete' } } } }, 'delete'],
    [{ id: 6, method: 'applyPatchApproval', params: { fileChanges: { '/w/a.ts': { delete: {} } } } }, 'delete'],
    [acp('delete', 'Delete a.ts'), 'delete'],
    [acp('fetch', 'Fetch a page'), 'fetch'],
    [acp('execute', 'rm -rf x'), 'delete'],
    [acpEdit({ patchText: '*** Delete File: a.txt' }), 'delete'],
    [acp(undefined, 'Send the invoice'), 'other'],
    [claude('WebFetch', { url: 'https://example.com' }), 'fetch'],
    [claude('mcp__mail__send', {}), 'other'],
    [claude('ExitPlanMode', { plan: 'x' }), 'plan'],
  ];
  for (const [approval, tool] of held) {
    const f = facts(approval);
    assert.deepEqual([f.tool, f.allow, f.deny], [tool, null, 'deny'], JSON.stringify(approval.params));
  }
  // the right tool, but Allow would grant more than was read
  for (const approval of [
    codex('git status', { additionalPermissions: {} }),
    codex('git status', { cwd: '/elsewhere' }),
    codex('bash', { kind: 'writeStdin' }),
    codex([]),
    claude('Bash', { command: 'git status', dangerouslyDisableSandbox: true }),
    claude('Write', { file_path: '/etc/x.ts' }, { blockedPath: '/etc' }),
    claude('Write', { file_path: '/etc/x.ts' }),
    claude('Edit', { file_path: '/w/package.json' }),
    // Codex's file change names no files: its patch may delete or write anywhere
    { id: 3, method: 'item/fileChange/requestApproval', params: { reason: 'write', grantRoot: null } },
    { id: 7, method: 'applyPatchApproval', params: { fileChanges: {} } },
    { id: 8, method: 'applyPatchApproval', params: { fileChanges: { '/w/a.ts': {} }, grantRoot: '/' } },
    // a rename or move writes its new path too, in either spelling
    ...[
      { move_path: '/w/.zshrc' },
      { movePath: '/etc/a.ts' },
      { update: { move_path: '/w/Makefile' } },
      { update: { movePath: '/w/x.sh' } },
    ].map((move) => ({ id: 9, method: 'applyPatchApproval', params: { fileChanges: { '/w/a.ts': { type: 'update', ...move } } } })),
    acp('execute', 'List files', [{ optionId: 'a', kind: 'allow_once' }], {}, {}),
    acp('execute', 'Run', [{ optionId: 'a', kind: 'allow_once' }], {}, { CommandLine: 'git push' }),
    acp('execute', 'ls', [{ optionId: 'a', kind: 'allow_once' }], {}, { command: 'ls', cwd: '/elsewhere' }),
    acp('execute', 'ls', [{ optionId: 'a', kind: 'allow_once' }], {}, { command: 'ls', workdir: '/elsewhere' }),
    acp('execute', 'git status', [{ optionId: 'a', kind: 'allow_always' }]),
    acp('execute', 'git status', [{ optionId: 'a', kind: 'allow_once' }], { warning: 'careful' }),
    acpEdit({}),
    acpEdit({ path: '/w/a.ts', newPath: '/w/.git/hooks/pre-commit' }),
    acpEdit({ path: '/w/a.ts' }, { locations: [{ path: '/w/package.json' }] }),
    acpEdit({ path: 7 }),
    acpEdit({ patchText: '*** Update File: /w/a.ts\n*** Move to: /w/.zshrc' }),
    acpEdit({ path: '/w/a.ts', diff: '--- a\n+++ b' }),
  ])
    assert.equal(facts(approval).allow, null, JSON.stringify(approval.params));
  // without the chat's folder no edit is allowed, and no command that names a folder or a path
  assert.equal(lockFacts(codex('cat a.txt'), cardOf(codex('cat a.txt'), 'A')).allow, null);
  assert.equal(lockFacts(claude('Edit', { file_path: '/w/a.ts' }), cardOf(claude('Edit', { file_path: '/w/a.ts' }), 'A')).allow, null);
  assert.equal(lockFacts(codex('ls', { cwd: '/w' }), cardOf(codex('ls'), 'A')).allow, null);
});

test('questions, MoPilot’s own confirmations and cards only the app finishes allow nothing', () => {
  const none: any[] = [
    claude('AskUserQuestion', {
      questions: [{ question: 'Which?', options: [{ label: 'a' }] }],
    }),
    {
      id: 8,
      method: 'mcpServer/elicitation/request',
      params: {
        serverName: 's',
        message: 'm',
        requestedSchema: { properties: {} },
      },
    },
    {
      id: 9,
      method: 'sage/hostAsk',
      params: { kind: 'computerConfirm', verb: 'pay', macOnly: 'payment' },
    },
    {
      id: 10,
      method: 'sage/approval',
      params: { kind: 'browserOrigin', origin: 'https://example.com' },
    },
    { id: 11, method: 'something/new', params: {} },
    {
      id: 12,
      method: 'item/permissions/requestApproval',
      params: { permissions: {} },
    },
  ];
  for (const approval of none) {
    const f = facts(approval);
    assert.equal(f.allow, null, approval.method);
  }
  assert.deepEqual(lockFacts(codex('ls'), null), {
    tool: 'other',
    line: '',
    allow: null,
    deny: null,
  });
  assert.deepEqual(lockFacts(codex('ls'), { inApp: true }), {
    tool: 'other',
    line: '',
    allow: null,
    deny: null,
  });
  assert.equal(facts(none[0]).tool, 'question');
});

test('a request missing its parts is read as holding Allow, never as an error', () => {
  const card = { choices: [{ key: 'once' }, { key: 'o0' }, { key: 'deny' }] };
  for (const method of ['item/commandExecution/requestApproval', 'applyPatchApproval', 'acp/permission'])
    assert.equal(lockFacts({ method }, card, anywhere).allow, null, method);
  assert.equal(lockFacts({ method: 'item/fileChange/requestApproval' }, card, anywhere).allow, null);
  const untitled = {
    method: 'acp/permission',
    params: { toolCall: { kind: 'edit', locations: [{ path: 'a.ts' }] }, options: [{ kind: 'allow_once' }] },
  };
  assert.deepEqual(lockFacts(untitled, card, anywhere), { tool: 'edit', line: 'a.ts', allow: 'o0', deny: 'deny' }, 'named by its file');
  assert.equal(lockFacts({ ...untitled, params: { ...untitled.params, toolCall: { kind: 'edit' } } }, card, anywhere).line, '');

  // a basic harness's request without options is one for the app, with neither answer
  assert.deepEqual(
    lockFacts(
      { method: 'acp/permission', params: { toolCall: { kind: 'execute', title: 'ls', rawInput: { command: 'ls' } } } },
      card,
      anywhere,
    ),
    {
      tool: 'execute',
      line: 'ls',
      allow: null,
      deny: null,
    },
  );
});

test('a basic harness’s call is allowed only when its whole input is understood', () => {
  const run = (rawInput: object) => facts(acp('execute', 'Run', undefined, {}, rawInput)).allow;
  assert.equal(run({ command: 'git status', description: 'tests', timeout: 5, cwd: '/w', workdir: '' }), 'o0');
  assert.equal(run({ CommandLine: 'cat a.txt', Cwd: '/w', explanation: 'read' }), 'o0');
  assert.equal(run({ cmd: 'cat a.txt' }), 'o0');
  assert.equal(run({ cmd: 'cat ../a.txt' }), null);
  for (const input of [
    // arguments beside the command, a sandbox switch, another spelling of a folder, two commands
    { command: 'cat', args: ['/etc/passwd'] },
    { command: 'git status', dangerouslyDisableSandbox: true },
    { command: 'git status', sandbox_permissions: 'require_escalated' },
    { command: 'cat id_rsa', dir_path: '/elsewhere' },
    { command: 'cat id_rsa', directory: '/elsewhere' },
    { command: 'cat id_rsa', Cwd: '/elsewhere' },
    { command: 'cat id_rsa', cwd: '/w', workdir: '/elsewhere' },
    { command: 'ls', cwd: 7 },
    { command: 'ls', cmd: 'make' },
  ])
    assert.equal(run(input), null, JSON.stringify(input));
  assert.equal(facts(acpEdit({ path: '/w/a.ts', old_string: 'a', new_string: 'b' })).allow, 'o0');
  assert.equal(facts(acpEdit({ path: '/w/a.ts' }, { content: [{ type: 'diff', path: '/w/b.ts' }, { type: 'content' }] })).allow, 'o0');
  for (const [input, call] of [
    [{ path: '/w/a.ts' }, { content: [{ type: 'diff', path: '/etc/hosts', newText: 'x' }] }],
    [{ path: '/w/a.ts' }, { content: [{ type: 'diff' }] }],
    [{ TargetFile: '/Users/x/.zshrc' }, { locations: [{ path: '/w/a.ts' }] }],
    [{ path: '/w/a.ts', edits: [{ path: '.env' }] }, {}],
    [{ path: '/w/a.ts', destination: '/w/b.ts' }, {}],
  ] as [object, object][])
    assert.equal(facts(acpEdit(input, call)).allow, null, JSON.stringify([input, call]));
});

test('a path read by a call that names two folders must lead to the same thing from both', () => {
  const split = { ...anywhere, readable: (_: string, dir?: string) => (dir === '/a' ? ('file' as const) : ('directory' as const)) };
  const call = acp('execute', 'Read', undefined, {}, { command: 'ls x', cwd: '/a', workdir: '/b' });
  assert.equal(lockFacts(call, cardOf(call, 'A'), split).allow, null);
  assert.equal(lockFacts(call, cardOf(call, 'A'), anywhere).allow, 'o0');
});
