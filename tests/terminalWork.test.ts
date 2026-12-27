// Whether a terminal agent is working (electron/harness/terminal/work.cjs), through the terminals that drive it, and what "While agents work" and a muted project make of it.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { rig } from './support/alwaysOnRig.ts';

const require = createRequire(import.meta.url);
const { TerminalStore } = require('../electron/harness/terminal/store.cjs');
const { TerminalChats } = require('../electron/harness/terminal/chats.cjs');
const { QUIET_MS, LOOK_MS } = require('../electron/harness/terminal/work.cjs');
const { createNoticeMutes } = require('../electron/app/noticeMutes.cjs');
const { openAlwaysOn } = require('../electron/app/alwaysOnWiring.cjs');
const { muteFolderKey } = require('../shared/notifyMute.mjs');

function terminals(agent: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-work-'));
  const said: boolean[] = [];
  const notes: any[] = [];
  const spawned: any[] = [];
  const store = new TerminalStore(dir);
  const chats = new TerminalChats({
    store,
    pty: { spawn: (_id: string, _o: object, h: any) => spawned.push(h), write: () => {}, resize: () => {}, kill: () => true },
    scripts: () => ({ sh: '/s.sh', ps1: '/s.ps1' }),
    users: () => [],
    shell: () => '/bin/sh',
    broadcast: () => {},
    notify: (kind: string, chatId: string, opts: any) => notes.push({ kind, chatId, ...opts }),
    onWork: (died: boolean) => said.push(died),
    defer: () => {},
  });
  const key = `terminal:${agent}:c1`;
  chats.create(key, { cwd: '/code/api' });
  chats.start(key);
  const hook = (...names: string[]) => {
    fs.appendFileSync(store.eventsFile(key), names.map((n) => `${JSON.stringify({ hook_event_name: n })}\n`).join(''));
    chats.readHooks(chats.live.get(key));
  };
  return { chats, key, said, notes, hook, handlers: () => spawned.at(-1) };
}

test('an agent without hooks works from an Enter until its screen goes still', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const r = terminals('aider');
  r.handlers().onData('welcome');
  r.chats.write(r.key, 'fix it');
  assert.equal(r.chats.work.any(), false, 'typing is not a turn');
  r.chats.write(r.key, '\r');
  assert.equal(r.chats.work.any(), true);
  t.mock.timers.tick(QUIET_MS - 1);
  r.handlers().onData('.');
  t.mock.timers.tick(QUIET_MS - 1);
  assert.equal(r.chats.work.any(), true, 'it still prints');
  r.chats.write(r.key, '\r');
  t.mock.timers.tick(QUIET_MS + LOOK_MS);
  assert.equal(r.chats.work.any(), false);
  assert.deepEqual(r.said, [false, false]);
});

test('hooks start and end a turn; waiting does not hold, an answer does, Escape and a dead process end it', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const r = terminals('claude');
  r.hook('UserPromptSubmit');
  assert.equal(r.chats.work.any(), true);
  r.hook('Notification');
  assert.equal(r.chats.work.any(), false);
  r.chats.write(r.key, '1');
  assert.equal(r.chats.work.any(), true, 'the person picked an answer');
  r.hook('Stop');
  assert.equal(r.chats.work.any(), false);
  r.hook('UserPromptSubmit');
  r.chats.write(r.key, '\x1b');
  assert.equal(r.chats.work.any(), false);
  r.chats.write(r.key, '\r');
  r.handlers().onExit({ exitCode: 1 });
  assert.equal(r.chats.work.any(), false);
  assert.equal(r.said.at(-1), true, 'it died in the middle of a turn');
  assert.equal(r.notes.at(-1).folder, '/code/api');
  for (const close of ['remove', 'closeAll'] as const) {
    r.chats.start(r.key);
    r.chats.write(r.key, '\r');
    if (close === 'remove') {
      r.chats.remove(r.key);
      assert.equal(r.chats.work.any(), false);
      r.chats.create(r.key, { cwd: '/code/api' });
    } else {
      r.chats.closeAll();
      assert.equal(r.chats.work.any(), false);
    }
  }
});

test("a terminal agent's notice carries its folder, so its project's mute silences it", () => {
  const r = terminals('claude');
  r.hook('Notification');
  const { folder } = r.notes[0];
  const mutes = createNoticeMutes({
    live: {},
    prefs: () => ({ notifyMuted: { asks: true, projects: [{ name: 'api', ids: [], folders: [muteFolderKey('/code/api')] }] } }),
    chatProject: async () => null,
    projects: () => [],
  });
  assert.equal(mutes.isMuted(r.key, true, { folder }), true);
  r.chats.closeAll();
});

test('a working terminal agent holds this Mac awake under "While agents work"', () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const r = rig();
  const blocks: string[] = [];
  let busy = false;
  const live = { ...r.live, terminalChats: { work: { any: () => busy } } };
  const alwaysOn = openAlwaysOn({
    app: Object.assign(r.app, { getPath: () => r.userData }),
    live,
    menus: { refreshTray: () => {} },
    broadcastAll: () => {},
    ignored: () => {},
    electron: {
      BrowserWindow: { getAllWindows: () => [] },
      powerSaveBlocker: { start: () => (blocks.push('start'), 1), stop: () => {}, isStarted: () => true },
    } as any,
  });
  alwaysOn.set({ awake: 'working' });
  assert.deepEqual(blocks, []);
  busy = true;
  alwaysOn.turnsChanged();
  assert.deepEqual(blocks, ['start']);
  mock.timers.reset();
});
