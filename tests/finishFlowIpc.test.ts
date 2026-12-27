// The finish button's main side: window-only IPC (no unknown chat, no relative folder, one step at a time per folder), and text written by each harness family's own provider, none for a kept-apart chat, a failure or a late answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { deferred } from './support/async-scenarios.ts';

const require = createRequire(import.meta.url);
const { registerFinishFlow, prMaterial } = require('../electron/app/ipc/finishFlow.cjs');
const { writeText } = require('../electron/app/writeText.cjs');
const { codexWrite } = require('../electron/harness/codexWrite.cjs');

type Handler = (event: unknown, ...args: any[]) => any;
const ok = (stdout = '') => ({ ok: true, stdout, stderr: '' });

function setup(over: { run?: any; controller?: any; prefs?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const ipcMain = { handle: (c: string, h: Handler) => handlers.set(c, h) };
  const written: string[] = [];
  const controller = over.controller ?? {
    ref: () => ({ kind: 'claude', id: 's1', key: 'claude:s1' }),
    claudeTurns: { api: { write: async (prompt: string) => (written.push(prompt), 'Add the finish button\n') }, accountOf: () => 'a1' },
  };
  const calls: string[][] = [];
  const run =
    over.run ??
    (async (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'symbolic-ref') return ok('origin/main\n');
      if (args[0] === 'rev-list') return ok('0\t0\n');
      if (args[0] === 'log') return ok('Add a\nAdd b\n');
      if (args[0] === 'diff') return ok('3\t1\tsrc/a.ts\n1\t0\t.env\n-\t-\timg.png\n');
      return ok('feat\n');
    });
  registerFinishFlow(ipcMain, {
    live: { chats: { records: new Map([['c1', {}]]) }, controller },
    run,
    validWindow: (e: any) => {
      if (!e?.ok) throw new Error('Unknown app window');
    },
    readState: over.prefs === false ? undefined : () => ({ prefs: { claudeBin: '/bin/claude' } }),
  });
  const call = (channel: string, ...args: any[]) => handlers.get(channel)!({ ok: true }, ...args);
  return { call, handlers, written, calls };
}

test('every channel is window-only, for a known chat and an absolute folder', async () => {
  const s = setup();
  for (const [channel, args] of [
    ['prMonitor:finishState', ['c1', '/w']],
    ['prMonitor:finishStep', ['c1', '/w', 'push']],
    ['prMonitor:finishWrite', ['c1', '/w', 'commit', 'm']],
  ] as const) {
    await assert.rejects(s.handlers.get(channel)!({ ok: false }, ...args), /Unknown app window/);
    await assert.rejects(s.call(channel, 'nope', '/w', ...args.slice(2)), /This chat is unavailable/);
    await assert.rejects(s.call(channel, 'c1', 'relative', ...args.slice(2)), /no working folder/);
  }
  await assert.rejects(s.call('prMonitor:finishStep', 'c1', '/w', 'force'), /Unknown step/);
  await assert.rejects(s.call('prMonitor:finishWrite', 'c1', '/w', 'branch', 'm'), /Unknown text/);
  assert.equal((await s.call('prMonitor:finishState', 'c1', '/w'))?.branch, 'feat');
});

test('a step runs once per folder: a second click while one runs is refused, not queued', async () => {
  const gate = deferred<any>();
  let pushes = 0;
  const run = async (_c: string, args: string[]) => {
    if (args[0] === 'push') {
      pushes++;
      return gate.promise;
    }
    if (args[0] === 'rev-parse' && args[1] === '-q') return { ok: false, stdout: '', stderr: '' };
    return ok(args[0] === 'rev-list' ? '0\t0\n' : 'feat\n');
  };
  const s = setup({ run });
  const first = s.call('prMonitor:finishStep', 'c1', '/w', 'push');
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(await s.call('prMonitor:finishStep', 'c1', '/w', 'pull'), {
    ok: false,
    rejected: false,
    text: 'Another step is still running in this folder.',
  });
  // another folder is not held up
  assert.deepEqual(await s.call('prMonitor:finishStep', 'c1', '/other', 'branch', 'x'), { ok: true, branch: 'x' });
  gate.resolve(ok());
  assert.deepEqual(await first, { ok: true });
  assert.equal(pushes, 1);
  // free again afterwards
  assert.deepEqual(await s.call('prMonitor:finishStep', 'c1', '/w', 'pull'), { ok: true });
});

