// Every order of "start opencode's server" (or a usage read) and "quit", with real processes: whichever comes first, neither the program nor what it forked is left when the app is gone.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { waitFor } from './support/waitFor.ts';

const ROOT = path.join(import.meta.dirname, '..');
const skip = process.platform === 'win32';
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** `opencode serve` and any other command without an input: forks a child, says it listens only after a delay, never ends by itself. */
const PROGRAM = `
const fs = require('node:fs');
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync(process.env.PIDS + '.tmp', JSON.stringify([process.pid, child.pid]));
fs.renameSync(process.env.PIDS + '.tmp', process.env.PIDS);
setTimeout(() => {
  process.stdout.write('opencode server listening on http://127.0.0.1:9\\n', () => fs.writeFileSync(process.env.PIDS + '.listening', ''));
}, Number(process.env.DELAY));
setInterval(() => {}, 1000);
`;

/** The app: main's own wiring of the server, asked for and quit in the order named. It is gone at once after the quit. */
const APP = `
const fs = require('node:fs');
const path = require('node:path');
const [root, program, order] = process.argv.slice(1);
const at = (file) => require(path.join(root, 'electron', file));
const { installClock } = at('platform/ports/clock.cjs');
const winbin = at('platform/winbin.cjs');
const app = new (require('node:events'))();
const until = (file, ms, then) => {
  const end = Date.now() + ms;
  const look = () => (fs.existsSync(file) || Date.now() > end ? then() : setTimeout(look, 10));
  look();
};
// what electron/app/lifecycle.cjs does once a quit is committed, and what Electron emits after it
const commit = () => winbin.appLeaves?.();
const gone = () => { app.emit('will-quit'); process.exit(0); };
const quit = () => { commit(); gone(); };
if (order === 'timed out, then quit') {
  const later = (fn, ms) => setTimeout(ms === 20000 ? () => { fn(); quit(); } : fn, ms === 20000 ? 1500 : ms);
  installClock({ now: Date.now, setTimeout: later, clearTimeout, setInterval, clearInterval });
}
const handlers = {};
at('app/ipc/providers.cjs').register({}, {
  handle: (channel, fn) => (handlers[channel] = fn),
  live: { acpAdmission: { list: () => [{ id: 'opencode', bin: program }] } },
  shellEnv: { childEnv: () => ({ ...process.env }) },
  app,
});
const ask = () => {
  if (order === 'usage read') return at('harness/planUsage/runQuiet.cjs').runQuiet([program], { env: { ...process.env } });
  return handlers['providers:catalog']('opencode').catch(() => {});
};
const pids = process.env.PIDS;
if (order === 'asked after the quit began') { commit(); ask(); until(pids, 1000, gone); }
else if (order === 'asked after will-quit') { commit(); app.emit('will-quit'); ask(); until(pids, 1000, () => process.exit(0)); }
else {
  ask();
  if (order === 'listening') until(pids + '.listening', 10000, () => setTimeout(quit, 50));
  else if (order === 'exit at the deadline') until(pids, 10000, () => { commit(); process.exit(0); });
  else if (order !== 'timed out, then quit') until(pids, 10000, quit);
}
`;

const started: number[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const pid of started.splice(0))
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ended already
    }
  for (const dir of folders.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** Runs the app in one order; resolves with what of the program and its child is still running once the app is gone. */
async function left(order: string): Promise<number[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-quit-'));
  folders.push(dir);
  const program = path.join(dir, 'opencode');
  fs.writeFileSync(program, `#!${process.execPath}\n${PROGRAM}`, { mode: 0o755 });
  const pids = path.join(dir, 'pids');
  const env = { ...process.env, PIDS: pids, DELAY: order === 'listening' ? '300' : '60000' };
  await new Promise<void>((resolve, reject) =>
    childProcess.execFile(process.execPath, ['-e', APP, ROOT, program, order], { cwd: ROOT, env, timeout: 30_000 }, (error) =>
      error ? reject(error) : resolve(),
    ),
  );
  if (!fs.existsSync(pids)) return [];
  const all: number[] = JSON.parse(fs.readFileSync(pids, 'utf8'));
  started.push(...all);
  // a signal sent before the app went takes a moment to end them
  await waitFor(() => !all.some(alive), 'the program and its child to end', { timeoutMs: 5000 }).catch(() => {});
  return all.filter(alive);
}

for (const order of [
  'starting',
  'listening',
  'asked after the quit began',
  'asked after will-quit',
  'exit at the deadline',
  'timed out, then quit',
  'usage read',
])
  test(`quit: ${order}: nothing is left`, { skip }, async () => {
    assert.deepEqual(await left(order), []);
  });
