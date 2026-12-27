// Regenerate title in main (electron/session/chatTitle.cjs write, app/chatTitles.cjs families, harness/codexTurns.cjs writeTitle): the chat's own agent writes the title from its first message; naming the chat is the window's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createChatTitles } = require('../electron/session/chatTitle.cjs');
const { appChatTitles } = require('../electron/app/chatTitles.cjs');

const CODEX = { kind: 'codex', nativeId: '01a21f32-3149-7660-84f0-81de7e40feea' };
const CLAUDE = { kind: 'claude', nativeId: '34b2fa7c-97c0-40e2-95d1-e4e5e0d5aa36' };
const ACP = { kind: 'acp:gemini', nativeId: 'g1' };

function rig(segments: any[], reply: unknown) {
  const calls: unknown[][] = [];
  const titles = createChatTitles({
    record: () => ({ segments }),
    families: {
      codex: {
        rename: async () => undefined,
        generate: async (t: any, p: string, c: string) => (calls.push(['codex', t.nativeId, p, c]), reply),
      },
      claude: { rename: async () => undefined, generate: async (t: any, p: string) => (calls.push(['claude', t.nativeId, p]), reply) },
      acp: { rename: async () => undefined },
    },
  });
  return { titles, calls };
}

test('the title is written by the harness the chat runs on now, cleaned like any generated title, and never saved here', async () => {
  const r = rig([CODEX, CLAUDE], '"Fix the login redirect."\nextra line');
  assert.deepEqual(await r.titles.write('chat', 'fix login'), { name: 'Fix the login redirect' });
  assert.deepEqual(r.calls, [['claude', CLAUDE.nativeId, 'fix login']]);
});

test('an unknown chat, an agent with no title writer and a writer that answers nothing throw and name nothing', async () => {
  await assert.rejects(rig([], 'x').titles.write('chat', 'p'), /not known/);
  await assert.rejects(rig([ACP], 'x').titles.write('chat', 'p'), /can't write titles/);
  for (const reply of [null, undefined, '', '   ', 42])
    await assert.rejects(rig([CODEX], reply).titles.write('chat', 'p'), /No title came back/);
});

test('a writer that never answers is given up on', async () => {
  const { mock } = await import('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const titles = createChatTitles({
      record: () => ({ segments: [CODEX] }),
      families: { codex: { rename: async () => undefined, generate: () => new Promise(() => undefined) } },
    });
    const waiting = assert.rejects(titles.write('chat', 'p'), /No title came back/);
    mock.timers.tick(30_001);
    await waiting;
  } finally {
    mock.timers.reset();
  }
});

test('each family of the app has its writer: Codex a hidden thread, Claude Code the login helper then a one-shot CLI, an ACP agent its hidden session, a terminal chat none', async () => {
  const calls: unknown[][] = [];
  const live: any = {
    chats: {
      records: new Map([
        ['cx', { segments: [CODEX] }],
        ['cl', { segments: [CLAUDE] }],
        ['ap', { segments: [ACP] }],
        ['tm', { segments: [{ kind: 'terminal', nativeId: 't1' }] }],
      ]),
    },
    codex: { writeTitle: async (id: string, p: string) => (calls.push(['codex', id, p]), 'Codex title') },
    claudeTurns: {
      accountOf: (chat: string) => `acct-${chat}`,
      api: {
        title: async (...a: unknown[]) => (calls.push(['claude', ...a]), (a[5] as any)?.helper ? helperReply : 'One-shot title'),
        sessionCwd: async () => cwd,
      },
    },
    acpHost: { titleFor: async (key: string, p: string, ms: number) => (calls.push(['acp', key, p, ms]), 'Agent title') },
  };
  let helperReply: string | null = 'Helper title';
  let cwd: string | null = '/work';
  const titles = appChatTitles(live);
  assert.deepEqual(await titles.write('cx', 'prompt'), { name: 'Codex title' });
  assert.deepEqual(await titles.write('cl', 'prompt'), { name: 'Helper title' });
  helperReply = null;
  assert.deepEqual(await titles.write('cl', 'prompt'), { name: 'One-shot title' });
  cwd = null;
  await titles.write('cl', 'prompt');
  assert.deepEqual(await titles.write('ap', 'prompt'), { name: 'Agent title' });
  await assert.rejects(titles.write('tm', 'prompt'), /can't write titles/);
  assert.deepEqual(calls[0], ['codex', CODEX.nativeId, 'prompt']);
  assert.deepEqual(calls[1], ['claude', 'prompt', undefined, undefined, 'acct-cl', 'cl', { helper: true }]);
  assert.deepEqual(calls[2], calls[1]);
  assert.deepEqual(calls[3], ['claude', 'prompt', '/work', undefined, 'acct-cl', 'cl']);
  assert.equal(calls[5][2], process.cwd(), "a session with no known folder asks from the app's own");
  assert.deepEqual(calls.at(-1), ['acp', 'acp:gemini:g1', 'prompt', 30000]);
});

const { CodexTurns } = require('../electron/harness/codexTurns.cjs');

/** A Codex adapter's title writer over a fake app-server: what it starts, asks and lets go of. */
function codexRig(o: { isolated?: boolean; reply?: string; failTurn?: boolean; failRelease?: boolean } = {}) {
  const log: unknown[][] = [];
  const self = {
    isolation: { applies: () => !!o.isolated },
    meta: new Map([['t1', { cwd: '/work' }]]),
    request: async (method: string, params: any) => {
      log.push([method, params]);
      if (method === 'thread/unsubscribe' && o.failRelease) throw new Error('gone');
      return { thread: { id: 'helper-1' } };
    },
    helperTurn: async (id: string, params: any) => {
      log.push(['turn', id, params.input[0].text.includes('Request:\nhello'), params.effort]);
      if (o.failTurn) throw new Error('turn failed');
      return o.reply ?? 'A title';
    },
  };
  return { log, write: (id: string, prompt: string) => CodexTurns.prototype.writeTitle.call(self, id, prompt) };
}

test('Codex writes the title in a hidden read-only thread beside the chat and lets it go, whatever happens', async () => {
  const r = codexRig();
  assert.equal(await r.write('t1', 'hello'), 'A title');
  assert.deepEqual(
    r.log.map((e) => e[0]),
    ['thread/start', 'turn', 'thread/unsubscribe'],
  );
  assert.deepEqual((r.log[0][1] as any).cwd, '/work');
  assert.equal((r.log[0][1] as any).sandbox, 'read-only');
  assert.equal((r.log[0][1] as any).ephemeral, true);
  assert.deepEqual(r.log[1], ['turn', 'helper-1', true, 'low']);
  assert.deepEqual(r.log[2], ['thread/unsubscribe', { threadId: 'helper-1' }]);
  // a turn that fails still lets the thread go, and the failure is the caller's
  const failing = codexRig({ failTurn: true });
  await assert.rejects(failing.write('t1', 'hello'), /turn failed/);
  assert.equal(failing.log.at(-1)![0], 'thread/unsubscribe');
  // a thread that can't be let go is noted, not thrown
  const stuck = codexRig({ failRelease: true });
  assert.equal(await stuck.write('t1', 'hello'), 'A title');
  await new Promise((r2) => setTimeout(r2, 0));
});

test('a chat kept apart (MoMo) and an empty message start no helper thread', async () => {
  const apart = codexRig({ isolated: true });
  assert.equal(await apart.write('t1', 'hello'), null);
  const empty = codexRig();
  assert.equal(await empty.write('t1', '   '), null);
  assert.deepEqual([...apart.log, ...empty.log], []);
});
