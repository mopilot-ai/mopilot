// Antigravity's ACP extensions through the generic host (electron/harness/acp.cjs) against a fake agy replaying what 1.5.20 sends:
// the chat's instructions as the session's system-prompt append, a quota notice or Google's error as the turn's usage limit, replies after
// end_turn, a lost session reopened once, a compaction's stale usage, the commands offered, and a permission's security warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, INIT, until, NOW, CWD } from './support/acp-host/fixture.ts';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const quirks = () => ({ ...Q.quirks('antigravity'), launch: async () => ({ args: ['acp'] }) });
const KEY = 'acp:antigravity:c1';
const text = (t: string) => [{ type: 'text', text: t }];
const TIER = { name: 'Antigravity Starter Quota', id: 'free-tier', upgradeUri: 'https://antigravity.google/g1-upgrade' };
const initialize = (append = true) =>
  INIT(
    {
      loadSession: true,
      promptCapabilities: { image: true },
      sessionCapabilities: { resume: {}, close: {}, list: {} },
      ...(append ? { _meta: { antigravity: { tier: true, systemPrompt: { append: true } } } } : {}),
    },
    { agentInfo: { name: 'Antigravity ACP Server', version: '1.5.20' } },
  );
const chunk = (proc: any, sessionId: string, t: string) =>
  proc.notify('session/update', { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } } });
const ended = (events: any[]) => events.filter((e) => e.kind === 'turnEnd');
const agy = (handlers: any = {}, o: any = {}) =>
  setup({
    quirks: (id: string) => (id === 'antigravity' ? quirks() : null),
    handlers: {
      initialize: () => initialize(),
      'session/new': () => ({ sessionId: 's1', _meta: { antigravity: { tier: TIER } } }),
      ...handlers,
    },
    ...o,
  });

test('the chat’s instructions go in session/new as the system-prompt append, and not again ahead of the message', async () => {
  const r = agy({ 'session/prompt': () => ({ stopReason: 'end_turn' }) });
  const note = 'MoPilot tools reach your browser.';
  const blocks = [{ type: 'text', text: note, annotations: { audience: ['assistant'] } }, ...text('hello')];
  await r.host.send(KEY, { cwd: CWD, blocks, note }, { chatId: 'c1' });
  await until(() => ended(r.events).length === 1);
  const create = r.sp.procs[0].received.find((m: any) => m.method === 'session/new');
  assert.deepEqual(create.params._meta, { antigravity: { systemPrompt: { append: note } } });
  const prompt = r.sp.procs[0].received.find((m: any) => m.method === 'session/prompt');
  assert.deepEqual(prompt.params.prompt, text('hello'));
});

test('an agy that doesn’t offer the append is told the instructions in the first prompt, as any harness is', async () => {
  const r = agy({ initialize: () => initialize(false), 'session/prompt': () => ({ stopReason: 'end_turn' }) });
  const note = 'MoPilot tools reach your browser.';
  const blocks = [{ type: 'text', text: note, annotations: { audience: ['assistant'] } }, ...text('hello')];
  await r.host.send(KEY, { cwd: CWD, blocks, note }, { chatId: 'c1' });
  await until(() => ended(r.events).length === 1);
  const procs = r.sp.procs[0].received;
  assert.equal(procs.find((m: any) => m.method === 'session/new').params._meta, undefined);
  assert.equal(procs.find((m: any) => m.method === 'session/prompt').params.prompt.length, 2);
});

test('a quota notice in the reply ends the turn as a usage limit with its reset and the plan’s upgrade page', async () => {
  const r = agy({
    'session/prompt': (p: any, proc: any) => {
      chunk(proc, p.sessionId, 'Working on it. ');
      chunk(proc, p.sessionId, '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h30m0s.');
      return { stopReason: 'end_turn' };
    },
  });
  await r.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  const end = (await until(() => ended(r.events)[0])) as any;
  assert.deepEqual(end.limit, { resetsAt: NOW + 9_000_000, upgradeUri: TIER.upgradeUri });
  assert.equal(end.error, null);
});

