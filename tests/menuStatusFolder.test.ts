// The menu bar's inline Allow against the chat's folder (electron/app/menuStatus.cjs): a command naming a file is offered once the folder is read, and judged again at the click.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useFakeClock } from './support/ports/clock.ts';
import { NOW, approval, chat, flush, status, world } from './support/menuStatusKit.ts';

function chatFolder(tc: { after(fn: () => void): void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-folder-'));
  tc.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'notes.txt'), 'hi');
  return root;
}
const waiting = (command: string, id?: string) => ({ c: chat({ title: 'C', turn: 'awaitingUser', approvals: [approval(command, id)] }) });
const row = (s: any) => s.items()[1];

test('a command naming a file is offered once the folder is read, one read for each card', async (tc) => {
  useFakeClock(tc, NOW);
  const root = chatFolder(tc);
  const w = world(waiting('cat notes.txt'));
  const read: string[] = [];
  const { s, redraws } = status(w, { cwdOf: async (id: string) => (read.push(id), root) });
  s.watch(true);
  assert.equal(row(s).submenu, undefined, 'held until the folder is known');
  redraws.length = 0;
  await flush();
  assert.ok(redraws.length >= 1);
  assert.equal(row(s).submenu[0].label, 'cat notes.txt');
  row(s);
  assert.deepEqual(read, ['c']);
  w.chats.c.approvals = [approval('cat notes.txt', 'cperm-2')];
  row(s);
  await flush();
  assert.deepEqual(read, ['c', 'c']);
  s.close();
});

test('Allow is judged again at the click: a file that became a link out of the folder opens the chat; Deny still answers', async (tc) => {
  useFakeClock(tc, NOW);
  const root = chatFolder(tc);
  const w = world(waiting('cat notes.txt'));
  const { s, commands } = status(w, { cwdOf: async () => root });
  s.watch(true);
  row(s);
  await flush();
  const [, , allow, deny] = row(s).submenu;
  allow.click();
  await flush();
  await flush();
  assert.equal(w.calls.filter((c) => c[0] === 'answer').length, 1);
  fs.rmSync(path.join(root, 'notes.txt'));
  fs.symlinkSync('/etc/hosts', path.join(root, 'notes.txt'));
  allow.click();
  await flush();
  await flush();
  assert.equal(w.calls.filter((c) => c[0] === 'answer').length, 1);
  assert.deepEqual(commands, [['open-chat', 'c']]);
  deny.click();
  await flush();
  assert.deepEqual(
    w.calls.filter((c) => c[0] === 'answer').map((c) => c[1].choice),
    ['once', 'deny'],
  );
  // answered elsewhere while the folder was read: nothing is sent
  w.chats.c.approvals = [];
  allow.click();
  await flush();
  await flush();
  assert.equal(w.calls.filter((c) => c[0] === 'answer').length, 2);
  assert.equal(commands.length, 2);
  s.close();
});

test("the folder comes from the panel's lookup; one that cannot be read is reported and holds the command", async (tc) => {
  useFakeClock(tc, NOW);
  const w = world(waiting('cat notes.txt'));
  w.ops.cwdOf = async () => Promise.reject(new Error('unreadable'));
  const warned = mock.method(console, 'debug', () => undefined);
  const { s } = status(w, { cwdOf: undefined });
  s.watch(true);
  row(s);
  await flush();
  assert.equal(row(s).submenu, undefined);
  assert.equal(warned.mock.callCount(), 1);
  warned.mock.restore();
  s.close();
});
