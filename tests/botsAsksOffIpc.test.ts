// With requests from outside off (molly.asks and molly.slack), the app's own wiring in the Molly IPC module, with the real flag function, reads no GitHub, Linear, Slack or webhook source and runs no event automation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { world } from './support/molly-ipc-world.ts';

const require = createRequire(import.meta.url);
const { isEnabled } = require('../electron/platform/flags.cjs');

test('with molly.asks and molly.slack off, the real wiring polls, reads and pushes nothing', async () => {
  assert.equal(isEnabled('molly.asks'), false, 'the real flag function says off');
  assert.equal(isEnabled('molly.slack'), false);
  const reads: string[] = [];
  const source = (name: string) => ({
    read: async () => (reads.push(name), { events: [], notices: [], cursor: {} }),
    done: async () => void reads.push(`${name}:done`),
    reply: async () => void reads.push(`${name}:reply`),
  });
  // no `flags` option: the module's own flag function (platform/flags.cjs) decides
  const w = world({ sources: { github: source('github'), linear: source('linear'), slack: source('slack'), webhook: source('webhook') } });
  const bot: any = ((await w.handlers.get('molly:state')!()).value as any).bots[0];
  await w.handlers.get('molly:settings')!(bot.id, {
    asks: { mode: 'on', github: ['alice'] },
    events: [{ id: 'e', source: 'github', event: 'mention', prompt: 'look' }],
  });
  await w.live.mollyAsks.poll();
  assert.equal(
    await w.live.mollyAsks.push('slack', { botId: bot.id, text: 'hi', actor: 'U1', threadKey: 't', externalId: 'x', replyTo: {} }),
    null,
  );
  assert.deepEqual(reads, [], 'no source was read, drained or replied to');
  assert.equal(w.store.asks.list(bot.id).length, 0);
  assert.equal(w.sent.length, 0, 'no event automation woke the bot');
  w.stop();
  fs.rmSync(w.dir, { recursive: true, force: true });
});
