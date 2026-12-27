// What main gives the side panel, paired phones, the command line and messages between chats to ask whether another program is on a chat's turn (electron/app/sessions.cjs, #6607).
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadMain, unloadMain } from './support/electron-main-harness.ts';
after(() => unloadMain());

const require = createRequire(import.meta.url);

test('a message no window sends is checked against the chat’s own transcript, read when it is sent', async (t) => {
  const given: Record<string, any> = {};
  const keep = (file: string, name: string) => {
    const real = require(file);
    const made = mock.module(file, { exports: { ...real, [name]: (o: any) => ((given[name] = o), real[name](o)) } });
    t.after(() => made.restore());
  };
  keep('../electron/app/chromePanel.cjs', 'createChromePanel');
  keep('../electron/session/peerGate.cjs', 'createPeerGate');
  const h = await loadMain();
  await h.ready();
  Object.assign(h.one('ChatController'), {
    ref: (id: string) => ({ kind: 'claude', id: id.slice('claude:'.length), key: id }),
    chatOf: (key: string) => key,
  });
  const asked: any[] = [];
  let running = true;
  h.one('ExternalWrites').reconcile = async (chatId: string, file: string, _running: unknown, source: object) => {
    asked.push([chatId, file, source]);
    return running;
  };
  for (const ask of [given.createChromePanel.live.runsElsewhere, given.createPeerGate.elsewhere]) {
    running = true;
    assert.equal(await ask('claude:s1'), true);
    running = false;
    assert.equal(await ask('claude:s1'), false);
  }
  assert.deepEqual(asked, Array(4).fill(['claude:s1', '/transcripts/s1.jsonl', { kind: 'claude', key: 'claude:s1' }]));
});
