// A deleted chat's queued messages and unsent draft, kept for after a restart, go with it (electron/app/ipc/chats.cjs → session/queueJournal.cjs, platform/composerDrafts.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatsStore } from '../electron/platform/chats.cjs';
import { nativeKey } from '../electron/session/chatDeletion.cjs';
import { register } from '../electron/app/ipc/chats.cjs';

const seg = { kind: 'codex', nativeId: 'root' };

test('deleting a chat clears its saved queue and its saved draft', async () => {
  const id = nativeKey(seg);
  const store: any = Object.assign(Object.create(ChatsStore.prototype), {
    records: new Map([[id, { id, segments: [seg], meta: { archived: 1 }, schemaVersion: 2 }]]),
    archiveEpochs: new Map([[id, 0]]),
    newer: new Set(),
    unreadable: new Set(),
    now: () => 1,
    fallback: true,
    mirror: () => {},
    onChange: () => {},
    isDeleted: () => false,
    admitCommit: () => true,
  });
  const cleared: string[][] = [];
  const handlers = new Map<string, (...a: any[]) => any>();
  register(
    { handle: (name: string, fn: (...a: any[]) => any) => handlers.set(name, fn) } as any,
    {
      live: {
        chats: store,
        codex: { threadDelete: () => {}, cwdOf: () => undefined, folderOf: async () => undefined },
        queueJournal: { delete: (chatId: string) => cleared.push(['queue', chatId]) },
        composerDrafts: { delete: (chatId: string) => cleared.push(['draft', chatId]) },
      },
      claude: {},
      registerChats: () => ({ patchPrefs: () => true }),
      broadcastAll: () => {},
      STATE_FILE: () => '',
      readState: () => {},
    } as any,
  );
  await handlers.get('chats:delete')!({}, id);
  assert.deepEqual(cleared, [
    ['queue', id],
    ['draft', id],
  ]);
});
