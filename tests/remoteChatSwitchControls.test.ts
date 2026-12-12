// chat.switch answers with the chat's controls so the phone skips its read-back (#6332), and still answers a plain `switched` where the controls cannot be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const methods = require('../electron/remote/methods/chat.cjs');

const svc = (ops: Record<string, unknown>) => ({ ops }) as never;

test('the move is made, then the controls the chat has now ride on the answer', async () => {
  const order: string[] = [];
  const answer = await methods['chat.switch'](
    svc({
      switchHarness: async (p: { harness: string }) => void order.push(`switch:${p.harness}`),
      options: async (p: { chatId: string }) => (order.push(`options:${p.chatId}`), { harnessId: 'codex', switching: true }),
    }),
    {},
    { chatId: 'c1', harness: 'codex' },
  );
  assert.deepEqual(order, ['switch:codex', 'options:c1']);
  assert.deepEqual(answer, { switched: true, controls: { harnessId: 'codex', switching: true } });
});

test('a refused move stays refused and reads no controls', async () => {
  let read = false;
  await assert.rejects(
    methods['chat.switch'](
      svc({
        switchHarness: async () => {
          throw new Error('Codex is away');
        },
        options: async () => ((read = true), {}),
      }),
      {},
      { chatId: 'c1', harness: 'codex' },
    ),
    /Codex is away/,
  );
  assert.equal(read, false);
});

test('controls that cannot be read leave the plain answer, as an older Mac sends it', async () => {
  const failing = await methods['chat.switch'](
    svc({
      switchHarness: async () => {},
      options: async () => {
        throw new Error('no menus');
      },
    }),
    {},
    { chatId: 'c1', harness: 'codex' },
  );
  assert.deepEqual(failing, { switched: true });
  const missing = await methods['chat.switch'](svc({ switchHarness: async () => {} }), {}, { chatId: 'c1', harness: 'codex' });
  assert.deepEqual(missing, { switched: true });
});
