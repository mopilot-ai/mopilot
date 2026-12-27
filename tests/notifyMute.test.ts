// Muted chats, projects and machines (shared/notifyMute.mjs, electron/app/noticeMutes.cjs) and what the Notifier then keeps quiet; the sound it asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { muteFolderKey, mutedBy, noticeMuted, projectMuted, withMutedEntry, withMutedProject } from '../shared/notifyMute.mjs';

const require = createRequire(import.meta.url);
const { Notifier, registerNotify } = require('../electron/platform/notify.cjs');
const { createNoticeMutes, forgetMute, savedProjects } = require('../electron/app/noticeMutes.cjs');
const { noticeHooks } = require('../electron/app/noticeHooks.cjs');
const { createPeerNotices } = require('../electron/app/peerNotices.cjs');

const project = { name: 'App', ids: ['p1'], folders: [muteFolderKey('/code/app')] };

test('a chat, a project and a machine are muted each in their own way', () => {
  assert.equal(mutedBy(undefined, { chatId: 'a' }), null);
  assert.equal(mutedBy({}, { chatId: '' }), null);
  assert.equal(mutedBy({ chats: { a: 'A' } }, { chatId: 'a' }), 'chat');
  const machines = { machines: { 'ssh:box': 'Box' } };
  assert.equal(mutedBy(machines, { chatId: 'a', machineId: 'ssh:box' }), 'machine');
  assert.equal(mutedBy(machines, { chatId: 'a', machineId: 'local' }), null);
  assert.equal(mutedBy(machines, { chatId: 'a' }), null);
  const muted = { projects: [project] };
  assert.equal(mutedBy(muted, { chatId: 'a', projectIds: ['p1'] }), 'project');
  assert.equal(mutedBy(muted, { chatId: 'a', folder: '/code/app/' }), 'project');
  assert.equal(mutedBy(muted, { chatId: 'a', folder: '/code/app/.claude/worktrees/x/src' }), 'project');
  assert.equal(mutedBy(muted, { chatId: 'a', folder: '/elsewhere/app', projectIds: [null] }), null);
  assert.equal(mutedBy(muted, { chatId: 'a', folder: '/code/app', machineId: 'ssh:box' }), null);
  assert.equal(mutedBy({ projects: [{ name: 'bare' } as any] }, { chatId: 'a' }), null);
  assert.equal(muteFolderKey(undefined as any, null), '\n');
});

test('an approval still goes unless approvals are muted too', () => {
  const muted = { chats: { a: 'A' } };
  assert.equal(noticeMuted(muted, { chatId: 'a' }, false), true);
  assert.equal(noticeMuted(muted, { chatId: 'a' }, true), false);
  assert.equal(noticeMuted({ ...muted, asks: true }, { chatId: 'a' }, true), true);
  assert.equal(noticeMuted(null, { chatId: 'a' }, false), false);
});

test('entries are added, replaced where they overlap, and removed', () => {
  const chats = withMutedEntry(undefined, 'chats', 'a', 'A');
  assert.deepEqual(chats, { chats: { a: 'A' } });
  assert.deepEqual(withMutedEntry(chats, 'chats', 'a', null), { chats: {} });
  const one = withMutedProject(undefined, project, true);
  const renamed = { name: 'Renamed', ids: ['p1'], folders: [] };
  assert.deepEqual(withMutedProject(one, renamed, true).projects, [renamed]);
  assert.deepEqual(withMutedProject(one, renamed, false).projects, []);
  assert.equal(projectMuted(one, { ids: [], folders: project.folders }), true);
  assert.equal(projectMuted(undefined, project), false);
  assert.equal(projectMuted(one, {} as any), false);
  assert.deepEqual(withMutedProject({ projects: [{ name: 'x' } as any] }, {} as any, true).projects?.length, 2);
});

function muteRig() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mutes-'));
  const metas: Record<string, any> = {};
  const hosts: Record<string, string> = {};
  const prefs: any = {};
  const folders: Record<string, string | null | Error> = {};
  const live: any = {
    chats: { records: { get: (id: string) => (metas[id] ? { meta: metas[id] } : undefined) } },
    hostOwnership: { get: (id: string) => ({ hostId: hosts[id] ?? 'local' }) },
  };
  const mutes = createNoticeMutes({
    live,
    prefs: () => prefs,
    projects: () => [{ id: 'p1', codexId: 'c1', roots: [{ path: '/code/app' }] }],
    chatProject: async (id: string) => {
      const f = folders[id];
      if (f instanceof Error) throw f;
      return f ?? null;
    },
  });
  live.noticeMutes = mutes;
  return { userData, metas, hosts, prefs, folders, live, mutes };
}

