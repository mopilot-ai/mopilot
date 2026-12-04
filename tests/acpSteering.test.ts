// The ACP steering callbacks createChatSessions gives AcpTurns: the chat harness's quirk and the host's steer request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { acpSteering } = require('../electron/app/acpSteering.cjs');

test('the steering callbacks read the chat harness quirk and call the host', async () => {
  const asked: string[] = [];
  const sent: any[] = [];
  const steering = acpSteering(
    { describe: (id: string) => (asked.push(id), id === 'opencode' ? { steering: true } : null) },
    {
      steer: async (key: string, blocks: any[], user: any) => {
        sent.push([key, blocks, user]);
        return { outcome: 'injected' };
      },
    },
  );
  assert.equal(steering.steers('acp:opencode:c'), true);
  assert.equal(steering.steers('acp:kimi:c'), false);
  assert.equal(steering.steers(undefined), false, 'a kind this build does not know has no extension');
  assert.deepEqual(asked, ['opencode', 'kimi', undefined]);
  const blocks = [{ type: 'text', text: 'also' }];
  const user = { id: 'u', clientId: 'c', content: blocks };
  assert.deepEqual(await steering.steerTo('k', blocks, user), { outcome: 'injected' });
  assert.deepEqual(sent, [['k', blocks, user]]);
});
