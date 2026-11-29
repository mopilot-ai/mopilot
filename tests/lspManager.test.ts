// The Files pane's language servers in main (electron/platform/lsp/manager.cjs, electron/app/ipc/lsp.cjs): which server a file's language gets, one per window, folder and server, its messages both ways, why it stopped, and a closed or reloaded window's servers stopping with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from './support/waitFor.ts';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createLspManager } = require('../electron/platform/lsp/manager.cjs');
const { frame } = require('../electron/platform/lsp/framing.cjs');
const ipc = require('../electron/app/ipc/lsp.cjs');
const { LANGUAGE_SERVERS, serverForLanguage, serverById } = await import('../shared/languageServers.mjs');

/** A server process as spawn gives it: stdio streams, exit and error. */
class FakeProc extends EventEmitter {
  stdin = Object.assign(new EventEmitter(), { written: [] as string[], write: (b: Buffer) => this.stdin.written.push(b.toString('utf8')) });
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stopped = false;
}

function world(found: Record<string, string | null> = { 'typescript-language-server': '/bin/tsls' }) {
  const procs: { bin: string; args: string[]; cwd: string; proc: FakeProc }[] = [];
  const delivered: unknown[][] = [];
  const endedWith: unknown[][] = [];
  let startError: Error | null = null;
  const manager = createLspManager({
    resolve: (commands: string[]) => commands.map((c) => found[c]).find(Boolean) ?? null,
    start: (bin: string, args: string[], cwd: string) => {
      if (startError) throw startError;
      const proc = new FakeProc();
      procs.push({ bin, args, cwd, proc });
      return proc;
    },
    stop: (proc: FakeProc) => (proc.stopped = true),
    deliver: (...a: unknown[]) => delivered.push(a),
    ended: (...a: unknown[]) => endedWith.push(a),
  });
  return { manager, procs, delivered, endedWith, failStart: (e: Error) => (startError = e) };
}

test('the catalog names a server for each language it serves, and none for the rest', () => {
  assert.deepEqual(serverForLanguage('tsx'), { server: serverById('typescript'), languageId: 'typescriptreact' });
  assert.equal(serverForLanguage('python')?.server.id, 'pyright');
  assert.equal(serverForLanguage('markdown'), null);
  assert.equal(serverForLanguage('toString'), null, 'no inherited keys');
  assert.equal(serverById('nope'), null);
  for (const s of LANGUAGE_SERVERS) assert.ok(s.install && s.commands.length, `${s.id} says how to install it`);
});

test('a language with no server, or a server not installed, starts nothing and says which; MoPilot never installs one', () => {
  const w = world({});
  assert.deepEqual(w.manager.open({ owner: 1, root: '/r', lang: 'markdown' }), { ok: false, reason: 'unsupported' });
  const missing = w.manager.open({ owner: 1, root: '/r', lang: 'python' });
  assert.deepEqual(missing, {
    ok: false,
    reason: 'missing',
    server: { id: 'pyright', name: 'Pyright', install: 'npm install -g pyright' },
  });
  assert.equal(w.procs.length, 0);
  const s = world();
  s.failStart(new Error('EACCES'));
  assert.deepEqual(s.manager.open({ owner: 1, root: '/r', lang: 'typescript' }), {
    ok: false,
    reason: 'failed',
    server: { id: 'typescript', name: 'TypeScript language server', install: 'npm install -g typescript-language-server typescript' },
    message: 'EACCES',
  });
  const odd = world();
  odd.failStart('plain' as unknown as Error);
  assert.equal(odd.manager.open({ owner: 1, root: '/r', lang: 'typescript' }).message, 'plain');
});

test('one server per window, folder and server: its messages go both ways, framed, and only to its window', () => {
  const w = world();
  const a = w.manager.open({ owner: 1, root: '/r', lang: 'typescript' });
  assert.equal(a.ok, true);
  assert.deepEqual(
    w.procs.map((p) => [p.bin, p.args, p.cwd]),
    [['/bin/tsls', ['--stdio'], '/r']],
  );
  assert.equal(w.manager.open({ owner: 1, root: '/r', lang: 'tsx' }).id, a.id, 'a .tsx file shares the TypeScript server');
  assert.notEqual(w.manager.open({ owner: 2, root: '/r', lang: 'typescript' }).id, a.id, 'another window has its own');
  assert.notEqual(w.manager.open({ owner: 1, root: '/other', lang: 'typescript' }).id, a.id, 'another folder too');
  assert.equal(w.manager.size, 3);
  assert.equal(w.manager.send(1, a.id, '{"id":1}'), true);
  assert.deepEqual(w.procs[0].proc.stdin.written, [frame('{"id":1}').toString('utf8')]);
  assert.equal(w.manager.send(2, a.id, '{}'), false, 'not that window’s');
  assert.equal(w.manager.send(1, 'nope', '{}'), false);
  assert.equal(w.manager.send(1, a.id, 42), false);
  w.procs[0].proc.stdout.emit('data', frame('{"result":true}'));
  assert.deepEqual(w.delivered, [[1, a.id, '{"result":true}']]);
  // a write after the server went is the exit's to report
  w.procs[0].proc.stdin.emit('error', new Error('EPIPE'));
});

