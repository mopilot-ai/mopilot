// An idle app's PR monitor (#6575): an hour of its minute timer over many chats whose transcript or worktree is gone, with every disk call counted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { register } from '../electron/app/ipc/prMonitor.cjs';
import { NO_FOLDER, PrMonitor } from '../electron/session/prMonitor.cjs';
import { createChatProjects } from '../electron/session/chatProject.cjs';
import { sessionFolder } from '../electron/harness/claude/forgottenSession.cjs';
import { findSessionCwd, findTranscript } from '../electron/harness/claude/transcripts.cjs';
import { useFakeFs } from './support/ports/fs.ts';

const require = createRequire(import.meta.url);
const nodeFs = require('node:fs');
const MINUTE = 60_000;
const FOLDERS = 20;
const url = 'https://github.com/o/r/pull/1';

/** Every fs.promises call through the port, by name, and how many failed. */
function useCountedDisk(t: any) {
  const n: Record<string, number> = { calls: 0, rejected: 0 };
  const promises = Object.fromEntries(
    ['access', 'stat', 'open', 'readdir', 'readFile', 'realpath'].map((name) => [
      name,
      (...args: any[]) => {
        n.calls++;
        n[name] = (n[name] ?? 0) + 1;
        const done = nodeFs.promises[name](...args);
        done.catch(() => n.rejected++);
        return done;
      },
    ]),
  );
  useFakeFs(t, { promises });
  const take = () => {
    const was = { ...n };
    for (const key of Object.keys(n)) n[key] = 0;
    return was;
  };
  return { take };
}

