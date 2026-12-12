// Device storage for the files of waiting messages: a SQLite table of ciphertext under a Keychain key that never leaves the phone. Only a build that says so keeps any.
import { createKeptFiles } from '../keptFiles';
import { upload } from '../remote/upload';
import { sealedCrypto } from './sealedCrypto';
import { openDatabase } from './sqliteOpen';

export const keepFilesOn = (): boolean => process.env.EXPO_PUBLIC_MOPILOT_KEEP_FILES === '1';

export function createProductionKeptFiles() {
  let opened: ReturnType<typeof openDatabase> | null = null;
  const table = () => {
    opened ??= openDatabase('mobile-remote-chats.db')
      .then(async (db) => {
        await db.execAsync('CREATE TABLE IF NOT EXISTS kept_files (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        return db;
      })
      .catch((error) => {
        opened = null;
        throw error;
      });
    return opened;
  };
  return createKeptFiles({
    upload: (request, file) => upload(request, file, () => undefined, new AbortController().signal),
    store: {
      read: async (key) =>
        (await (await table()).getFirstAsync<{ value: string }>('SELECT value FROM kept_files WHERE key = ?', key))?.value ?? null,
      write: async (key, value) => {
        await (await table()).runAsync('INSERT OR REPLACE INTO kept_files (key, value) VALUES (?, ?)', key, value);
      },
      remove: async (key) => {
        await (await table()).runAsync('DELETE FROM kept_files WHERE key = ?', key);
      },
      keys: async () => (await (await table()).getAllAsync<{ key: string }>('SELECT key FROM kept_files')).map((r) => r.key),
    },
    crypto: sealedCrypto('mobile-remote-kept-files-key'),
  });
}