test('Google’s quota error fails the turn in Google’s words and as a usage limit; a stop is no limit', async () => {
  const body = JSON.stringify({ error: { code: 429, message: 'Your quota will reset after 1h.', status: 'RESOURCE_EXHAUSTED' } });
  const r = agy({
    'session/prompt': () => {
      throw new Error(`Cloud Code Assist API error (429): ${body}`);
    },
  });
  await r.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  const end = (await until(() => ended(r.events)[0])) as any;
  assert.equal(end.stopReason, 'error');
  assert.match(end.error, /^Google returned an error: Your quota will reset after 1h\./);
  assert.deepEqual(end.limit, { resetsAt: NOW + 3_600_000, upgradeUri: TIER.upgradeUri });

  const s = agy({
    'session/prompt': async (p: any, proc: any) => {
      chunk(proc, p.sessionId, '⚠ Individual quota reached.');
      await until(() => proc.notes.some((n: any) => n.method === 'session/cancel'));
      return { stopReason: 'cancelled' };
    },
  });
  await s.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  await until(() => s.events.some((e: any) => e.kind === 'update'));
  s.host.cancel(KEY);
  const stopped = (await until(() => ended(s.events)[0], 4000)) as any;
  assert.equal(stopped.limit, undefined);
});

test('a reply that arrives after end_turn joins the turn it belongs to', async () => {
  const r = agy({ 'session/prompt': () => ({ stopReason: 'end_turn' }) });
  const { turnId } = await r.host.send(KEY, { cwd: CWD, blocks: text('schedule it') }, { chatId: 'c1' });
  await until(() => ended(r.events).length === 1);
  chunk(r.sp.procs[0], 's1', 'The scheduled check ran.');
  const late = (await until(() =>
    r.events.find((e: any) => e.kind === 'update' && e.update.content?.text === 'The scheduled check ran.'),
  )) as any;
  assert.equal(late.turnId, turnId);
  // a tool call with no prompt stays unattended work, as for any harness
  r.sp.procs[0].notify('session/update', {
    sessionId: 's1',
    update: { sessionUpdate: 'tool_call', toolCallId: 't', title: 'x', status: 'pending' },
  });
  await until(() => r.events.some((e: any) => e.kind === 'unattended'));
});

test('a session agy lost is reopened once, in a new session with one note, and the same prompt is sent again', async () => {
  let prompts = 0;
  let creates = 0;
  const r = agy({
    'session/new': () => ({ sessionId: `s${++creates}`, _meta: { antigravity: { tier: TIER } } }),
    'session/resume': () => {
      throw new Error('Session not found: s1');
    },
    'session/prompt': (p: any) => {
      if (++prompts === 1) throw new Error(`Session not found: ${p.sessionId}`);
      return { stopReason: 'end_turn' };
    },
  });
  const { turnId } = await r.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  const end = (await until(() => ended(r.events)[0])) as any;
  assert.equal(end.stopReason, 'end_turn');
  assert.equal(end.turnId, turnId);
  assert.equal(ended(r.events).length, 1);
  const notes = r.events.filter((e: any) => e.kind === 'session' && e.note);
  assert.equal(notes.length, 1);
  assert.match(notes[0].note, /Session not found/);
  assert.equal(prompts, 2);
  assert.equal(r.sp.procs.length, 2, 'the lost session’s process was replaced');
});

