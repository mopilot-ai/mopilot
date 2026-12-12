// A paired phone's snapshot of a chat that stopped on a usage limit says when the limit resets (electron/app/chromePanel.cjs items; #4205).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { setup } from './support/controller/fixture.ts';

const require = createRequire(import.meta.url);
const { createChromePanel, projectsFileOf } = require('../electron/app/chromePanel.cjs');

const reset = Math.floor(Date.now() / 1000) + 3600;
const rejected = (resetsAt: number | null) => ({
  key: 'th-1',
  kind: 'message',
  msg: {
    type: 'rate_limit_event',
    rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', utilization: 1, ...(resetsAt ? { resetsAt } : {}) },
  },
});

function wired(t: any) {
  const h = setup();
  t.after(() => fs.rmSync(h.chats.dir, { recursive: true, force: true }));
  h.chats.records.set('th-1', { id: 'th-1', segments: [{ kind: 'claude', nativeId: 'th-1' }], meta: {} } as any);
  const live: any = { chats: h.chats, controller: h.c, peerRuntime: { readHistory: async () => ({ turns: [] }) } };
  const panel = createChromePanel({
    live,
    sources: {},
    home: h.chats.dir,
    projectsFile: projectsFileOf(h.chats.dir),
    prefs: () => ({}),
    usable: async () => true,
    starter: {},
    send: async () => {},
    open: () => {},
  });
  return { h, items: () => panel.service.ops.items('th-1', 0) };
}

test('the snapshot carries the reset of the limit the chat stopped on, and nothing for a chat that did not', async (t) => {
  const { h, items } = wired(t);
  assert.equal((await items()).limit, undefined);
  h.c.send('th-1', { text: 'go' }, 1);
  h.c.onClaudeEvent(rejected(reset));
  h.c.onLimit('th-1');
  h.c.end('th-1', { outcome: 'failed' });
  const { limit } = await items();
  assert.deepEqual([limit.window, limit.resetsAt > Date.now()], ['7d', true]);
  await h.c.send('th-1', { text: 'again' }, 2);
  assert.equal((await items()).limit, undefined, 'sending again clears it');
});

test('a limit that names no reset adds nothing', async (t) => {
  const { h, items } = wired(t);
  h.c.send('th-1', { text: 'go' }, 1);
  h.c.onClaudeEvent(rejected(null));
  h.c.onLimit('th-1');
  h.c.end('th-1', { outcome: 'failed' });
  assert.equal((await items()).limit, undefined);
});
