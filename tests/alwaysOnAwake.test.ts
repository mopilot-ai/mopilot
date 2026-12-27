// "Prevent sleep" (electron/app/alwaysOn.cjs): while agents work and always, on any power, with one blocker at most and the linger after the last turn.
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rig } from './support/alwaysOnRig.ts';

const require = createRequire(import.meta.url);
const { LINGER_MS } = require('../electron/app/alwaysOn.cjs');
const { openAlwaysOn } = require('../electron/app/alwaysOnWiring.cjs');

mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
after(() => mock.timers.reset());

const START = 'block:prevent-app-suspension';

test('while agents work: held from the first turn, on battery too, and let go 30 seconds after the last', () => {
  let running = false;
  const r = rig({ working: () => running });
  r.power.battery = true;
  r.alwaysOn.set({ awake: 'working' });
  assert.deepEqual(r.log, []);
  running = true;
  r.alwaysOn.turnsChanged();
  r.alwaysOn.turnsChanged();
  assert.deepEqual(r.log, [START]);
  running = false;
  r.alwaysOn.turnsChanged();
  mock.timers.tick(LINGER_MS - 1);
  assert.deepEqual(r.log, [START]);
  // a queued turn starts inside the linger: the same blocker carries on
  running = true;
  r.alwaysOn.turnsChanged();
  mock.timers.tick(LINGER_MS);
  assert.deepEqual(r.log, [START]);
  running = false;
  r.alwaysOn.turnsChanged();
  r.alwaysOn.turnsChanged();
  mock.timers.tick(LINGER_MS);
  assert.deepEqual(r.log, [START, 'unblock']);
});

test('an agent that dies in the middle of its turn holds nothing; another running turn still does', () => {
  let running = true;
  const r = rig({ working: () => running });
  r.alwaysOn.set({ awake: 'working' });
  r.alwaysOn.turnsChanged(true);
  assert.deepEqual(r.log, [START]);
  running = false;
  r.alwaysOn.turnsChanged(true);
  assert.deepEqual(r.log, [START, 'unblock']);
});

test('always holds at once; changing the setting and quitting let go, with a linger pending too', () => {
  let running = true;
  const r = rig({ working: () => running });
  assert.equal(r.alwaysOn.set({ awake: 'always' }).prefs.awake, 'always');
  r.alwaysOn.set({ awake: 'phone' });
  assert.deepEqual(r.log, [START, 'unblock']);
  r.alwaysOn.set({ awake: 'sometimes' });
  assert.equal(r.alwaysOn.get().prefs.awake, 'phone');
  r.alwaysOn.set({ awake: 'working' });
  running = false;
  r.alwaysOn.turnsChanged();
  r.alwaysOn.close();
  mock.timers.tick(LINGER_MS);
  assert.deepEqual(r.log, [START, 'unblock', START, 'unblock']);
  assert.equal(rig({ saved: { awake: 'always' } }).alwaysOn.get().prefs.awake, 'always');
  assert.equal(rig({ saved: { awake: 7 } }).alwaysOn.get().prefs.awake, 'phone');
  assert.equal(rig().alwaysOn.get().prefs.awake, 'phone');
});

test('the menu-bar item offers the same choice, and a choice that cannot be saved is reported', () => {
  const r = rig();
  // with no word on turns, none holds
  r.alwaysOn.set({ awake: 'working' });
  r.alwaysOn.set({ awake: 'phone' });
  const menu = r.alwaysOn.awakeMenu();
  assert.equal(menu.label, 'Prevent sleep');
  assert.deepEqual(
    menu.submenu.map((i: any) => [i.label, i.checked]),
    [
      ['With a paired phone', true],
      ['While agents work', false],
      ['Always', false],
    ],
  );
  menu.submenu[2].click();
  assert.equal(r.alwaysOn.get().prefs.awake, 'always');
  assert.equal(r.alwaysOn.awakeMenu((t: string) => `*${t}`).label, '*Prevent sleep');
  const fs = require('node:fs');
  fs.rmSync(r.file);
  fs.mkdirSync(r.file);
  menu.submenu[1].click();
  assert.ok(r.log.includes('ignored:keep the Mac awake as chosen in the menu bar'));
  r.alwaysOn.close();
});

test('a turn of this Mac counts; one that waits, or runs on a phone or another machine, does not', () => {
  const sessions: Record<string, string> = {};
  const away = new Map<string, boolean>();
  const hosts: Record<string, string> = {};
  const live: any = {
    sessions: { all: () => Object.keys(sessions), get: (id: string) => ({ turn: sessions[id] }) },
  };
  const blocks: string[] = [];
  const open = () =>
    openAlwaysOn({
      app: Object.assign(new (require('node:events'))(), { getPath: () => rig().userData }),
      menus: { refreshTray: () => undefined },
      live,
      broadcastAll: () => undefined,
      ignored: (what: string, error: unknown) => void blocks.push(`${what} ${error}`),
      electron: {
        BrowserWindow: { getAllWindows: () => [] },
        powerSaveBlocker: { start: () => (blocks.push('start'), 1), stop: () => blocks.push('stop'), isStarted: () => true },
      },
    });
  const alwaysOn = open();
  alwaysOn.set({ awake: 'working' });
  sessions.a = 'awaitingUser';
  sessions.b = 'running';
  away.set('b', true);
  live.remoteOwners = away;
  sessions.c = 'running';
  hosts.c = 'ssh:box';
  live.hostOwnership = { get: (id: string) => ({ hostId: hosts[id] ?? 'local' }) };
  alwaysOn.turnsChanged();
  assert.deepEqual(blocks, []);
  sessions.d = 'running';
  alwaysOn.turnsChanged();
  assert.deepEqual(blocks, ['start']);
  alwaysOn.close();
  // before the chats are open, and on a Mac with no other machines
  delete live.sessions;
  const early = open();
  early.set({ awake: 'working' });
  early.turnsChanged();
  delete live.hostOwnership;
  delete live.remoteOwners;
  live.sessions = { all: () => ['d'], get: () => ({ turn: 'running' }) };
  early.set({ awake: 'working' });
  early.close();
});