test("main finds a chat's project and machine when the notice is decided", async () => {
  const r = muteRig();
  assert.equal(r.mutes.isMuted('a', false), false);
  r.prefs.notifyMuted = { projects: [{ name: 'App', ids: ['c1'], folders: [] }] };
  assert.equal(r.mutes.isMuted('a', false), false);
  r.folders.a = '/code/app/sub';
  await r.mutes.learn('a');
  assert.equal(r.mutes.isMuted('a', false), true, 'its folder is inside a saved project');
  r.mutes.forget('a');
  assert.equal(r.mutes.isMuted('a', false), false);
  r.metas.a = { projectId: 'c1' };
  assert.equal(r.mutes.isMuted('a', false), true);
  // a worktree of MoPilot's is its project's
  r.metas.w = { worktreeOf: '/code/app' };
  assert.equal(r.mutes.isMuted('w', false), true);
  r.hosts.w = 'ssh:box';
  assert.equal(r.mutes.isMuted('w', false), false, "a machine's folder is not this Mac's project");
  assert.equal(r.mutes.placeOf('w', { machineId: 'ssh:other' }).machineId, 'ssh:other');
  r.folders.b = null;
  await r.mutes.learn('b');
  r.folders.c = new Error('gone');
  await r.mutes.learn('c');
  r.live.chats = undefined;
  r.live.hostOwnership = undefined;
  assert.deepEqual(r.mutes.placeOf('a'), { chatId: 'a', machineId: 'local', folder: null, projectIds: [undefined] });
  r.live.hostOwnership = {
    get: () => {
      throw new Error('unreadable');
    },
  };
  assert.equal(r.mutes.isMuted('a', false), false);
});

test("a deleted chat's mute goes with it", () => {
  const r = muteRig();
  const saved: any[] = [];
  r.live.patchPrefs = (p: any) => saved.push(p);
  const read = () => ({ prefs: { notifyMuted: { chats: { a: 'A', b: 'B' } } } });
  forgetMute(r.live, read, 'a');
  forgetMute(r.live, read, 'zz');
  forgetMute(r.live, () => null, 'a');
  assert.deepEqual(saved, [{ notifyMuted: { chats: { b: 'B' } } }]);
  forgetMute({}, read, 'a');
  forgetMute(
    r.live,
    () => {
      throw new Error('unreadable');
    },
    'a',
  );
  assert.deepEqual(savedProjects(r.userData)(), []);
});

test('the notifier keeps a muted chat quiet, asks for the tone of what it shows, and shows a regroup again without sound', () => {
  const shown: any[] = [];
  const muted = new Set(['m']);
  const n = new Notifier({
    getMode: () => 'always',
    isMuted: (id: string, needs: boolean) => muted.has(id) && !needs,
    show: (x: any) => (shown.push(x), { close: () => undefined }),
  });
  assert.equal(n.notify('turn', 'm', { title: 'done' }), null);
  assert.ok(n.notify('approval', 'm', { title: 'ask' }));
  n.notify('turn', 'a', { title: 'ok' });
  n.notify('turn', 'b', { title: 'bad', failed: true });
  n.notify('scheduled', 'c', { title: 'no', group: 'failed' });
  assert.deepEqual(
    shown.map((x) => x.tone),
    ['needs', 'done', 'failed', 'failed'],
  );
  n.notify('approval', 'd', { title: 'ask too' });
  n.retract('d');
  assert.equal(shown.at(-1).again, true);
});

