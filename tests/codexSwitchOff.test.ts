// With the Codex switch off the app starts no app-server: the start fails as a binary that is not installed does, which is left down without a restart or the "Codex quit" banner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const flags = require('../electron/platform/flags.cjs');
const { createCodexServer } = require('../electron/app/codexServer.cjs');

/** The app's switches, offline, with Codex on or off. */
function switches(codex: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-switch-'));
  return flags.initFlags({
    file: path.join(dir, 'flags.json'),
    url: null,
    channel: () => 'stable',
    version: '0.0.0',
    override: { 'harness.codex.enabled': codex },
  });
}

function server() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-switch-app-'));
  const bin = path.join(root, 'codex');
  fs.writeFileSync(bin, '');
  return createCodexServer({
    app: { getPath: () => root, getVersion: () => '0.0.0' },
    APP_NAME: 'MoPilot',
    isWin: false,
    shellEnv: { childEnv: () => ({ PATH: '/bin' }) },
    // the person's own pick: found with no probe of the installed copies
    readState: () => ({ codexBin: bin }),
    preferHighestCli: () => false,
    live: {},
  });
}

test('switched off, neither app-server starts: the start fails as a binary that is not installed does, and the lookup itself still answers', async () => {
  const off = switches(false);
  try {
    const made = server();
    for (const appServer of [made.server, made.isolated.server]) {
      const heard: any[] = [];
      appServer.listeners.add((e: any) => heard.push(e));
      appServer.start();
      await new Promise((r) => setImmediate(r));
      assert.equal(appServer.proc ?? null, null);
      assert.equal(appServer.status, 'exited');
      // what a binary that could not be spawned says: the connection leaves such a Codex down, with no restart and no banner
      assert.deepEqual(heard, [{ kind: 'error', error: 'spawn codex ENOENT' }]);
      assert.equal(appServer.startError, 'spawn codex ENOENT');
      // Settings and the app's own start-up still read which copy would run
      assert.match(String(await appServer.findBin()), /codex$/);
    }
  } finally {
    off.stop();
  }
});

test('switched on, both app-servers start the copy in use', async () => {
  const on = switches(true);
  try {
    const made = server();
    for (const appServer of [made.server, made.isolated.server]) {
      const spawned: any[] = [];
      appServer.spawn = (bin: string, args: string[]) => {
        spawned.push([bin, args[0]]);
        throw new Error('no process in a unit test');
      };
      assert.throws(() => appServer.start(), /no process in a unit test/);
      assert.match(spawned[0][0], /codex$/);
      assert.equal(spawned[0][1], 'app-server');
    }
  } finally {
    on.stop();
  }
});

test('an app-server that is told of no switch starts as before', () => {
  const { AppServer } = require('../electron/harness/codex.cjs');
  const spawned: string[] = [];
  const plain = new AppServer({
    spawn: (bin: string) => {
      spawned.push(bin);
      throw new Error('no process in a unit test');
    },
  });
  assert.equal(plain.off(), false);
  assert.throws(() => plain.start(), /no process in a unit test/);
  assert.deepEqual(spawned, ['codex']);
});
