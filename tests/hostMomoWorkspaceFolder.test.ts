// MoMo's chats run in the workspace the Host pins inside its own data folder (host/src/momoChats.mjs): the folder check of `chat.send` (#5614, R2b of #5576) refuses the Host's own folders to a client, so it lets that one folder through for MoMo's chats only. Without this every message to MoMo's home was refused "outside what this host shares" (found by tests/e2e/momo-home-real.spec.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createProtocol } from '../host/src/protocol.mjs';
// @ts-ignore
import { createEpochStore } from '../host/src/epochs.mjs';
// @ts-ignore
import { createLedger } from '../host/src/ledger.mjs';
// @ts-ignore
import { createGuard } from '../host/src/guard.mjs';
// @ts-ignore
import { createChatEffects } from '../host/src/chatEffects.mjs';
// @ts-ignore
import { createHostFs } from '../host/src/hostFs.mjs';
// @ts-ignore
import { helloParams } from '../shared/host/schema.mjs';

const quiet = { report: () => undefined };
const MOMO_CHAT = 'claude:019e0000-0000-7000-8000-00000000aaaa';
const OTHER_CHAT = 'claude:019e0000-0000-7000-8000-00000000bbbb';

function setup(t: { after: (fn: () => void) => void }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-momo-workspace-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const data = path.join(dir, 'data');
  const workspace = path.join(data, 'momo', 'workspace');
  fs.mkdirSync(workspace, { recursive: true });
  const host: any = new EventEmitter();
  host.cancel = () => undefined;
  const sends: any[] = [];
  const runtime: any = { host, send: async (p: any) => (sends.push(p), { turnId: `t${sends.length}` }), folderOf: async () => null };
  const epochs = createEpochStore(path.join(dir, 'e.json'), quiet);
  const guard = createGuard({ epochs, ledger: createLedger(path.join(dir, 'l'), quiet) });
  const hostFs = createHostFs({ roots: [dir], denied: [data] });
  // the part of MoMo's home the folder check reads: which chats are MoMo's and the workspace the Host pins
  const momo = { chats: { isMomoChat: (id: string) => id === MOMO_CHAT, workspace }, granted: () => false, stamp: () => null };
  const protocol = createProtocol({
    runtime,
    epochs,
    guard,
    hostFs,
    momo,
    status: () => ({ running: true }),
    existingFolder: (folder: string) => hostFs.existingDirectory(folder),
  });
  const conn = protocol.connection(() => undefined);
  const ready = conn.call('host.hello', helloParams());
  const call = async (method: string, params: object) => (await ready, conn.call(method, params));
  return { data, workspace, sends, call };
}

const send = (chatId: string, cwd: string, n: number) => ({ chatId, epoch: 1, text: 'hi', cwd, key: `key-${String(n).padStart(8, '0')}` });

test('a message to a MoMo chat runs in the workspace the Host pins, inside its own data folder', async (t) => {
  const w = setup(t);
  await w.call('chat.send', send(MOMO_CHAT, w.workspace, 1));
  assert.equal(w.sends.length, 1);
  assert.equal(w.sends[0].cwd, w.workspace);
});

test('the exception is that folder for MoMo’s chats only: another chat in it, or a MoMo chat elsewhere in the data folder, is refused', async (t) => {
  const w = setup(t);
  await assert.rejects(w.call('chat.send', send(OTHER_CHAT, w.workspace, 2)), { code: 'outside_roots' });
  await assert.rejects(w.call('chat.send', send(MOMO_CHAT, w.data, 3)), { code: 'outside_roots' });
  assert.deepEqual(w.sends, []);
});

test('effects built without a Host-pinned folder (an older wiring) check every folder a message names', async () => {
  const checked: string[] = [];
  const sends: any[] = [];
  const effects: any = createChatEffects({
    check: () => {},
    faults: { clear: () => {} },
    runtime: { send: async (m: any) => (sends.push(m), { turnId: 'turn' }), folderOf: async () => null },
    finish: () => {},
    endedTurns: new Set(),
    approvals: { resume: () => null },
    existingFolder: async (folder: string) => (checked.push(folder), folder),
  } as any);
  await effects['chat.send']({ chatId: MOMO_CHAT, epoch: 1, key: 'key-00000009', text: 'hi', cwd: '/pinned/workspace' });
  assert.deepEqual(checked, ['/pinned/workspace']);
  assert.equal(sends.length, 1);
});
