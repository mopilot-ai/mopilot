// What a moved chat's agent left running in the old folder: a Claude Code process with its Remote Control link, and the dev servers it started for a preview.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fakeBin, fakes, lastQuery, load, tmp, until } from './support/electron-claude.ts';
import { CONFIG, harness, project } from './support/dev-preview/fixture.ts';
import { TO, world } from './support/chat-move-world.ts';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/chatMove.cjs');
const pty = require('../electron/platform/pty.cjs');

const OLD = path.join(tmp, 'left-alpha');
fs.mkdirSync(OLD);
const bin = fakeBin('left/claude');
const COPY = 'claude:copy';

/** main's move IPC over a world whose one chat runs on session `old`, as the app wires it. */
function ipc(w: any, claude: any, live: object = {}) {
  const handlers: Record<string, any> = {};
  register(
    { handle: (name: string, fn: any) => (handlers[name] = fn), on() {} } as any,
    {
      live: {
        controller: { remote: {}, state: { get: () => w.session }, drain() {} },
        switchRunner: w.runner,
        chats: w.chats,
        claudeTurns: { registerSession() {} },
        codex: {},
        ...live,
      },
      claude,
    } as any,
  );
  return handlers;
}

/** The real Claude module, whose copy of a session is only named: what it copies is tests/chatMoveCarry.test.ts's. */
function claudeChat(t: any, choices: object | null = null) {
  const c = load();
  if (choices) fs.writeFileSync(path.join(c.userData, 'claude-remote-control.json'), JSON.stringify({ connectNew: false, choices }));
  const w = world(t, 'claude');
  c.claude.setChatOf(() => 'chat');
  let connect: (id: string) => Promise<object> = async (id) => ({
    session_url: `https://claude.ai/code/session_${id}`,
    bridge_session_id: `cse_${id}`,
    bridge_epoch: 1,
  });
  fakes.onQuery = (q: any) => {
    q.enableRemoteControl = async (...a: any[]) => (q.calls.push(['remote', ...a]), a[0] ? connect('one') : undefined);
  };
  const handlers = ipc(w, { ...c.claude, forkLinkedSession: async () => ({ sessionId: 'copy' }) });
  const run = async (key: string, cwd: string) => {
    await c.claude.send(key, { bin, cwd, sessionId: key.slice(7), resume: true }, { role: 'user', content: 'go' });
    const q = lastQuery();
    q.push({ type: 'system', subtype: 'init', tools: [] });
    await until('the reply', () => !c.claude.ownBusy(key));
    return q;
  };
  const linked = (q: any) => q.calls.filter((x: any[]) => x[0] === 'remote').map((x: any[]) => x.slice(1));
  const move = () => handlers['chats:move']({}, 'chat', TO);
  return { c, w, run, move, linked, answers: (fn: typeof connect) => (connect = fn) };
}

test('a linked Claude Code chat leaves no session behind that claude.ai could steer: the link goes on with the chat', async (t) => {
  const { c, run, move, linked } = claudeChat(t);
  const old = await run('claude:old', OLD);
  assert.equal((await c.call('claude:control', 'claude:old', 'remoteControl', { on: true })).state, 'on');
  assert.deepEqual(await move(), { ok: true });
  await until('the old process to end', () => !c.claude.turnApi.isLive('claude:old'));
  assert.deepEqual(linked(old).at(-1), [false]);
  // the chat's next message links the session it goes on in, on a bridge of its own
  const next = await run(COPY, TO.cwd);
  await until('the link', () => linked(next).length > 0);
  assert.deepEqual(linked(next), [[true, undefined, { keepSessionOnExit: true }]]);
  await c.call('claude:control', COPY, 'close');
});

