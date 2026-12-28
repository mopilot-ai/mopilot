// "Open in" never runs the file it is given: a terminal opens in the file's folder, and an app that isn't installed says so.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/window.cjs');
const { createCommands } = require('../electron/app/commands.cjs');

test('on a Mac a terminal opens in the folder of a script, not the script; an editor gets the file', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-in-terminal-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'setup.command');
  fs.writeFileSync(file, '');
  const gone = path.join(root, 'gone', 'a.sh');
  const run = mock.fn(async (_cmd: string, _args: string[]) => ({ ok: true }));
  const handlers = new Map<string, Function>();
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    register(
      { handle: (name: string, handler: Function) => handlers.set(name, handler) },
      { isWin: false, run, shell: {}, app: {}, nativeTheme: new EventEmitter(), windows: [] },
    );
  } finally {
    Object.defineProperty(process, 'platform', platform);
  }
  for (const [target, given, app, opened] of [
    ['terminal', file, 'Terminal', root],
    ['iterm', file, 'iTerm', root],
    ['terminal', root, 'Terminal', root],
    ['terminal', gone, 'Terminal', path.dirname(gone)],
    ['vscode', file, 'Visual Studio Code', file],
    // an app the list has no name for goes by its own
    ['Nova', file, 'Nova', file],
  ]) {
    await handlers.get('shell:openIn')!({}, target, given);
    assert.deepEqual(run.mock.calls.at(-1)!.arguments, ['open', ['-a', app, opened]]);
  }
});

test('on Windows an app that is not installed says so: its default app instead would run a .bat', async () => {
  const { openInWindows } = createCommands({ isWin: true });
  const answer = await openInWindows('zed', 'C:\\work\\tool.bat');
  assert.deepEqual([answer.ok, answer.stderr], [false, 'The app is not installed.']);
});
