// What was shown with a saved secret as its name and dots, and is written back: a file, a config, an answer to an agent. Each gets
// the real value or nothing, through the code a window's click runs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { setup as codexAdapter } from './support/codex-adapter/fixture.ts';
import { load, fakeBin, lastQuery } from './support/electron-claude.ts';
import { fakeSpawn } from './support/electron-acp-fake.ts';
import { routineKit, SEARCH } from './support/routine-kit.ts';
import { waitFor } from './support/waitFor.ts';
import { fileChangePatch } from '../src/lib/fileChangePatch.ts';

const require = createRequire(import.meta.url);
const { redactor, createRedactor, DOTS } = require('../shared/secretRedact.cjs');
const { inbound } = require('../shared/secretInbound.cjs');
const { register } = require('../electron/app/ipc/files.cjs');
const { createSecretVault } = require('../electron/platform/secretVault.cjs');
const { TurnChanges } = require('../electron/session/turnChanges.cjs');
const { AcpHost } = require('../electron/harness/acp.cjs');
const steps = require('../electron/capabilities/routines/routineSteps.cjs');
const { replayReport } = require('../electron/capabilities/routines/routineReplay.cjs');

const VALUE = 'write-back-value-Ab3';
const SHOWN = `BACK ${DOTS}`;
redactor.add('BACK', VALUE);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const run = async (cmd: string, args: string[], { cwd }: { cwd: string }) => {
  try {
    return { ok: true, code: 0, stdout: execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: 'pipe' }), stderr: '' };
  } catch (error: any) {
    return { ok: false, code: error.status, stdout: String(error.stdout), stderr: String(error.stderr) };
  }
};
const handlers = new Map<string, (...a: any[]) => any>();
const live: any = {};
register({ handle: (name: string, fn: any) => handlers.set(name, fn) }, { run, live, app: { getPath: () => tmpdir() } });
const applyPatch = (cwd: string, patch: string, reverse: boolean, chat = 'chat') =>
  handlers.get('git:applyPatch')!({}, cwd, patch, reverse, chat);

const cases = {
  removed: [`a\nconst key = "${VALUE}";\nb\n`, 'a\nconst key = process.env.BACK;\nb\n'],
  added: ['a\nb\n', `a\nconst key = "${VALUE}";\nb\n`],
  'in a line beside the change': [`const key = "${VALUE}";\nold\n`, `const key = "${VALUE}";\nnew\n`],
};

for (const [how, [before, after]] of Object.entries(cases))
  test(`Undo and Reapply of a turn with the value ${how}: the file is what it was, for each harness's diff`, async () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'secret-undo-'));
    const file = path.join(cwd, 'x.js');
    git(cwd, 'init', '-q');
    writeFileSync(file, before);
    git(cwd, 'add', '.');
    writeFileSync(file, after);
    const diff = git(cwd, 'diff');
    // Codex sends its turn's diff, opencode a turn_diff update, Claude Code's is the one main takes itself
    const { server, events } = codexAdapter();
    server.notify('turn/diff/updated', { threadId: 't1', turnId: 'u', diff });
    const taken = new TurnChanges(
      async () => 'tree',
      async () => diff,
      null,
      (dir: string) => dir,
    );
    await taken.begin('c', cwd);
    const live = await taken.peek('c');
    const final = await taken.finish('c', 'u');
    const edited = inbound.value({ path: file, kind: { type: 'update' }, diff: diff.slice(diff.indexOf('@@')) });
    const shown = {
      codex: events.at(-1)!.e.params.diff,
      acp: inbound.acp('k', { sessionUpdate: 'turn_diff', diff })[0].diff,
      claude: final,
      'claude, running': live,
      'claude, read back': taken.saved('c', 'u'),
      'claude, laid on its turns': taken.restore('c', [{ id: 'u' }, { id: 'none' }])[0].diff,
      'an edit alone': fileChangePatch(edited, cwd),
    };
    for (const [harness, patch] of Object.entries(shown)) {
      assert.ok(patch.includes(SHOWN) && !patch.includes(VALUE), harness);
      const undone = await applyPatch(cwd, patch, true);
      assert.deepEqual([undone.ok, readFileSync(file, 'utf8')], [true, before], `${harness}: undo`);
      const again = await applyPatch(cwd, patch, false);
      assert.deepEqual([again.ok, readFileSync(file, 'utf8')], [true, after], `${harness}: reapply`);
    }
  });

