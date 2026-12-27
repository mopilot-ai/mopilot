// Notification sounds (shared/notifySound.mjs, electron/app/notifySounds.cjs) and the IPC that wires mutes, sounds and turns (electron/app/ipc/notifyQuiet.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { soundExtensions, soundOf, MAX_SOUND_BYTES } from '../shared/notifySound.mjs';

const require = createRequire(import.meta.url);
const { createNotifySounds, playerOf } = require('../electron/app/notifySounds.cjs');
const { register } = require('../electron/app/ipc/notifyQuiet.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sounds-'));

test('a saved choice reads as default, none, one of the system or a file', () => {
  assert.deepEqual(soundOf(undefined), { kind: 'default' });
  assert.deepEqual(soundOf('loud'), { kind: 'default' });
  assert.deepEqual(soundOf('none'), { kind: 'none' });
  assert.deepEqual(soundOf('system:Ping'), { kind: 'system', name: 'Ping' });
  assert.deepEqual(soundOf({ file: 'a.wav' }), { kind: 'file', file: 'a.wav', name: 'a.wav' });
  assert.deepEqual(soundOf({ file: 'a.wav', name: 'ding' }), { kind: 'file', file: 'a.wav', name: 'ding' });
  assert.deepEqual(soundExtensions('linux'), ['wav', 'oga', 'ogg']);
  assert.deepEqual(soundExtensions('win32'), ['wav']);
  assert.equal(playerOf('darwin', '/a')[0], '/usr/bin/afplay');
  assert.equal(playerOf('linux', '/a')[0], 'paplay');
  assert.match(playerOf('win32', "C:\\it's.wav")[1].at(-1) as string, /it''s\.wav/);
});

function rig(platform = 'darwin') {
  const root = tmp();
  const dir = path.join(root, 'kept');
  const systemDir = path.join(root, 'system');
  fs.mkdirSync(systemDir);
  fs.writeFileSync(path.join(systemDir, 'Ping.aiff'), 'x');
  fs.writeFileSync(path.join(systemDir, 'Basso.aiff'), 'x');
  fs.writeFileSync(path.join(systemDir, 'readme'), 'x');
  const picked = path.join(root, 'Ding.WAV');
  fs.writeFileSync(picked, 'sound');
  const prefs: any = {};
  const played: string[] = [];
  const commands: string[] = [];
  let beeps = 0;
  let failing = false;
  const libraryDir = path.join(root, 'Library', 'Sounds');
  const sounds = createNotifySounds({
    dir,
    prefs: () => prefs,
    platform,
    systemDir,
    libraryDir,
    now: () => 5,
    beep: () => void beeps++,
    run: (c: string, args: string[], done: (e: unknown) => void) => {
      commands.push(c);
      played.push(args.at(-1) as string);
      done(failing ? new Error('no player') : null);
    },
  });
  return {
    root,
    dir,
    systemDir,
    libraryDir,
    picked,
    prefs,
    played,
    commands,
    sounds,
    beeps: () => beeps,
    fail: () => void (failing = true),
  };
}

test('on the Mac a picked file rides the banner too, so Focus keeps it quiet; the app never plays it beside one', async () => {
  const r = rig('darwin');
  const kept = r.sounds.keep('done', r.picked);
  r.prefs.notifySounds = { done: kept };
  assert.deepEqual(r.sounds.of('done'), { silent: false }, 'not where a banner looks yet: the default');
  await r.sounds.install(kept);
  const [command, output] = [r.commands[0], r.played[0]];
  assert.equal(command, '/usr/bin/afconvert');
  assert.equal(path.dirname(output), r.libraryDir);
  fs.writeFileSync(output, 'converted');
  const other = path.join(r.libraryDir, 'mine.aiff');
  fs.writeFileSync(other, 'x');
  assert.deepEqual(r.sounds.of('done'), { silent: false, sound: path.basename(output) });
  assert.match(path.basename(output), /^mopilot-[0-9a-f]{8}-done-5\.aiff$/);
  r.sounds.settle(r.prefs);
  assert.equal(fs.existsSync(output), true);
  r.sounds.settle({});
  assert.equal(fs.existsSync(output), false);
  assert.deepEqual(fs.readdirSync(r.libraryDir), ['mine.aiff'], "another program's sound stays");
  r.fail();
  await assert.rejects(r.sounds.install(kept), /couldn’t be used/);
});

