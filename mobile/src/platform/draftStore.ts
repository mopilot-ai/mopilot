// Device storage for what a person typed and has not sent: a SQLite table of ciphertext and a Keychain/Keystore key that never leaves the phone, written once more as the app is left.
import { createKeptDrafts, DRAFT_MAX_AGE_MS, type DraftKeeper } from '../presentation/keptDrafts';
import { nextActive, onLeaving } from './lifecycle';
import { sealedCrypto } from './sealedCrypto';
import { openDatabase } from './sqliteOpen';

export async function openKeptDrafts(): Promise<DraftKeeper> {
  const db = await openDatabase('mobile-remote-chats.db');
  await db.execAsync('CREATE TABLE IF NOT EXISTS chat_drafts (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)');
  await db.runAsync('DELETE FROM chat_drafts WHERE at < ?', Date.now() - DRAFT_MAX_AGE_MS);
  const kept = createKeptDrafts({
    store: {
      rows: () => db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM chat_drafts ORDER BY at ASC'),
      write: async (key, value) => {
        await db.runAsync('INSERT OR REPLACE INTO chat_drafts (key, value, at) VALUES (?, ?, ?)', key, value, Date.now());
      },
      remove: async (key) => {
        await db.runAsync('DELETE FROM chat_drafts WHERE key = ?', key);
      },
      keys: async () => (await db.getAllAsync<{ key: string }>('SELECT key FROM chat_drafts ORDER BY at ASC')).map((r) => r.key),
    },
    crypto: sealedCrypto('mobile-remote-drafts-key'),
  });
  onLeaving(() => void kept.flush());
  return {
    ...kept,
    async load() {
      // the key cannot be read while the phone is locked (the app started behind the lock screen for a notification): asked again each time the app comes to the front
      for (;;) {
        try {
          return await kept.load();
        } catch {
          await nextActive();
        }
      }
    },
  };
}