/** The app's own monitor, chat folders and transcript look-up over a made-up Claude home, on a clock the test moves. */
function idleApp(t: any, chatIds: string[]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-idle-'));
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude');
  const projects = path.join(home, 'claude', 'projects');
  for (let i = 0; i < FOLDERS; i++) fs.mkdirSync(path.join(projects, `p${i}`), { recursive: true });
  const work = path.join(home, 'work');
  fs.mkdirSync(work);
  const transcript = (id: string, cwd: string) =>
    fs.writeFileSync(path.join(projects, 'p3', `${id}.jsonl`), `${JSON.stringify({ cwd })}\n`);
  const rows = chatIds.map((chatId) => ({ chatId, url, autoFix: true, addressComments: false, seen: [], claim: null }));
  fs.writeFileSync(path.join(home, 'pr-monitors.json'), JSON.stringify(rows));

  const records = new Map(chatIds.map((id) => [id, { meta: {}, segments: [{ kind: 'claude', nativeId: id }] }]));
  const chats = { records, record: (id: string) => records.get(id)!, get: (id: string) => records.get(id) };
  const adapter = { sessions: new Map(), workspaceOf: () => null, api: { sessionCwd: (id: string) => findSessionCwd(id) } };
  const { chatProject } = createChatProjects({
    chats: () => chats,
    claudeCwd: (ref: any) => sessionFolder(adapter, ref),
  } as any);
  // each time a chat's login is asked for, every login's config is looked at (electron/harness/claude/accounts.cjs)
  const logins = { asked: 0 };
  const controller: any = {
    ref: (id: string) => ({ kind: 'claude', id, key: `claude:${id}` }),
    adapterOf: () => ({ accountOf: () => (logins.asked++, null) }),
    beforeDispatch: async () => {},
  };
  const live: any = {
    controller,
    chats,
    sessions: { get: () => ({ approvals: [], queue: [], turn: 'idle' }), goalStatus: () => null },
    capabilities: { register: () => {} },
    peerRuntime: { paused: new Set(), projectOf: chatProject },
    identity: { driver: () => null, instances: () => (logins.asked++, []) },
  };
  const app = Object.assign(new EventEmitter(), { getPath: () => home });
  const asked: string[] = [];
  const said: string[] = [];
  const pr = {
    url,
    title: 'PR',
    state: 'MERGED',
    headRefOid: 'h',
    headRefName: 'c',
    baseRefName: 'main',
    mergeable: 'UNKNOWN',
    statusCheckRollup: [],
  };
  t.mock.timers.enable({ apis: ['setInterval'] });
  // every sweep, the one at launch too, ends before the clock moves on
  const tick = PrMonitor.prototype.tick;
  let sweep: Promise<void> = Promise.resolve();
  t.mock.method(PrMonitor.prototype, 'tick', function (this: any) {
    sweep = tick.call(this);
    return sweep;
  });
  const monitor: any = register(
    { handle: () => {} } as any,
    {
      app,
      live,
      run: async (_cmd: string, _args: string[], o: any) => (
        asked.push(o.cwd), { ok: true, code: 0, stdout: JSON.stringify(pr), stderr: '' }
      ),
      broadcastAll: (_channel: string, id: string) => said.push(id),
      execWindows: new Set(),
      isFlagEnabled: () => true,
      readState: () => ({}),
    } as any,
  );
  t.after(() => {
    app.emit('will-quit');
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = was;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const minutes = async (count: number) => {
    await sweep;
    for (let i = 0; i < count; i++) {
      t.mock.timers.tick(MINUTE);
      await sweep;
    }
  };
  return { monitor, controller, live, logins, transcript, work, home, asked, said, minutes };
}

const ids = (name: string, count: number) => Array.from({ length: count }, (_, i) => `${name}-${i}`);

test('an hour of idle minutes over chats with no transcript or no worktree costs the disk almost nothing', async (t) => {
  const disk = useCountedDisk(t);
  const gone = ids('gone', 150);
  const noWorktree = ids('worktree', 50);
  const app = idleApp(t, [...gone, ...noWorktree]);
  for (const id of noWorktree) app.transcript(id, path.join(app.home, 'retired', id));
  await app.minutes(1);
  const first = disk.take();
  assert.ok(first.calls > 0, 'the folders are looked for');
  for (const id of [gone[0], gone.at(-1)!, noWorktree[0]]) assert.equal(app.monitor.snapshot(id).error, NO_FOLDER);
  assert.equal(app.said.length, 200, 'each chat says so once');

  await app.minutes(60);
  const hour = disk.take();
  // looked for in minutes 3, 7, 15 and 31: before, each of the 60 made 200 look-ups in 20 folders, over 180,000 failing calls
  assert.ok(hour.calls < 200 * 6, `${hour.calls} disk calls in an hour`);
  assert.ok(hour.rejected <= noWorktree.length * 4, `${hour.rejected} failed disk calls in an hour, one for each gone worktree looked for`);
  assert.equal(hour.access ?? 0, noWorktree.length * 4, 'only a transcript whose place is known is asked for by name');
  assert.equal(app.said.length, 200, 'nothing new is said');
  assert.equal(app.logins.asked, 0, 'and no login is looked up for a chat at rest');
  assert.deepEqual(app.asked, [], 'and GitHub is never asked from a folder that is gone');
});

test('look-ups that wait together read each project folder once, and one after them sees a transcript just written', async (t) => {
  const disk = useCountedDisk(t);
  const app = idleApp(t, []);
  await app.minutes(1);
  app.transcript('here', app.work);
  disk.take();
  const found = await Promise.all([...ids('none', 300), 'here'].map((id) => findTranscript(id)));
  assert.deepEqual(disk.take(), { calls: FOLDERS + 1, rejected: 0, readdir: FOLDERS + 1 });
  assert.ok(found.at(-1)!.endsWith('here.jsonl'));
  assert.ok(found.slice(0, -1).every((f) => f === null));

  // asked while a listing is being read: it may have passed the folder already, so the next one answers
  const early = findTranscript('late');
  await new Promise((resolve) => setImmediate(resolve));
  app.transcript('late', app.work);
  assert.ok((await findTranscript('late'))!.endsWith('late.jsonl'));
  await early;
});

test('a folder that comes back is read within a minute after a turn, a changed setting or a switch, and within the hour by itself', async (t) => {
  const app = idleApp(t, ['turn', 'setting', 'switched', 'itself']);
  // asked in minutes 0, 1, 3, 7, 15 and 31, so the next look by itself is in minute 63
  await app.minutes(40);
  for (const id of ['turn', 'setting', 'switched', 'itself']) {
    assert.equal(app.monitor.snapshot(id).error, NO_FOLDER);
    app.transcript(id === 'switched' ? 'switched-native' : id, app.work);
  }
  await app.minutes(1);
  assert.deepEqual(app.asked, [], 'nothing said that a folder is back');

  app.monitor.afterTurn('turn', true);
  await app.minutes(1);
  assert.equal(app.monitor.snapshot('turn').error, null);
  assert.equal(app.monitor.snapshot('turn').pr.state, 'MERGED');

  app.monitor.configure('setting', { autoFix: false });
  await app.minutes(1);
  assert.equal(app.monitor.snapshot('setting').error, null);

  const ref = app.controller.ref;
  app.controller.ref = (id: string) => (id === 'switched' ? { ...ref(id), id: 'switched-native' } : ref(id));
  app.monitor.o.hasFolder = async (id: string) => id !== 'itself' || fs.existsSync(path.join(app.home, 'back'));
  await app.minutes(1);
  assert.equal(app.monitor.rests.has('switched'), false, 'another native session is looked for at once');

  fs.mkdirSync(path.join(app.home, 'back'));
  assert.equal(app.monitor.snapshot('itself').error, NO_FOLDER);
  await app.minutes(20);
  assert.equal(app.monitor.snapshot('itself').error, null);
  assert.equal(app.monitor.snapshot('itself').pr.state, 'MERGED');
});

test('a Codex chat whose app-server did not answer is read within four minutes after it does', async (t) => {
  const app = idleApp(t, ['codex']);
  app.controller.ref = (id: string) => ({ kind: 'codex', id, key: `codex:${id}` });
  let answers = false;
  app.live.peerRuntime.projectOf = async () => (answers ? app.work : null);
  await app.minutes(33);
  assert.equal(app.monitor.snapshot('codex').error, NO_FOLDER);
  answers = true;
  await app.minutes(4);
  assert.equal(app.monitor.snapshot('codex').error, null);
  assert.equal(app.monitor.snapshot('codex').pr.state, 'MERGED');
});
