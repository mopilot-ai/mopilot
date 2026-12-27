// A moved chat that later runs on another machine or comes back from one (Run on): the folder it works in then is where its row, its commands and its fork are, not the one it was moved to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TO, world } from './support/chat-move-world.ts';
import { installNativeStub } from './support/ports/native.ts';

installNativeStub({});
const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { leftBehind } = require('../electron/session/chatMove.cjs');
const { OwnershipStore } = require('../electron/host/ownership.cjs');
const { useStore } = await import('../src/store/core.ts');
const { mapsFromSnapshot } = await import('../src/lib/chatMeta.ts');
await import('../src/store/movedChatRows.ts');

function app(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-run-on-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const w = world(t);
  const handlers: Record<string, any> = {};
  register(
    { handle: (name: string, fn: any) => (handlers[name] = fn), on() {} } as any,
    {
      live: {
        controller: { remote: {}, state: { get: () => w.session }, drain() {} },
        switchRunner: w.runner,
        chats: w.chats,
        codex: { fork: async () => ({ thread: { id: 'copied' } }), request: async () => ({ goal: null }) },
      },
      claude: { scheduled: () => false, chatMoved() {} },
    } as any,
  );
  const owners = new OwnershipStore(path.join(dir, 'host-ownership.json'));
  let epoch = 0;
  // the write a continue ends with (electron/host/continue.cjs record)
  const runOn = (hostId: string, folder: string | null) => owners.set('chat', { hostId, ownerHostId: hostId, epoch: ++epoch, folder });
  /** The chat's row once the window has main's record and the continue's own folder on it (ComposerModeChips.tsx). */
  const row = (cwd: string) => {
    const { chatMoved } = mapsFromSnapshot({ chats: { chat: w.chats.get('chat') }, newer: [] });
    useStore.setState({ chatMoved: chatMoved ?? {}, threads: { chat: { id: 'chat', cwd } as any } });
    return useStore.getState().threads.chat.cwd;
  };
  return { ...w, runOn, row, move: () => handlers['chats:move']({}, 'chat', TO), preview: () => handlers['chats:movePreview']({}, 'chat') };
}

test('the row and the folder a fork takes follow a moved chat to a machine and back', async (t) => {
  const a = app(t);
  assert.deepEqual(await a.move(), { ok: true });
  assert.equal(a.row('/work/alpha'), TO.cwd);

  a.runOn('studio', '/srv/repo');
  assert.equal(a.row('/srv/repo'), '/srv/repo');
  assert.deepEqual(a.log.at(-1), ['changed'], 'every window is told');
  a.runOn('local', '/work/gamma');
  assert.equal(a.row('/work/gamma'), '/work/gamma');

  const record = a.record();
  const { movedTo } = record.meta;
  assert.equal(movedTo.cwd, '/work/gamma');
  // each earlier turn keeps the folder it ran in, and the session of the project it left is not resumed by a switch back
  assert.deepEqual(
    movedTo.ran.map((r: any) => r.cwd),
    ['/work/alpha', TO.cwd, '/srv/repo'],
  );
  assert.equal(leftBehind(record, record.segments.at(-1)), true);

  // a machine that took the chat without saying where leaves the last folder known
  a.runOn('other', null);
  assert.equal(a.record().meta.movedTo.cwd, '/work/gamma');
});

test('a chat that never moved keeps no folder of its own when it runs on a machine', async (t) => {
  const a = app(t);
  a.runOn('studio', '/srv/repo');
  assert.equal(a.record().meta.movedTo, null);
  assert.equal(a.row('/srv/repo'), '/srv/repo');
});

test('a chat that came back and has had no message here yet does not move: that message starts it in the folder picked for it', async (t) => {
  const a = app(t);
  a.runner.pendingContinue = () => ({ harness: 'codex', continue: { cwd: '/work/gamma' } });
  assert.equal(a.preview().blocked, 'Send a message first: the chat has just come back to this computer');
  assert.equal((await a.move()).ok, false);
});