test('a server that exits, fails or garbles its output says why, once; one the window closed says nothing', () => {
  const w = world();
  const a = w.manager.open({ owner: 1, root: '/r', lang: 'typescript' });
  w.procs[0].proc.stderr.emit('data', Buffer.from('starting\nError: no tsserver found\n'));
  w.procs[0].proc.emit('exit', 1, null);
  w.procs[0].proc.emit('exit', 1, null);
  assert.deepEqual(w.endedWith, [[1, a.id, 'TypeScript language server stopped (exit code 1): Error: no tsserver found']]);
  assert.equal(w.manager.size, 0);
  const b = w.manager.open({ owner: 1, root: '/r', lang: 'typescript' });
  assert.notEqual(b.id, a.id, 'opening again starts it again');
  w.procs[1].proc.emit('exit', null, 'SIGKILL');
  assert.equal(w.endedWith.at(-1)![2], 'TypeScript language server stopped (SIGKILL)');
  const c = w.manager.open({ owner: 1, root: '/r', lang: 'typescript' });
  w.procs[2].proc.emit('error', new Error('spawn ENOENT'));
  assert.equal(w.endedWith.at(-1)![2], 'TypeScript language server could not start: spawn ENOENT');
  const d = w.manager.open({ owner: 1, root: '/r', lang: 'typescript' });
  w.procs[3].proc.stdout.emit('data', Buffer.from('garbage\r\n\r\n'));
  assert.deepEqual(w.endedWith.at(-1), [1, d.id, 'The language server sent a message with no Content-Length']);
  assert.equal(w.procs[3].proc.stopped, true);
  void c;
  const e = w.manager.open({ owner: 1, root: '/r', lang: 'typescript' });
  assert.equal(w.manager.close(2, e.id), false, 'not that window’s');
  assert.equal(w.manager.close(1, e.id), true);
  assert.equal(w.procs[4].proc.stopped, true);
  w.procs[4].proc.emit('exit', 0, null);
  assert.equal(w.endedWith.at(-1)![1], d.id, 'a stop the window asked for is not reported');
  assert.equal(w.manager.close(1, e.id), false);
  w.manager.open({ owner: 1, root: '/r', lang: 'typescript' });
  w.manager.open({ owner: 1, root: '/r', lang: 'python' });
  w.manager.open({ owner: 2, root: '/r', lang: 'typescript' });
  w.manager.closeOwner(1);
  assert.equal(w.manager.size, 1, 'the other window’s stays');
});

/** main's ipc for the servers, with fake windows. */
function ipcWorld() {
  const handlers = new Map<string, (...a: any[]) => any>();
  const ipcMain = { handle: (c: string, f: any) => handlers.set(c, f), on: (c: string, f: any) => handlers.set(c, f) };
  const procs: FakeProc[] = [];
  ipc.register(
    ipcMain,
    {},
    {
      resolve: () => '/bin/server',
      start: () => {
        const p = new FakeProc();
        procs.push(p);
        return p;
      },
      stop: (p: FakeProc) => (p.stopped = true),
      folder: (root: unknown) => root === '/r',
    },
  );
  const window = (id: number) => {
    const sent: unknown[][] = [];
    const sender = Object.assign(new EventEmitter(), {
      id,
      destroyed: false,
      isDestroyed: () => sender.destroyed,
      send: (...a: unknown[]) => sent.push(a),
    });
    return { e: { sender }, sender, sent };
  };
  return { handlers, procs, window };
}

