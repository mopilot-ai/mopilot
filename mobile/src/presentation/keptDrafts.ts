// What a person typed and has not sent, kept sealed on the phone so it outlives iOS ending the app: written while they type, taken off the moment it is sent or emptied, read back once at start.
import { fromHex, toHex } from '../../../shared/remote/envelope.mjs';
import type { ChatCrypto } from './chatCache';

/** The most drafts kept; the ones written longest ago go first. */
export const KEPT_DRAFTS = 60;
/** A longer draft is not kept at all: a cut one would be the wrong words. */
export const DRAFT_MAX_CHARS = 200_000;
/** Drafts nobody touched for this long are dropped when the app starts. */
export const DRAFT_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;
/** While a person types, a draft is written at most this often. */
export const WRITE_EVERY_MS = 500;

/** What the draft store needs of the device. */
export type DraftKeeper = {
  /** Every draft kept, by its key. */
  load(): Promise<Map<string, string>>;
  /** The draft holds this text now ('' for none). */
  changed(key: string, text: string): void;
  /** These drafts go for good. */
  drop(gone: (key: string) => boolean): Promise<void>;
};

/** Where the sealed drafts are kept on the device: `rows` and `keys` give the one written longest ago first. */
export type DraftRows = {
  rows(): Promise<{ key: string; value: string }[]>;
  keys(): Promise<string[]>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
// bound to the draft it is (the account, computer and chat), so a sealed row moved to another key does not open
const aad = (key: string) => `draft:${key}`;

export function createKeptDrafts({ store, crypto }: { store: DraftRows; crypto: ChatCrypto }): DraftKeeper & { flush(): Promise<void> } {
  /** The newest text of the drafts the device does not have yet. */
  const waiting = new Map<string, string>();
  let pause: ReturnType<typeof setTimeout> | null = null;
  // one thing at a time: a draft's writes never overtake each other, and none falls between the rows that go and the key that goes with them
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    const turn = last.then(job);
    last = turn.catch(() => undefined);
    return turn;
  };

  async function put(key: string, text: string) {
    if (!text.trim() || text.length > DRAFT_MAX_CHARS) return store.remove(key);
    const secret = await crypto.key();
    const nonce = crypto.randomBytes(24);
    const box = crypto.seal(secret, nonce, encoder.encode(text), aad(key));
    await store.write(key, JSON.stringify({ nonce: toHex(nonce), box: toHex(box) }));
    const keys = await store.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - KEPT_DRAFTS))) await store.remove(old);
  }

  function write(): Promise<void> {
    if (pause) clearTimeout(pause);
    pause = null;
    return inTurn(async () => {
      const refused = new Map<string, string>();
      for (let next = waiting.entries().next().value; next; next = waiting.entries().next().value) {
        const [key, text] = next;
        waiting.delete(key);
        refused.delete(key);
        await put(key, text).catch(() => refused.set(key, text));
      }
      // a device that would not take it is asked again with the next change, or as the app is left
      for (const [key, text] of refused) waiting.set(key, text);
    });
  }

  function open(secret: Uint8Array, key: string, raw: string): string | null {
    try {
      const saved = JSON.parse(raw) as { nonce: string; box: string };
      const plain = crypto.open(secret, fromHex(saved.nonce), fromHex(saved.box), aad(key));
      return plain && decoder.decode(plain);
    } catch {
      return null;
    }
  }

  return {
    load: () =>
      inTurn(async () => {
        const found = new Map<string, string>();
        const rows = await store.rows();
        if (!rows.length) return found;
        // fails while the phone is locked: nothing is read then, and nothing is taken for damaged
        const secret = await crypto.key();
        for (const { key, value } of rows) {
          const text = open(secret, key, value);
          if (text) found.set(key, text);
          else await store.remove(key);
        }
        return found;
      }),
    changed(key, text) {
      waiting.set(key, text);
      // a message that was sent must not come back as a draft: off the device now, not after the pause
      if (!text) void write();
      else pause ??= setTimeout(() => void write(), WRITE_EVERY_MS);
    },
    /** The app is being left: iOS may end it any time from now on. */
    flush: write,
    drop: (gone) =>
      inTurn(async () => {
        const keys = await store.keys();
        for (const key of keys) if (gone(key)) await store.remove(key);
        // none is left: the key they were sealed with goes too, and with it any copy the file system still has of them
        if (keys.every(gone)) await crypto.forget?.();
      }),
  };
}
