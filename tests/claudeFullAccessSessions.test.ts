// A live Claude Code session in Full access answers its CLI's own asks without a card (electron/harness/claude/sessions.cjs,
// fullAccessAsks.cjs) while the CLI's reported mode and the chat's latest choice agree; every other ask still gets a card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, fakeBin, until, lastQuery } from './support/electron-claude.ts';

const bin = fakeBin('full-access/claude');
const user = (text: string) => ({ role: 'user', content: text });

test("Full access answers the CLI's own asks without a card while the CLI and the chat both say so", async () => {
  const t = load();
  const key = 'claude:full';
  const opts = { bin, sessionId: 'full', ephemeral: true, permission: 'full-access' };
  await t.claude.send(key, opts, user('go'));
  const q = lastQuery();
  assert.equal(q.options.permissionMode, 'bypassPermissions');
  const cards = () => t.events.filter((e: any) => e.key === key && e.kind === 'permission');
  const card = async (toolName: string, input: any, o: any = {}) => {
    const seen = cards().length;
    const answer = q.options.canUseTool(toolName, input, { toolUseID: `t-${toolName}`, ...o });
    await until(`the ${toolName} card`, () => cards().length > seen);
    await t.call('claude:permission', cards().at(-1).requestId, { behavior: 'deny', message: 'no' });
    assert.equal((await answer).behavior, 'deny');
  };
  const allowed = async (id: string) =>
    assert.deepEqual(await q.options.canUseTool('Bash', command, { toolUseID: id }), { behavior: 'allow', updatedInput: command });
  const command = { command: "grep -cF '$(' f.ts" };

  // until the CLI reports the mode it runs in, its ask still gets a card
  await card('Bash', command);
  q.push({ type: 'system', subtype: 'init', permissionMode: 'bypassPermissions', session_id: 'full' });
  await until('the reported mode', () => t.events.some((e: any) => e.key === key && e.kind === 'message' && e.msg.subtype === 'init'));
  const shown = cards().length;
  await allowed('t1');
  assert.equal(cards().length, shown);

  // questions, plans and the user's own ask rules are still the user's
  await card('AskUserQuestion', { questions: [] });
  await card('ExitPlanMode', { plan: 'p' });
  await card('Bash', command, { matchedAskRule: { source: 'userSettings', toolName: 'Bash' } });

  // a move to read-only (taken by the CLI only at its next turn) counts at once; a note that is not a choice is ignored
  assert.equal(t.claude.turnApi.notePermission(key, 'read-only'), true);
  await card('Bash', command);
  t.claude.turnApi.notePermission(key, null);
  await card('Bash', command);
  assert.equal(t.claude.turnApi.notePermission('claude:none', 'full-access'), false); // no such session

  // a turn sent in Full access again brings the session's own answers back
  await t.claude.send(key, opts, user('again'));
  await allowed('t2');

  // the CLI leaves Full access and comes back: an ask read together with the report before it is judged on that report
  const report = (permissionMode: string) => q.push({ type: 'system', subtype: 'status', permissionMode, session_id: 'full' });
  report('default');
  await until('the default mode', () => t.events.some((e: any) => e.key === key && e.msg?.permissionMode === 'default'));
  const before = cards().length;
  report('bypassPermissions');
  await allowed('t4');
  assert.equal(cards().length, before);

  // an ended process allows nothing, Full access or not
  await t.call('claude:control', key, 'close');
  assert.deepEqual(await q.options.canUseTool('Bash', command, { toolUseID: 't3' }), { behavior: 'deny', message: 'Session closed' });
});

test("a first ask that arrives with the CLI's init is answered without a card, as one that comes later is", async () => {
  const t = load();
  const key = 'claude:first';
  const command = { command: 'python3 -I -' };
  await t.claude.send(key, { bin, sessionId: 'first', ephemeral: true, permission: 'full-access' }, user('go'));
  const q = lastQuery();
  // one read of the pipe holds both: the SDK calls for the ask before the session's loop has taken the init in
  q.push({ type: 'system', subtype: 'init', permissionMode: 'bypassPermissions', session_id: 'first' });
  assert.deepEqual(await q.options.canUseTool('Bash', command, { toolUseID: 't1' }), { behavior: 'allow', updatedInput: command });
  assert.equal(
    t.events.some((e: any) => e.key === key && e.kind === 'permission'),
    false,
  );
  await t.call('claude:control', key, 'close');
});