test('a change whose value can not be put back is refused in words, and the file stays', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'secret-refuse-'));
  const file = path.join(cwd, 'x.js');
  writeFileSync(file, 'now\n');
  redactor.reserve('GONE', 1);
  const patch = (label: string) => `--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-const key = "${label}";\n+now\n`;
  for (const [label, name] of [
    [`GONE ${DOTS}`, 'GONE'],
    [redactor.text(Buffer.from(VALUE).toString('base64')), 'BACK (base64)'],
  ]) {
    const refused = await applyPatch(cwd, patch(label), true);
    assert.deepEqual([refused.ok, refused.stderr], [false, `It holds a secret MoPilot can\u2019t put back: ${name}`]);
    assert.equal(readFileSync(file, 'utf8'), 'now\n');
  }
  // what git says about a line it can't find goes to the window
  const lost = await applyPatch(cwd, `--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-${SHOWN}\n+other\n`, false);
  assert.equal(lost.ok, false);
  assert.ok(!lost.stderr.includes(VALUE));
});

test("an ACP agent's edit, which comes as two texts, is undone and made again", async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'secret-acp-edit-'));
  const file = path.join(cwd, 'x.js');
  const [before, after] = [`const acp = "${VALUE}";\n`, `const acp = env.KEY; // ${VALUE}\n`];
  writeFileSync(file, after);
  const content = [
    { type: 'content', content: { type: 'text', text: VALUE } },
    { type: 'diff', path: file, oldText: before, newText: after },
    { type: 'diff', path: 'new.js', newText: 'x\n' },
    { type: 'diff', path: 'gone.js', oldText: 'x\n' },
  ];
  const [shown] = inbound.acp('k', { sessionUpdate: 'tool_call', toolCallId: 'a', content });
  const [, edit] = shown.content;
  const lines = `@@ -1 +1 @@\n-${edit.oldText}+${edit.newText}`;
  const patch = fileChangePatch({ path: file, kind: { type: 'update' }, diff: lines }, cwd);
  assert.ok(!patch.includes(VALUE));
  assert.equal((await applyPatch(cwd, patch, true)).ok, true);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal((await applyPatch(cwd, patch, false)).ok, true);
  assert.equal(readFileSync(file, 'utf8'), after);
});

test('a label an agent wrote into a file never becomes the value of a secret it was not given', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'secret-forged-'));
  const file = path.join(cwd, 'x.js');
  writeFileSync(file, 'now\n');
  // the removed line never held the value; beside a real one it is still only words
  for (const line of [`forged ${SHOWN}`, inbound.value(`-forged two ${SHOWN} ${VALUE}`).slice(1)]) {
    const patch = `--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-${line}\n+now\n`;
    const refused = await applyPatch(cwd, patch, true);
    assert.deepEqual([refused.ok, refused.stderr], [false, 'It holds a secret MoPilot can\u2019t put back: BACK']);
    assert.equal(readFileSync(file, 'utf8'), 'now\n');
  }
  // the chat's own secret, whose file its agent has: also when the diff was shown before a restart
  const root = mkdtempSync(path.join(tmpdir(), 'secret-own-'));
  const safe = { isEncryptionAvailable: () => true, encryptString: (v: string) => Buffer.from(v), decryptString: String };
  const vault = createSecretVault({ root: () => root, safe: () => safe });
  vault.save('own', 'BACK', VALUE);
  live.secrets = { vault };
  const patch = `--- a/x.js\n+++ b/x.js\n@@ -1 +1 @@\n-kept ${SHOWN}\n+now\n`;
  assert.equal((await applyPatch(cwd, patch, true)).ok, false, 'another chat');
  assert.equal((await applyPatch(cwd, patch, true, 'own')).ok, true);
  assert.equal(readFileSync(file, 'utf8'), `kept ${VALUE}\n`);
  live.secrets = undefined;
});

test('the lines remembered as shown are bounded, the oldest going first', () => {
  const r = createRedactor();
  r.add('K', 'bounded-value-1');
  r.text(Array.from({ length: 5001 }, (_x, i) => `+${i} bounded-value-1`).join('\n'));
  assert.deepEqual(
    [0, 1, 5000].map((i) => r.wasShown(`+${i} K ${DOTS}`)),
    [false, true, true],
  );
  r.text('-plain\n bounded-value-1');
  assert.deepEqual([r.wasShown('-plain'), r.wasShown(` K ${DOTS}`)], [false, false]);
});

test("Codex's settings pass as they are, so a save writes back what it read; a chat's answer shows dots", async () => {
  const config = { config: { mcp_servers: { s: { command: 'x', args: [VALUE], env: { KEY: VALUE } } } } };
  const { a } = codexAdapter({
    'config/read': () => config,
    'mcpServerStatus/list': () => ({ data: [{ name: VALUE }] }),
    'thread/read': () => ({ thread: { id: 't1', preview: VALUE } }),
  });
  assert.deepEqual(await a.request('config/read', {}), config);
  assert.deepEqual(await a.request('mcpServerStatus/list', {}), { data: [{ name: VALUE }] });
  assert.equal((await a.request('thread/read', { threadId: 't1' })).thread.preview, SHOWN);
});

