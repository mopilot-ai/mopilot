// The app watcher of the e2e fixtures (tests/e2e/fixtures/appWatch.ts): the last lines an app wrote and how its process ended, as a hung close reports them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { KEEP_LINES, describeApp, watchProcess, watchApp, watchedApp } from './e2e/fixtures/appWatch.ts';

const child = () => Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });

test('the watcher keeps the last lines of both streams, bounded, with a half line, and records the exit', () => {
  const c = child();
  let t = 1000;
  const w = watchProcess(c as any, () => t);
  for (let i = 0; i < KEEP_LINES + 5; i++) c.stdout.emit('data', Buffer.from(`line ${i}\n`));
  c.stderr.emit('data', `${'x'.repeat(400)}\nhalf`);
  assert.equal(w.lines().length, KEEP_LINES);
  assert.equal(w.lines().at(-1), 'half');
  assert.equal(w.lines().at(-2)?.length, 300);
  assert.equal(w.ended(), null);
  t = 1500;
  c.emit('exit', null, 'SIGSEGV');
  assert.deepEqual(w.ended(), { code: null, signal: 'SIGSEGV', at: 1500 });
  assert.equal(watchProcess({ once: () => undefined } as any).lines().length, 0, 'a process without output streams');
});

test('the description names the signal or the code with the time, or says it still runs, or that it was not watched', () => {
  const c = child();
  const w = watchProcess(c as any, () => 2500);
  c.stdout.emit('data', 'bye\n');
  assert.match(describeApp(w, 2000), /had not ended[\s\S]*bye/);
  c.emit('exit', 0, null);
  assert.match(describeApp(w, 2000), /exit code 0, 500 ms after[\s\S]*last 1 lines/);
  const s = child();
  const ws = watchProcess(s as any, () => 10);
  s.emit('exit', null, 'SIGABRT');
  assert.match(describeApp(ws, 0), /signal SIGABRT, 10 ms/);
  assert.equal(describeApp(undefined, 0), 'the app was not watched');
});

test('watchApp follows an app by its process', () => {
  const c = child();
  const app: any = { process: () => c };
  const w = watchApp(app);
  assert.equal(watchedApp(app), w);
});