test("a Mac's own sound gets a copy the banner finds, made as it is chosen and again when it is gone", async () => {
  const r = rig();
  r.prefs.notifySounds = { needs: 'system:Ping', done: 'system:Gone', failed: 'none' };
  assert.deepEqual(r.sounds.of('needs'), { silent: false }, 'no copy yet: the default');
  r.sounds.settle(r.prefs);
  assert.deepEqual(r.commands, ['/usr/bin/afconvert'], 'a sound this Mac does not have is not copied');
  const copy = r.played[0];
  assert.match(copy, /Library\/Sounds\/mopilot-[0-9a-f]{8}-Ping\.aiff$/);
  fs.writeFileSync(copy, 'copied');
  assert.deepEqual(r.sounds.of('needs'), { silent: false, sound: path.basename(copy) });
  r.sounds.settle(r.prefs);
  assert.equal(r.commands.length, 1, 'what is there is not made twice');
  fs.rmSync(copy);
  r.fail();
  r.sounds.settle(r.prefs);
  await new Promise((done) => setImmediate(done));
  assert.equal(r.commands.length, 2);
  assert.deepEqual(r.sounds.of('needs'), { silent: false }, 'a copy that cannot be made leaves the default');
});

test("the system's sounds are listed; a picked file is played once elsewhere, with the banner silent", async () => {
  const r = rig();
  assert.deepEqual(r.sounds.system(), ['Basso', 'Ping']);
  assert.deepEqual(r.sounds.of('done'), { silent: false });
  r.prefs.notifySounds = { done: 'none', failed: 'system:Gone' };
  assert.deepEqual(r.sounds.of('done'), { silent: true });
  assert.deepEqual(r.sounds.of('failed'), { silent: false });
  const l = rig('linux');
  // only a Mac converts a picked file for its banner
  await l.sounds.install({ file: 'x.wav' });
  assert.deepEqual(l.commands, []);
  const kept = l.sounds.keep('done', l.picked);
  assert.deepEqual(kept, { file: 'done-5.wav', name: 'Ding.WAV' });
  l.prefs.notifySounds = { done: kept };
  const sound = l.sounds.of('done');
  assert.equal(sound.silent, true);
  sound.play();
  assert.deepEqual(l.played, [path.join(l.dir, 'done-5.wav')]);
  assert.equal(l.beeps(), 0);
  l.sounds.preview('none');
  l.sounds.preview('default');
  l.sounds.preview('system:Ping');
  assert.equal(l.beeps(), 2);
  l.fail();
  l.sounds.preview(kept);
  assert.equal(l.beeps(), 3);
  // the file is gone: the system's default, without an error
  l.sounds.settle({ notifySounds: {} });
  assert.deepEqual(l.sounds.of('done'), { silent: false });
});

test('a pick that cannot be kept says why, and settling keeps what a kind still names', () => {
  const r = rig();
  assert.throws(() => r.sounds.keep('loud', r.picked), /Unknown/);
  assert.throws(() => r.sounds.keep('done', '/x.exe'), /format/);
  const folder = path.join(r.root, 'folder.wav');
  fs.mkdirSync(folder);
  assert.throws(() => r.sounds.keep('done', folder), /Choose a sound file/);
  const big = path.join(r.root, 'big.wav');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, MAX_SOUND_BYTES + 1);
  assert.throws(() => r.sounds.keep('done', big), /10 MB/);
  r.sounds.settle({});
  const kept = r.sounds.keep('done', r.picked);
  r.sounds.settle({ notifySounds: { done: kept } });
  assert.deepEqual(fs.readdirSync(r.dir), [kept.file]);
  r.sounds.settle(undefined);
  assert.deepEqual(fs.readdirSync(r.dir), []);
  fs.rmSync(r.dir, { recursive: true });
  fs.writeFileSync(r.dir, '');
  r.sounds.settle({});
});

test('elsewhere there are no system sounds, and unreadable ones are none', () => {
  const linux = rig('linux');
  assert.deepEqual(linux.sounds.system(), []);
  linux.prefs.notifySounds = { done: 'system:Ping' };
  assert.deepEqual(linux.sounds.of('done'), { silent: false });
  const mac = rig();
  fs.rmSync(mac.systemDir, { recursive: true });
  assert.deepEqual(mac.sounds.system(), []);
  const broken = createNotifySounds({
    dir: mac.dir,
    prefs: () => {
      throw new Error('unreadable');
    },
  });
  assert.deepEqual(broken.of('done'), { silent: false });
});

