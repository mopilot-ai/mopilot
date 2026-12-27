// A gate that is closed only because nobody is signed in is told apart from one that is off, wherever the window asks for it: else the page drops the way in without a word (#6588).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/remoteSettings.cjs');
const { entryOf } = await import('../src/lib/phoneEntry.ts');
const root = path.join(import.meta.dirname, '..');

/** What the window reads for one kind of closed (or open) gate. */
function read(o: { switchedOn: boolean; service?: boolean; signedIn?: boolean }) {
  const handles = new Map<string, any>();
  const listeners = new Map<string, any>();
  const ipc = { handle: (c: string, f: any) => handles.set(c, f), on: (c: string, f: any) => listeners.set(c, f) };
  const mopilot = {
    creds: o.signedIn ? { user: { id: 'u' }, deviceId: 'd' } : null,
    status: () => (o.service === false ? { unavailable: true } : {}),
  };
  register(ipc, { live: { mopilot, remoteConsent: { enabled: () => false } }, allowed: () => false, switchedOn: () => o.switchedOn });
  const sender: any = new (require('node:events').EventEmitter)();
  sender.mainFrame = {};
  sender.isDestroyed = () => false;
  const event: any = { sender, senderFrame: sender.mainFrame };
  listeners.get('remoteSettings:document')(event);
  return handles.get('remoteSettings:state')(event, event.returnValue);
}

test('signed out keeps an entry and says it is signed out; off, no service and a gate not open yet have none', () => {
  const signedOut = read({ switchedOn: true });
  assert.deepEqual([signedOut.visible, signedOut.signedIn, signedOut.account, signedOut.devices], [true, false, null, []]);
  assert.deepEqual(entryOf(signedOut), { available: true, signedIn: false, paired: 0 });
  for (const closed of [{ switchedOn: false }, { switchedOn: true, service: false }, { switchedOn: true, signedIn: true }])
    assert.deepEqual(read(closed), { visible: false }, JSON.stringify(closed));
});

const sources = (dir: string): string[] =>
  fs.readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(c|m)?[jt]sx?$/.test(f));

test('every IPC answer of “not visible” has a signed-out answer beside it', () => {
  const bare = sources('electron/app/ipc').filter((file) => {
    const text = fs.readFileSync(path.join(root, 'electron/app/ipc', file), 'utf8');
    return /visible: false/.test(text) && !/signedIn: false/.test(text);
  });
  assert.deepEqual(bare, []);
});