test('ipc: a window opens servers for a real folder, gets their messages and endings, and a reload or close stops them', () => {
  const { handlers, procs, window } = ipcWorld();
  const open = handlers.get('lsp:open')!;
  const w1 = window(1);
  assert.deepEqual(open(w1.e, 'load-a', '/elsewhere', 'typescript'), { ok: false, reason: 'unsupported' });
  assert.deepEqual(open(w1.e, 7, '/r', 'typescript'), { ok: false, reason: 'unsupported' });
  assert.deepEqual(open(w1.e, 'load-a', '/r', 9), { ok: false, reason: 'unsupported' });
  const a = open(w1.e, 'load-a', '/r', 'typescript');
  handlers.get('lsp:send')!(w1.e, a.id, '{"id":1}');
  assert.equal(procs[0].stdin.written.length, 1);
  procs[0].stdout.emit('data', frame('{"ok":1}'));
  assert.deepEqual(w1.sent, [['lsp:message', a.id, '{"ok":1}']]);
  // a reload is a new page load: what the last one started stops
  const b = open(w1.e, 'load-b', '/r', 'typescript');
  assert.equal(procs[0].stopped, true);
  assert.notEqual(b.id, a.id);
  procs[1].emit('exit', 2, null);
  assert.deepEqual(w1.sent.at(-1), ['lsp:ended', b.id, 'TypeScript language server stopped (exit code 2)']);
  const c = open(w1.e, 'load-b', '/r', 'typescript');
  assert.equal(handlers.get('lsp:close')!(w1.e, c.id), true);
  // a reload that opens nothing again, or a crashed page, stops what it started too
  open(w1.e, 'load-b', '/r', 'typescript');
  w1.sender.emit('did-navigate');
  assert.equal(procs.at(-1)!.stopped, true);
  open(w1.e, 'load-c', '/r', 'typescript');
  w1.sender.emit('render-process-gone');
  assert.equal(procs.at(-1)!.stopped, true);
  // a closed window's servers stop, and nothing more is sent to it
  const d = open(w1.e, 'load-b', '/r', 'typescript');
  w1.sender.destroyed = true;
  const dProc = procs.at(-1)!;
  dProc.stdout.emit('data', frame('{}'));
  assert.equal(dProc.stopped, false);
  w1.sender.emit('destroyed');
  assert.equal(dProc.stopped, true);
  assert.equal(w1.sent.filter((s) => s[1] === d.id).length, 0);
});

test('ipc: a folder is an absolute path to a directory on this machine', () => {
  assert.equal(ipc.isFolder(os.tmpdir()), true);
  assert.equal(ipc.isFolder(path.join(os.tmpdir(), 'no-such-folder-for-lsp')), false);
  assert.equal(ipc.isFolder(import.meta.filename), false, 'a file');
  assert.equal(ipc.isFolder('relative/dir'), false);
  assert.equal(ipc.isFolder(undefined), false);
});

test('ipc: a real server process starts in the folder with the user’s environment, made safe, and a stop ends it', async () => {
  const proc = ipc.startServer(
    process.execPath,
    [
      '-e',
      'console.log(JSON.stringify([process.cwd(), process.env.GOTOOLCHAIN, process.env.NoDefaultCurrentDirectoryInExePath])); setInterval(() => {}, 1000)',
    ],
    os.tmpdir(),
  );
  let out = '';
  proc.stdout.on('data', (b: Buffer) => (out += b));
  await waitFor(() => out.includes(']'), 'the server’s report');
  const [cwd, go, win] = JSON.parse(out);
  assert.equal(await import('node:fs').then((fs) => fs.realpathSync(cwd)), (await import('node:fs')).realpathSync(os.tmpdir()));
  assert.deepEqual([go, win], [process.env.GOTOOLCHAIN || 'local', '1']);
  const exited = new Promise((r) => proc.once('exit', r));
  require('../electron/platform/winbin.cjs').killTree(proc);
  await exited;
  assert.ok(proc.exitCode !== null || proc.signalCode !== null, 'the process is gone');
});

test('ipc: the server’s environment keeps the user’s Go toolchain choice, and never runs a program from the project folder on Windows', () => {
  assert.deepEqual(ipc.serverEnv({ PATH: '/bin' }), { PATH: '/bin', GOTOOLCHAIN: 'local', NoDefaultCurrentDirectoryInExePath: '1' });
  assert.equal(ipc.serverEnv({ GOTOOLCHAIN: 'auto' }).GOTOOLCHAIN, 'auto');
  assert.equal(typeof ipc.serverEnv().PATH, 'string', 'the user’s own environment by default');
});