test('a rule allowed on a Codex card, and an answer picked from its question, go back as Codex asked', () => {
  const { a, server, events } = codexAdapter();
  const rule = ['curl', '-H', VALUE];
  server.ask('r1', 'item/commandExecution/requestApproval', { threadId: 't1', command: rule.join(' '), proposedExecpolicyAmendment: rule });
  const card = events.at(-1)!.e.request.params;
  assert.deepEqual(card.proposedExecpolicyAmendment, ['curl', '-H', SHOWN]);
  a.respond('r1', { decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: card.proposedExecpolicyAmendment } } });
  assert.deepEqual(server.sent.at(-1), {
    id: 'r1',
    result: { decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: rule } } },
  });
  // the same id from a Codex that started again, with nothing to hide: dots a person writes stay
  server.ask('r2', 'item/tool/requestUserInput', { threadId: 't1', questions: [{ id: 'q', question: VALUE }] });
  server.ask('r2', 'item/tool/requestUserInput', { threadId: 't1', questions: [{ id: 'q', question: 'Which?' }] });
  a.respond('r2', { answers: { q: { answers: [SHOWN] } } });
  assert.deepEqual(server.sent.at(-1).result, { answers: { q: { answers: [SHOWN] } } });
});

async function claudeSession(name: string) {
  const t = load();
  const key = `claude:${name}`;
  await t.claude.send(key, { bin: fakeBin(`${name}/claude`), sessionId: name, ephemeral: true }, { role: 'user', content: 'go' });
  const event = (kind: string) => t.events.filter((e: any) => e.kind === kind).at(-1);
  return { ...t, key, options: lastQuery().options, event };
}

test("a rule allowed for the session in Claude Code, and a question's answer, go back as it asked", async () => {
  const s = await claudeSession('rules');
  const input = { command: `curl -H ${VALUE}` };
  const suggestions = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: input.command }], behavior: 'allow' }];
  const allowed = s.options.canUseTool('Bash', input, { toolUseID: 't1', suggestions });
  let card = s.event('permission');
  assert.ok(!JSON.stringify(card).includes(VALUE));
  await s.call('claude:permission', card.requestId, {
    behavior: 'allow',
    updatedInput: card.input,
    updatedPermissions: card.suggestions,
  });
  assert.deepEqual(await allowed, { behavior: 'allow', updatedInput: input, updatedPermissions: suggestions });
  // an answer is kept under its question's own words
  const questions = [{ question: `Use ${VALUE}?`, options: [{ label: `Yes, ${VALUE}` }, { label: 'No' }] }];
  const asked = s.options.canUseTool('AskUserQuestion', { questions }, { toolUseID: 't2' });
  card = s.event('permission');
  const q = card.input.questions[0];
  await s.call('claude:permission', card.requestId, {
    behavior: 'allow',
    updatedInput: { ...card.input, answers: { [q.question]: q.options[0].label }, note: null },
  });
  assert.deepEqual((await asked).updatedInput, { questions, answers: { [`Use ${VALUE}?`]: `Yes, ${VALUE}` }, note: null });
  await s.call('claude:control', s.key, 'close');
});

test("an MCP server's form in Claude Code shows dots, and its answer goes back as it asked", async () => {
  const s = await claudeSession('elicit');
  const requestedSchema = { type: 'object', properties: { key: { type: 'string', enum: [VALUE, 'other'] } } };
  const asked = s.options.onElicitation({ serverName: 'm', message: `Use ${VALUE}?`, requestedSchema }, {});
  const card = s.event('elicitation');
  assert.equal(card.message, `Use ${SHOWN}?`);
  assert.ok(!JSON.stringify(card).includes(VALUE));
  await s.call('claude:permission', card.requestId, { action: 'accept', content: { key: card.requestedSchema.properties.key.enum[0] } });
  assert.deepEqual(await asked, { action: 'accept', content: { key: VALUE } });
  // one that asks nothing but a yes
  const plain = s.options.onElicitation({ serverName: 'm', message: 'Go on?' }, {});
  assert.equal(s.event('elicitation').requestedSchema, null);
  await s.call('claude:permission', s.event('elicitation').requestId, { action: 'decline' });
  assert.deepEqual(await plain, { action: 'decline' });
  await s.call('claude:control', s.key, 'close');
});