test('a second lost session fails the turn instead of looping; a Stop while it reopens ends the turn stopped', async () => {
  const lost = (p: any) => {
    throw new Error(`Session not found: ${p.sessionId}`);
  };
  const r = agy({ 'session/resume': lost, 'session/prompt': lost });
  await r.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  const end = (await until(() => ended(r.events)[0])) as any;
  assert.equal(end.stopReason, 'error');
  assert.match(end.error, /Session not found/);

  let release: any;
  let prompts = 0;
  const gate = new Promise((res) => (release = res));
  const s = agy({
    'session/resume': async () => (await gate, lost({ sessionId: 's1' })),
    'session/prompt': (p: any) => (++prompts === 1 ? lost(p) : { stopReason: 'end_turn' }),
  });
  await s.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  await until(() => s.sp.procs.length === 2);
  s.host.cancel(KEY);
  release();
  const stopped = (await until(() => ended(s.events)[0])) as any;
  assert.equal(stopped.stopReason, 'cancelled');
  assert.equal(prompts, 1);

  // the reopen itself failing ends the turn with that failure
  const f = agy({
    'session/prompt': lost,
    initialize: (() => {
      let n = 0;
      return () => {
        if (++n > 1) throw new Error('agy would not start');
        return initialize();
      };
    })(),
  });
  await f.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  const failed = (await until(() => ended(f.events)[0])) as any;
  assert.equal(failed.stopReason, 'error');
  assert.match(failed.error, /didn't start|would not start/);
});

test('a compaction’s own usage_update is not shown: the context total is unknown until the next prompt', async () => {
  const r = agy({
    'session/prompt': (p: any, proc: any) => {
      proc.notify('session/update', { sessionId: p.sessionId, update: { sessionUpdate: 'usage_update', used: 640_000, size: 1_048_576 } });
      return { stopReason: 'end_turn' };
    },
  });
  await r.host.send(KEY, { cwd: CWD, blocks: text('/compact') }, { chatId: 'c1', compact: 'compact' });
  const end = (await until(() => ended(r.events)[0])) as any;
  assert.equal(end.compacted, true);
  // a session's open also announces which options it leaves Automatic (a state update of its own): the usage is the one
  // state update that carries it
  const state = r.events.find((e: any) => e.kind === 'state' && e.state?.usage);
  assert.deepEqual(state.state.usage, { used: null, size: 1_048_576 });
  // an ordinary turn leaves its usage alone
  const o = agy({ 'session/prompt': () => ({ stopReason: 'end_turn' }) });
  await o.host.send(KEY, { cwd: CWD, blocks: text('hi') }, { chatId: 'c1' });
  assert.equal(((await until(() => ended(o.events)[0])) as any).compacted, undefined);
});

test('only agy’s ACP commands are offered, and a terminal-only one typed in is refused, not sent to the model', async () => {
  const names = [
    'goal',
    'compact',
    'schedule',
    'browser',
    'plan',
    'grill-me',
    'learn',
    'agy-customizations',
    'antigravity-guide',
    'run-workflow',
    'swarm',
    'context',
    'usage',
    'boost',
  ];
  const r = agy({
    'session/prompt': () => ({ stopReason: 'end_turn' }),
    'session/new': (_p: any, proc: any) => {
      setTimeout(
        () =>
          proc.notify('session/update', {
            sessionId: 's1',
            update: { sessionUpdate: 'available_commands_update', availableCommands: names.map((name) => ({ name, description: name })) },
          }),
        5,
      );
      return { sessionId: 's1' };
    },
  });
  await r.host.send(KEY, { cwd: CWD, blocks: text('hi') }, { chatId: 'c1' });
  const offered = (await until(() =>
    r.events.find((e: any) => e.kind === 'update' && e.update.sessionUpdate === 'available_commands_update'),
  )) as any;
  assert.deepEqual(
    offered.update.availableCommands.map((c: any) => c.name),
    names.slice(0, 11),
  );
  await until(() => ended(r.events).length === 1);
  await assert.rejects(r.host.send(KEY, { cwd: CWD, blocks: text('/context') }, { chatId: 'c1' }), /\/context is a terminal command/);
  assert.equal(r.sp.procs[0].received.filter((m: any) => m.method === 'session/prompt').length, 1);
});

test('a risky "always allow" option’s security warning reaches the permission card as one line', async () => {
  const options = [
    { optionId: 'once', name: 'Allow once', kind: 'allow_once' },
    {
      optionId: 'always',
      name: 'Allow always',
      kind: 'allow_always',
      _meta: { 'agy.security.warning': { title: 'Security warning', message: 'This lets agy run any command without asking.' } },
    },
  ];
  const r = agy({
    'session/prompt': async (p: any, proc: any) => {
      await proc.request('session/request_permission', {
        sessionId: p.sessionId,
        toolCall: { toolCallId: 'x', title: 'Run rm', kind: 'execute' },
        options,
      });
      return { stopReason: 'end_turn' };
    },
  });
  await r.host.send(KEY, { cwd: CWD, blocks: text('go') }, { chatId: 'c1' });
  const card = (await until(() => r.events.find((e: any) => e.kind === 'permission'))) as any;
  assert.equal(card.warning, 'This lets agy run any command without asking.');
  assert.equal(r.host.permission(card.requestId, 'once'), true);
  await until(() => ended(r.events).length === 1);
});