test('ipc: a node standing in for a server refuses its arguments, and the window hears it stopped', async () => {
  const handlers = new Map<string, (...a: any[]) => any>();
  ipc.register(
    { handle: (c: string, f: any) => handlers.set(c, f), on: (c: string, f: any) => handlers.set(c, f) },
    {},
    { resolve: () => process.execPath },
  );
  const sent: unknown[][] = [];
  const sender = Object.assign(new EventEmitter(), { id: 5, isDestroyed: () => false, send: (...a: unknown[]) => sent.push(a) });
  assert.equal(handlers.get('lsp:open')!({ sender }, 'load', os.tmpdir(), 'typescript').ok, true);
  await waitFor(() => sent.length, 'the window hearing it stopped');
  assert.equal(sent[0][0], 'lsp:ended');
  assert.match(String(sent[0][2]), /^TypeScript language server stopped \(exit code \d+\): .*--stdio/);
  // one stopped on purpose goes through main's own stop, and says nothing
  const again = handlers.get('lsp:open')!({ sender }, 'load', os.tmpdir(), 'typescript');
  assert.equal(handlers.get('lsp:close')!({ sender }, again.id), true);
  // the default lookup and stop are main's own; quitting the app stops every window's servers
  const quit = new EventEmitter();
  const handlers2 = new Map<string, (...a: any[]) => any>();
  const procs: FakeProc[] = [];
  const quitting = ipc.register(
    { handle: (c: string, f: any) => handlers2.set(c, f), on: () => undefined },
    { app: quit as any },
    {
      resolve: () => '/bin/s',
      start: () => (procs.push(new FakeProc()), procs.at(-1)),
      stop: (p: FakeProc) => (p.stopped = true),
      folder: () => true,
    },
  );
  for (const id of [7, 8]) handlers2.get('lsp:open')!({ sender: Object.assign(new EventEmitter(), { id }) }, 'load', '/r', 'typescript');
  assert.equal(quitting.size, 2);
  quit.emit('will-quit');
  assert.equal(quitting.size, 0, 'every window’s servers ended (a real one is signalled: a later test)');
  ipc.register({ handle: () => undefined, on: () => undefined }, {});
});

test('ipc: the server’s executable is the first command found, or none', () => {
  assert.equal(
    ipc.serverPath(['a', 'b'], () => ({ path: '/bin/b' })),
    '/bin/b',
  );
  assert.equal(
    ipc.serverPath(['a'], () => null),
    null,
  );
});

test('ipc: quitting the app ends a real server at once, even one that ignores its input closing, whether its window closed first or not', async () => {
  const quit = new EventEmitter();
  let proc: any;
  const handlers = new Map<string, (...a: any[]) => any>();
  ipc.register(
    { handle: (c: string, f: any) => handlers.set(c, f), on: () => undefined },
    { app: quit as any },
    {
      resolve: () => process.execPath,
      // a server that keeps running when its stdin closes, exiting only on a signal
      start: (bin: string, _args: string[], cwd: string) =>
        (proc = ipc.startServer(
          bin,
          ['-e', 'process.stdin.resume(); process.stdin.on("end", () => {}); setInterval(() => {}, 1000)'],
          cwd,
        )),
      folder: () => true,
    },
  );
  // Electron's order: the window is destroyed, then will-quit, then the app exits at once; the signal must be out by then
  for (const closeWindowFirst of [false, true]) {
    const sender = Object.assign(new EventEmitter(), { id: closeWindowFirst ? 10 : 9 });
    handlers.get('lsp:open')!({ sender }, 'load', os.tmpdir(), 'typescript');
    const child = proc;
    const exited = new Promise((r) => child.once('exit', r));
    let signalled = false;
    const real = process.kill;
    (process as any).kill = (pid: number, sig?: string) => (
      (signalled ||= pid === -child.pid || pid === child.pid), real.call(process, pid, sig as any)
    );
    try {
      if (closeWindowFirst) sender.emit('destroyed');
      quit.emit('will-quit');
    } finally {
      process.kill = real;
    }
    assert.equal(signalled, true, `signalled before the quit returned (window closed first: ${closeWindowFirst})`);
    await exited;
  }
});

test('ipc: the quit stop leaves an exited process alone, and falls back to the process when its group is gone', () => {
  const seen: unknown[] = [];
  const kill = (pid: number, sig: string) => {
    seen.push([pid, sig]);
    if (pid < 0) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
    return true;
  };
  ipc.signalNow({ pid: 0 }, kill);
  ipc.signalNow({ pid: 5, exitCode: 0 }, kill);
  ipc.signalNow({ pid: 5, exitCode: null, signalCode: 'SIGKILL' }, kill);
  assert.deepEqual(seen, []);
  const own: string[] = [];
  ipc.signalNow({ pid: 5, group: true, exitCode: null, signalCode: null, kill: (s?: string) => (own.push(s!), true) }, kill);
  ipc.signalNow({ pid: 6, group: false, exitCode: null, signalCode: null }, kill);
  ipc.signalNow({ pid: 7, group: true }, () => {
    throw new Error('ESRCH');
  });
  assert.deepEqual(
    seen,
    process.platform === 'win32'
      ? [
          [5, 'SIGTERM'],
          [6, 'SIGTERM'],
        ]
      : [
          [-5, 'SIGTERM'],
          [6, 'SIGTERM'],
        ],
  );
  assert.deepEqual(own, process.platform === 'win32' ? [] : ['SIGTERM']);
});
