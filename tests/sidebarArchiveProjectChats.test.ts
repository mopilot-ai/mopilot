// A project's "Archive chats" asks once, archives each, and says how far it got when one can't be archived.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mockSource } from './support/stubs.ts';

const said: string[] = [];
let failOn = '';
let cancelOn = '';
const archived: string[] = [];
mockSource('src/store/actions.ts', {
  archiveThread: async (id: string) => {
    if (id === failOn) throw new Error('disk full');
    if (id === cancelOn) return false;
    archived.push(id);
  },
});
mockSource('src/store/core.ts', {
  toast: (text: string) => said.push(text),
  toastFailure: (prefix: string) => (error: Error) => said.push(`${prefix}: ${error.message}`),
});
const { archiveChats } = await import('../src/components/sidebar/archiveChats.ts');
const confirm = mock.fn((_q: string) => true);
(globalThis as any).confirm = confirm;

const run = async (ids: string[], fail = '') => {
  said.length = 0;
  archived.length = 0;
  failOn = fail;
  await archiveChats(
    'Proj',
    ids.map((id) => ({ id })),
  );
};

test('one chat and several are asked for and reported in words', async () => {
  await run(['a']);
  assert.equal(confirm.mock.calls.at(-1)!.arguments[0], 'Archive 1 chat in Proj?');
  assert.deepEqual(said, ['Archived 1 chat']);
  await run(['a', 'b']);
  assert.equal(confirm.mock.calls.at(-1)!.arguments[0], 'Archive all 2 chats in Proj?');
  assert.deepEqual(said, ['Archived 2 chats']);
});

test('a failure says how far it got and why', async () => {
  await run(['a', 'b', 'c'], 'c');
  assert.deepEqual(said, ['Archived 2 chats, then stopped: disk full']);
  await run(['a', 'b'], 'b');
  assert.deepEqual(said, ['Archived 1 chat, then stopped: disk full']);
  await run(['a'], 'a');
  assert.deepEqual(said, ["Couldn't archive the chats: disk full"]);
});

test('a refused question archives nothing', async () => {
  confirm.mock.mockImplementationOnce(() => false);
  await run(['a']);
  assert.deepEqual([archived, said], [[], []]);
});

test('a cancelled family question archives nothing more and counts nothing it did not', async () => {
  cancelOn = 'a';
  await run(['a', 'b']);
  assert.deepEqual([archived, said], [[], []]);
  cancelOn = 'b';
  await run(['a', 'b', 'c']);
  assert.deepEqual([archived, said], [['a'], ['Archived 1 chat']]);
  cancelOn = '';
});