test('a commit message is written by the chat’s provider from the material the pane sent, and cleaned', async () => {
  const s = setup();
  assert.equal(await s.call('prMonitor:finishWrite', 'c1', '/w', 'commit', '--- a.ts (new, +1 -0)\n+x'), 'Add the finish button');
  assert.match(s.written[0], /Write a git commit message[\s\S]*--- a\.ts \(new/);
  assert.equal(await s.call('prMonitor:finishWrite', 'c1', '/w', 'commit', '   '), null, 'no material, no request');
  assert.equal(await s.call('prMonitor:finishWrite', 'c1', '/w', 'commit', 5), null);
  assert.equal(s.written.length, 1);
});

test('without the app’s prefs the provider’s own default binary is used', async () => {
  const seen: unknown[][] = [];
  const s = setup({
    prefs: false,
    controller: {
      ref: () => ({ kind: 'claude', id: 's', key: 'k' }),
      claudeTurns: { api: { write: async (...a: unknown[]) => (seen.push(a), 'Fix it') } },
    },
  });
  assert.equal(await s.call('prMonitor:finishWrite', 'c1', '/w', 'commit', 'm'), 'Fix it');
  assert.equal(seen[0][2], undefined);
});

test('a pull request’s words are written from the branch’s commits and the names of its files, never a secret one', async () => {
  const s = setup({
    controller: {
      ref: () => ({ kind: 'claude', id: 's1', key: 'k' }),
      claudeTurns: { api: { write: async () => 'Add things\n\n- a\n- b' } },
    },
  });
  assert.deepEqual(await s.call('prMonitor:finishWrite', 'c1', '/w', 'pr'), { title: 'Add things', body: '- a\n- b' });
  const material = await prMaterial(
    async (_c: string, a: string[]) =>
      a[0] === 'symbolic-ref' ? ok('origin/main\n') : a[0] === 'log' ? ok('Add a\n') : ok('3\t1\tsrc/a.ts\n1\t0\t.env\n-\t-\timg.png\n'),
    '/w',
  );
  assert.deepEqual(material.subjects, ['Add a']);
  assert.ok(material.material.includes('src/a.ts (+3 -1)') && material.material.includes('img.png (+- --)'));
  assert.ok(!material.material.includes('.env'));
  // no base to compare with, no commits, or unreadable git: nothing is written (today's text stays)
  assert.deepEqual(await prMaterial(async () => ({ ok: false, stdout: '', stderr: '' }), '/w'), { subjects: [], material: '' });
  assert.deepEqual(
    await prMaterial(
      async (_c: string, a: string[]) => (a[0] === 'symbolic-ref' ? ok('origin/main\n') : { ok: false, stdout: '', stderr: '' }),
      '/w',
    ),
    { subjects: [], material: '' },
  );
  const none = setup({ run: async (_c: string, a: string[]) => (a[0] === 'symbolic-ref' ? ok('origin/main\n') : ok('')) });
  assert.equal(await none.call('prMonitor:finishWrite', 'c1', '/w', 'pr'), null);
});

const claudeChat = (write: any, isolated = false) => ({
  ref: () => ({ kind: 'claude', id: 's', key: 'k' }),
  claudeTurns: { api: { write }, accountOf: () => 'acct' },
  isolated,
});

test('Claude Code: its own account writes it; a throw, a non-answer and a slow answer give null', async () => {
  const seen: any[] = [];
  const c = claudeChat(async (...a: any[]) => (seen.push(a), 'text'));
  assert.equal(await writeText(c, 'c1', 'p', { cwd: '/w', claudeBin: '/b' }), 'text');
  assert.deepEqual(seen[0], ['p', '/w', '/b', 'acct', 'c1', undefined]);
  const noBin = claudeChat(async (...a: any[]) => (seen.push(a), 'x'));
  await writeText(noBin, 'c1', 'p', { cwd: '/w' });
  assert.equal(seen[1][2], undefined);
  assert.equal(
    await writeText(
      claudeChat(async () => null),
      'c1',
      'p',
      { cwd: '/w' },
    ),
    null,
  );
  assert.equal(
    await writeText(
      claudeChat(async () => Promise.reject(new Error('limit'))),
      'c1',
      'p',
      { cwd: '/w' },
    ),
    null,
  );
  assert.equal(
    await writeText(
      {
        ref: () => {
          throw new Error('gone');
        },
      },
      'c1',
      'p',
      { cwd: '/w' },
    ),
    null,
  );
  assert.equal(
    await writeText(
      claudeChat(() => new Promise(() => {})),
      'c1',
      'p',
      { cwd: '/w', ms: 10 },
    ),
    null,
  );
  assert.equal(await writeText({ ref: () => ({ kind: 'terminal', id: 's', key: 'k' }) }, 'c1', 'p', { cwd: '/w' }), null);
});

const codexChat = (codex: any) => ({ ref: () => ({ kind: 'codex', id: 'thr', key: 'k' }), codex });

test('Codex: a hidden read-only thread on the chat’s server answers and is let go; none for a kept-apart chat', async () => {
  const requests: any[] = [];
  const codex = {
    isolation: { applies: () => false },
    meta: new Map([['thr', { cwd: '/w' }]]),
    request: async (m: string, p: any) => (requests.push([m, p]), m === 'thread/start' ? { thread: { id: 'h1' } } : {}),
    helperTurn: async (id: string, p: any) => (requests.push(['turn', id, p]), 'reply'),
  };
  assert.equal(await writeText(codexChat(codex), 'c1', 'the prompt', { cwd: '/w' }), 'reply');
  const start = requests[0][1];
  assert.deepEqual([start.cwd, start.ephemeral, start.approvalPolicy, start.sandbox], ['/w', true, 'never', 'read-only']);
  assert.deepEqual(requests[1][2].input[0].text, 'the prompt');
  assert.deepEqual(requests.at(-1), ['thread/unsubscribe', { threadId: 'h1' }]);
  assert.equal(await codexWrite({ ...codex, isolation: { applies: () => true } }, 'thr', 'p', 50), null);
  // too slow: the helper thread started late is let go, never left subscribed
  const late = deferred<any>();
  const slow = { ...codex, request: async (m: string, p: any) => (requests.push([m, p]), m === 'thread/start' ? late.promise : {}) };
  requests.length = 0;
  assert.equal(await codexWrite(slow, 'thr', 'p', 10), null);
  late.resolve({ thread: { id: 'h2' } });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(requests.at(-1), ['thread/unsubscribe', { threadId: 'h2' }]);
  // a release that fails is noted, not thrown
  const noisy = {
    ...codex,
    request: async (m: string) => (m === 'thread/unsubscribe' ? Promise.reject(new Error('x')) : { thread: { id: 'h3' } }),
  };
  assert.equal(await codexWrite(noisy, 'thr', 'p', 50), 'reply');
  assert.equal(await codexWrite({ ...codex, helperTurn: async () => 5 }, 'thr', 'p', 50), null);
});

test('ACP: a hidden session on the chat’s agent with the prompt as given; none when it offers no title session or is kept apart', async () => {
  const written: any[] = [];
  const chat = { agent: {}, cwd: '/w', harness: 'opencode' };
  const host = (over: any = {}) => ({
    chats: new Map([['k', { ...chat, ...over.chat }]]),
    quirksOf: () => over.quirks ?? { anchors: { m: 'readOnly' } },
    isolated: () => over.isolated ?? false,
    titleSessions: { write: async (...a: any[]) => (written.push(a), 'acp text') },
  });
  const acp = (h: any) => ({ ref: () => ({ kind: 'acp:opencode', id: 'n', key: 'k' }), acp: h });
  assert.equal(await writeText(acp(host()), 'c1', 'p', { cwd: '/w' }), 'acp text');
  const [agent, cwd, prompt, ms, anchors, wrap] = written[0];
  assert.deepEqual([agent, cwd, prompt, anchors], [chat.agent, '/w', 'p', { m: 'readOnly' }]);
  assert.ok(ms > 0);
  assert.equal(wrap('as is'), 'as is');
  assert.equal(await writeText(acp(host({ quirks: { titleSessions: false } })), 'c1', 'p', { cwd: '/w' }), null);
  assert.equal(await writeText(acp(host({ quirks: {} })), 'c1', 'p', { cwd: '/w' }), 'acp text');
  assert.equal(await writeText(acp(host({ isolated: true })), 'c1', 'p', { cwd: '/w' }), null);
  assert.equal(await writeText(acp(host({ chat: { agent: null } })), 'c1', 'p', { cwd: '/w' }), null);
  assert.equal(await writeText({ ref: () => ({ kind: 'acp:x', id: 'n', key: 'nope' }), acp: host() }, 'c1', 'p', { cwd: '/w' }), null);
  assert.equal(await writeText({ ref: () => ({ kind: 'acp:x', id: 'n', key: 'k' }) }, 'c1', 'p', { cwd: '/w' }), null);
  const odd = { ...host(), titleSessions: { write: async () => 5 } };
  assert.equal(await writeText(acp(odd), 'c1', 'p', { cwd: '/w' }), null);
});

test('ACP: only a caller that says `start` has a chat with no live agent or folder start the shared process', async () => {
  const launched: string[] = [];
  const cold = (chats: [string, any][]) => ({
    ref: () => ({ kind: 'acp:opencode', id: 'n', key: 'k' }),
    acp: {
      chats: new Map(chats),
      quirksOf: () => ({}),
      isolated: () => false,
      agent: async (h: string) => (launched.push(h), {}),
      titleSessions: { write: async () => 'acp text' },
    },
  });
  const rows: [string, any][][] = [[], [['k', { harness: 'opencode', cwd: '/w' }]], [['k', { harness: 'opencode', agent: {} }]]];
  for (const chats of rows) assert.equal(await writeText(cold(chats), 'c1', 'p', { cwd: '/w' }), null);
  assert.deepEqual(launched, []);
  assert.equal(await writeText(cold([]), 'c1', 'p', { cwd: '/w', start: true }), 'acp text');
  assert.deepEqual(launched, ['opencode']);
});