test('the OS notification carries the chosen sound and plays a picked one once, never for a shown-again one', () => {
  const made: any[] = [];
  const played: string[] = [];
  let fail = false;
  class Notification {
    static isSupported = () => true;
    handlers: any = {};
    opts: any;
    constructor(opts: any) {
      this.opts = opts;
      made.push(this);
    }
    on(event: string, fn: any) {
      this.handlers[event] = fn;
    }
    show() {
      if (fail) this.handlers.failed({}, 'no');
    }
    close() {
      /* nothing */
    }
  }
  const sounds: Record<string, any> = {
    done: { silent: false, sound: 'Ping' },
    needs: { silent: true, play: () => void played.push('needs') },
  };
  const live: any = {};
  const hooks = noticeHooks(live);
  assert.equal(hooks.isMuted('a', false), false);
  assert.equal(hooks.soundOf('done'), undefined);
  live.notifySounds = { of: (k: string) => sounds[k] };
  live.noticeMutes = { isMuted: (id: string) => id === 'm' };
  const notifier = registerNotify(
    { handle: () => undefined },
    { Notification, getMode: () => 'always', isMuted: hooks.isMuted, soundOf: hooks.soundOf },
  );
  assert.equal(notifier.notify('turn', 'm', {}), null);
  notifier.notify('turn', 'a', {});
  assert.equal(made.at(-1).opts.sound, 'Ping');
  assert.equal(made.at(-1).opts.silent, false);
  notifier.notify('approval', 'b', {});
  notifier.notify('approval', 'c', {});
  assert.deepEqual(played, ['needs', 'needs']);
  notifier.retract('c');
  assert.equal(made.at(-1).opts.silent, true);
  assert.deepEqual(played, ['needs', 'needs']);
  fail = true;
  notifier.notify('approval', 'e', {});
  assert.deepEqual(played, ['needs', 'needs'], 'a notification that was not shown makes no sound');
  fail = false;
  notifier.notify('turn', 'f', { failed: true });
  assert.equal(made.at(-1).opts.silent, false);
});

test('what waited through quiet hours is not said for a chat muted meanwhile', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mutes-quiet-')), 'quiet.json');
  const muted = new Set<string>();
  const now = new Date();
  const clock = (d: number) => `${String((now.getHours() + d + 24) % 24).padStart(2, '0')}:00`;
  let quiet: any = { start: clock(-1), end: clock(2) };
  const said: any[] = [];
  const notifier = registerNotify(
    { handle: () => undefined },
    {
      Notification: { isSupported: () => false },
      getMode: () => 'always',
      getQuietHours: () => quiet,
      quietFile: file,
      isMuted: (id: string) => muted.has(id),
    },
  );
  notifier.onCatchUp = (held: any) => (said.push(held), true);
  notifier.notify('approval', 'a', {});
  muted.add('a');
  quiet = null;
  await notifier.quietChanged();
  assert.deepEqual(said, []);
});

test('a notice says where its chat is when this Mac cannot: a machine folder, a terminal folder, and it is remembered', () => {
  const r = muteRig();
  r.prefs.notifyMuted = { projects: [{ name: 'api', ids: [], folders: ['ssh:box\n/srv/api', '\n/code/app'] }] };
  const onBox = { machineId: 'ssh:box', folder: '/srv/api' };
  assert.equal(r.mutes.isMuted('m', false, onBox), true, "a machine's project, for a chat this Mac keeps no record of");
  assert.equal(r.mutes.isMuted('m', false), true, 'quiet hours ask again with less');
  assert.equal(r.mutes.isMuted('t', false, { folder: '/code/app' }), true, "a terminal chat's folder");
  r.mutes.forget('m');
  assert.equal(r.mutes.isMuted('m', false), false);
  r.mutes.isMuted('n', false, onBox);
  r.metas.n = {};
  assert.equal(r.mutes.placeOf('n').machineId, 'local', 'a chat taken in here is on this Mac now');
});

test('a held message from another chat is heard through a mute, as an approval is', () => {
  const shown: any[] = [];
  const asked: boolean[] = [];
  const notifier = new Notifier({
    show: (n: any) => (shown.push(n), { close: () => undefined }),
    getMode: () => 'needed',
    isMuted: (_id: string, needs: boolean) => (asked.push(needs), !needs),
  });
  const notices = createPeerNotices({
    broadcastAll: () => undefined,
    chatInView: () => false,
    chats: { records: new Map() },
    notifier: () => notifier,
    chatName: () => 'A',
  });
  notices.start({ messages: [] });
  const message = (id: string, delivery: string) => ({ id, delivery, sourceChatId: 'a', targetChatId: 'b', body: 'hi' });
  notices.publish({ messages: [message('1', 'held'), message('2', 'delivered')] });
  assert.deepEqual(asked, [true, false]);
  assert.deepEqual(
    shown.map((n) => [n.title, n.tone]),
    [['Message from A needs your approval', 'needs']],
  );
});