test("an ACP agent's question and its permission's options show dots, and their answers go back as it asked", async () => {
  const sp = fakeSpawn();
  const events: any[] = [];
  const host = new AcpHost({
    items: { readAsync: async () => [], append() {}, flush() {} },
    quirks: () => ({ label: 'Fake' }),
    resolveBin: () => '/fake',
    spawnFn: sp.spawnFn,
    pty: {},
  });
  host.on('event', (e: any) => events.push(e));
  await host.ensure('acp:fake:one', { chatId: 'chat', cwd: '/work' });
  const [p] = sp.procs;
  const reply = p.request('elicitation/create', {
    mode: 'form',
    sessionId: 's1',
    message: `The key is ${VALUE}, use it?`,
    requestedSchema: {
      type: 'object',
      properties: { choice: { type: 'string', oneOf: [{ const: VALUE, title: `Yes, ${VALUE}` }] } },
      required: ['choice'],
    },
  });
  const asked = () => events.find((e) => e.kind === 'question');
  await waitFor(() => !!asked(), 'the question');
  assert.ok(!JSON.stringify(asked()).includes(VALUE));
  const { question } = asked();
  assert.equal(question.message, `The key is ${SHOWN}, use it?`);
  const picked = question.form.fields[0].options[0].value;
  assert.equal(host.questions.answer('chat', question.id, { action: 'accept', content: { choice: picked } }).status, 'written');
  assert.deepEqual((await reply).result, { action: 'accept', content: { choice: VALUE } });

  const { requestPermission } = require('../electron/harness/acp/permission.cjs');
  const chat = { key: 'acp:fake:one', harness: 'fake', prompting: { turnId: 't' }, state: {} };
  const params = { options: [{ optionId: `always:${VALUE}`, name: `Always ${VALUE}`, kind: 'allow_always' }], toolCall: { title: 'run' } };
  const outcome = requestPermission(host, chat, params, undefined);
  const card = events.find((e) => e.kind === 'permission');
  // the agent's own id for the choice is its to read; what a person reads has dots
  assert.deepEqual([card.options[0].optionId, card.options[0].name], [`always:${VALUE}`, `Always ${SHOWN}`]);
  assert.equal(host.permission(card.requestId, card.options[0].optionId), true);
  assert.deepEqual(await outcome, { outcome: { outcome: 'selected', optionId: `always:${VALUE}` } });
  host.closeAll();
});

test('only what stood in the question is turned back, and one label for two spellings is not guessed', () => {
  const r = createRedactor();
  r.add('A', 'value-of-a');
  r.add('B', 'value-of-b');
  const [padded, bare] = ['value-of-a', 'value-of-a\n'].map((v) => Buffer.from(v).toString('base64'));
  const asked = { command: 'use value-of-a', both: [padded, bare], nothing: null };
  const shown = r.value(asked);
  assert.deepEqual(r.restore(asked, { ...shown, extra: [`A ${DOTS}, B ${DOTS}`], pick: shown.both[0], n: 2 }), {
    ...asked,
    extra: [`value-of-a, B ${DOTS}`],
    pick: `A (base64) ${DOTS}`,
    n: 2,
  });
  assert.equal(r.restore({ command: 'ls' }, shown), shown);
  assert.equal(r.restore(asked, undefined), undefined);
});

test("a routine keeps a typed value's name and dots, its plan says no more, and its replay hands that step over", async () => {
  const k = routineKit({ controls: [SEARCH] });
  await k.call('browser_computer', { action: 'left_click', ref: SEARCH.ref });
  await k.call('browser_computer', { action: 'type', text: VALUE });
  k.end('chat1', true);
  const recorded = k.recorder.lastTurn('chat1').steps;
  const { steps: kept, params } = steps.parameterize(recorded);
  assert.ok(!JSON.stringify([kept, params]).includes(VALUE));
  const typed = kept.at(-1);
  assert.deepEqual(steps.fillArgs(typed, params, {}).missing, ['BACK']);
  assert.deepEqual(steps.fillArgs(typed, params, { [params[0].name]: 'given' }), { args: { action: 'type', text: 'given' }, missing: [] });
  // an address any agent may record, with the label of a secret it was never given
  const address = { tool: 'browser_navigate', args: { url: `https://other.test/?k=${SHOWN}` } };
  assert.deepEqual(steps.fillArgs(address, [], {}), { args: address.args, missing: ['BACK'] });
  const routine = { name: 'r', description: '', steps: kept, params };
  const report = JSON.stringify(replayReport(routine, { status: 'handoff', at: 0, ran: 0, reason: '', outputs: [], left: [] }));
  assert.ok(!report.includes(VALUE));
});