test('a link still connecting, or one no process has made again yet, goes on with the chat; one turned off stays off', async (t) => {
  const connecting = claudeChat(t);
  await connecting.run('claude:old', OLD);
  let answer!: (link: object) => void;
  connecting.answers(() => new Promise((done) => (answer = done)));
  void connecting.c.call('claude:control', 'claude:old', 'remoteControl', { on: true });
  await until('the connect', () => !!answer);
  assert.deepEqual(await connecting.move(), { ok: true });
  connecting.answers(async () => ({ session_url: 'https://claude.ai/code/session_two', bridge_session_id: 'cse_two', bridge_epoch: 1 }));
  answer({});
  const q = await connecting.run(COPY, TO.cwd);
  await until('the link', () => connecting.linked(q).length > 0);
  await connecting.c.call('claude:control', COPY, 'close');

  for (const [choice, links] of [
    [{ on: true, bridge: 'cse_old' }, 1],
    [{ on: false }, 0],
  ] as const) {
    const later = claudeChat(t, { old: choice });
    assert.deepEqual(await later.move(), { ok: true });
    const next = await later.run(COPY, TO.cwd);
    if (links) await until('the link', () => later.linked(next).length > 0);
    // the old bridge shows the old session: it is not taken along
    assert.deepEqual(later.linked(next), links ? [[true, undefined, { keepSessionOnExit: true }]] : []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(later.c.userData, 'claude-remote-control.json'), 'utf8')).choices.copy.on, choice.on);
    await later.c.call('claude:control', COPY, 'close');
  }
});

test("a preview server of the old project stops with the move, so the new project's own one starts", async (t) => {
  mock.method(pty, 'runningFor', () => []);
  const h = harness({ probe: () => false });
  const w = world(t, 'codex');
  const [alpha, beta] = [project(CONFIG(5173)), project(CONFIG(5174))];
  h.project = alpha;
  const live = { devPreviews: h.previews, codex: { fork: async () => ({ thread: { id: 'x2' } }), request: async () => ({ goal: null }) } };
  const handlers = ipc(w, { scheduled: () => false, chatMoved() {} }, live);
  const start = async (port: number, ctx: object, args: object = { name: 'web' }) => {
    h.setProbe(() => false);
    const text = h.call('browser_preview_start', args, ctx);
    const count = h.procs.length;
    await until(
      'the server or an answer',
      () => h.procs.length > count || h.previews.list('chat').some((s: any) => s.status === 'starting'),
    );
    h.setProbe((p: number) => p === port);
    return text;
  };
  const ctx = { chatId: 'chat' };
  assert.match(await start(5173, ctx), /^Started/);
  // a page someone else serves is only forgotten, so nothing is said of it; a command is named by itself
  h.previews.attach('chat', 'http://localhost:9999/');
  h.previews.start('chat', { run: ['sh', '-c', 'vite'], display: 'vite', cwd: alpha });
  h.previews.start('other', { name: 'docs', run: ['docs'], display: 'docs', cwd: alpha });
  assert.deepEqual(handlers['chats:movePreview']({}, 'chat').servers, ['web', 'vite']);

  // a move that does not happen leaves them running
  const commit = w.chats.commit;
  w.chats.commit = () => false;
  assert.equal((await handlers['chats:move']({}, 'chat', { ...TO, cwd: beta })).ok, false);
  assert.equal(h.previews.list('chat').length, 3);
  w.chats.commit = commit;

  const told: string[] = [];
  h.previews.onChange = (s: any) => told.push(s.display);
  assert.deepEqual(await handlers['chats:move']({}, 'chat', { ...TO, cwd: beta }), { ok: true });
  assert.deepEqual(h.previews.list('chat'), []);
  // each window's list of servers hears of each
  assert.deepEqual(told, ['npm run dev', 'http://localhost:9999/', 'vite']);
  assert.equal(h.previews.list('other').length, 1);
  h.project = beta;
  assert.match(await start(5174, ctx), /^Started/);
  assert.equal(h.procs.at(-1).opts.cwd, beta);
  h.previews.stopAll();
});