test('the player that ships with the OS is what runs, and no beep is wired by default', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.wav'), 'not a sound');
  const sounds = createNotifySounds({ dir, prefs: () => ({}), platform: 'linux' });
  sounds.preview({ file: 'a.wav', name: 'a' });
  sounds.preview('default');
  await new Promise((done) => setTimeout(done, 200));
});

function wired(platform = 'darwin') {
  const userData = tmp();
  const handlers = new Map<string, any>();
  const prefs: any = {};
  const patched: any[] = [];
  const published: any[] = [];
  const awake: boolean[] = [];
  const learnt: string[] = [];
  const picked = path.join(userData, 'x.wav');
  fs.writeFileSync(picked, 'sound');
  const answer: any = { canceled: false, filePaths: [picked] };
  const asked: number[] = [];
  let beeps = 0;
  const live: any = {
    sessions: { publish: (p: unknown) => published.push(p) },
    alwaysOn: { turnsChanged: (died: boolean) => awake.push(died) },
    chatProjects: { chatProject: async (id: string) => (learnt.push(id), '/code') },
    patchPrefs: (p: any) => (patched.push(p), Object.assign(prefs, p)),
  };
  const deps = {
    live,
    readState: () => ({ prefs }),
    app: { getPath: () => userData },
    dialog: { showOpenDialog: async (...args: unknown[]) => (asked.push(args.length), answer) },
    shell: { beep: () => void beeps++ },
    BrowserWindow: { fromWebContents: (sender: unknown) => sender },
  };
  const converted = { fail: false };
  const libraryDir = path.join(userData, 'library');
  const run = (_c: string, _a: string[], done: (e: unknown) => void) => done(converted.fail ? new Error('bad') : null);
  register({ handle: (c: string, f: any) => handlers.set(c, f) }, deps, { platform, libraryDir, run });
  const call = (c: string, ...args: unknown[]) => handlers.get(c)({ sender: args.shift() }, ...args);
  return { converted, live, deps, handlers, call, prefs, patched, published, awake, learnt, answer, asked, beeps: () => beeps, userData };
}

test('the turns that start are learnt and move the keep-awake hold', async () => {
  const w = wired();
  w.live.sessions.publish({ chatId: 'a', patch: { plan: true } });
  w.live.sessions.publish({ chatId: 'a', patch: { turn: 'running' } });
  w.live.sessions.publish({ chatId: 'a', patch: { turn: 'crashed' } });
  assert.deepEqual(w.awake, [false, true]);
  assert.deepEqual(w.learnt, ['a']);
  assert.equal(w.published.length, 3);
  w.live.alwaysOn = null;
  w.live.sessions.publish({ chatId: 'a', patch: { turn: 'idle' } });
  w.prefs.notifyMuted = { projects: [{ name: 'c', ids: [], folders: ['\n/code'] }] };
  await w.live.noticeMutes.learn('a');
  assert.equal(w.live.noticeMutes.isMuted('a', false), true);
  register({ handle: () => undefined }, { ...w.deps, live: {} });
});

test('picking a file saves it as that kind; a cancel changes nothing', async () => {
  const w = wired();
  assert.deepEqual(w.live.notifySounds.of('done'), { silent: false });
  assert.ok(Array.isArray(await w.call('notifySound:system', null)));
  await w.call('notifySound:play', null, 'default');
  assert.equal(w.beeps(), 1);
  assert.equal(await w.call('notifySound:pick', { id: 1 }, 'done'), true);
  assert.equal(w.patched[0].notifySounds.done.name, 'x.wav');
  w.live.notifySounds.settle(w.prefs);
  assert.equal(fs.readdirSync(path.join(w.userData, 'notify-sounds')).length, 1);
  w.answer.canceled = true;
  assert.equal(await w.call('notifySound:pick', null, 'needs'), false);
  Object.assign(w.answer, { canceled: false, filePaths: [] });
  assert.equal(await w.call('notifySound:pick', null, 'needs'), false);
  await assert.rejects(w.call('notifySound:pick', null, 'loud'), /Unknown/);
  // a file the Mac cannot convert is refused, and its copy is not kept
  Object.assign(w.answer, { canceled: false, filePaths: [path.join(w.userData, 'x.wav')] });
  w.converted.fail = true;
  await assert.rejects(w.call('notifySound:pick', null, 'needs'), /couldn’t be used/);
  assert.equal(fs.readdirSync(path.join(w.userData, 'notify-sounds')).length, 1);
  assert.deepEqual(w.asked, [2, 1, 1, 1]);
  assert.equal(w.patched.length, 1);
});
