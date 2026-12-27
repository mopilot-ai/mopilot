// The files of a message waiting on this phone, kept sealed on it so the message can still go after the app was closed: they are uploaded again to the computer, whose earlier upload ids it no longer answers for.
import { fromHex, toHex } from '../../shared/remote/envelope.mjs';
import { FILES_LOST, type QueuedSend } from './outbox';
import type { ChatCrypto, ChatStore } from './presentation/chatCache';
import type { Owned } from './remote/client';
import { requestError } from './remote/requestError';
import type { Picked } from './remote/upload';

/** Bind every upload chunk and the final send to the connection that began this queue attempt. */
export function queuedRequest(
  current: () => boolean,
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): Owned {
  return async (method, params = {}) => {
    if (!current()) throw requestError({ code: 'failed', message: 'The connected computer changed. Retry from the original computer.' });
    return request(method, params);
  };
}

/** The most base64 text kept for one message (about 20 MB of files); a message with more is not kept. */
export const MAX_KEPT_CHARS = 28_000_000;
/** Uploads remembered by id until their message is queued. */
const MAX_REMEMBERED = 40;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const aad = (sendId: string) => `kept-files:${sendId}`;
const uploadKey = (pair: string, id: string) => JSON.stringify([pair, id]);
/** The computer's refusal of files it does not know (electron/remote/attachmentOwners.cjs): it restarted since they went up, so the message was not taken. */
const forgotten = (error: unknown) =>
  error instanceof Error && (error as { code?: unknown }).code === 'forbidden' && /^Attach that file again/.test(error.message);

export function createKeptFiles({
  store,
  crypto,
  upload,
  cacheChars = MAX_KEPT_CHARS,
}: {
  store: Pick<ChatStore, 'read' | 'write' | 'remove' | 'keys'>;
  crypto: ChatCrypto;
  upload(request: Owned, file: Picked): Promise<{ id: string }>;
  cacheChars?: number;
}) {
  /** The files behind the upload ids of this run. */
  const uploads = new Map<string, { pair: string; file: Picked }>();
  let rememberedChars = 0,
    sealingChars = 0;
  function forget(key: string) {
    const entry = uploads.get(key);
    if (entry) rememberedChars -= entry.file.base64.length;
    uploads.delete(key);
  }
  /** The ids a kept message's files have on the computer now, so a send tried again asks with the same ones. */
  const renewed = new Map<string, string[]>();
  /** The saves under way, by send id: a message can be refused before its files are written. */
  const keeping = new Map<string, Promise<boolean>>();
  async function load(sendId: string): Promise<Picked[] | null> {
    try {
      const saved = JSON.parse((await store.read(sendId)) ?? '') as { nonce: string; box: string };
      const plain = crypto.open(await crypto.key(), fromHex(saved.nonce), fromHex(saved.box), aad(sendId));
      const files = plain ? (JSON.parse(decoder.decode(plain)) as unknown) : null;
      return Array.isArray(files) &&
        files.every((f) => typeof f?.name === 'string' && typeof f.mime === 'string' && typeof f.base64 === 'string')
        ? (files as Picked[])
        : null;
    } catch {
      return null;
    }
  }
  /** The message with its files uploaded again, when it is one read back after a restart or was sent so before; any other is as it is. */
  async function renew(item: QueuedSend, request: Owned): Promise<QueuedSend> {
    let ids = renewed.get(item.id);
    if (!ids) {
      if (!item.kept || !item.restored || !item.attachments.length) return item;
      const files = await load(item.id);
      // a refusal of its own, before anything is asked of the computer: the message was not sent
      if (files?.length !== item.attachments.length) throw Object.assign(new Error(FILES_LOST), { code: 'failed' });
      ids = [];
      for (const file of files) ids.push((await upload(request, file)).id);
      renewed.set(item.id, ids);
    }
    return { ...item, attachments: ids };
  }
  async function save(pair: string, sendId: string, ids: string[], current: () => boolean) {
    const files = ids.flatMap((id) => uploads.get(uploadKey(pair, id))?.file ?? []);
    const chars = files.reduce((sum, f) => sum + f.base64.length, 0);
    // This send owns the bytes now. A failed or completed save need not hold them for another send.
    for (const id of ids) forget(uploadKey(pair, id));
    if (!ids.length || files.length !== ids.length || chars > MAX_KEPT_CHARS || chars + sealingChars > cacheChars) return false;
    sealingChars += chars;
    try {
      const nonce = crypto.randomBytes(24);
      const key = await crypto.key();
      if (!current()) return false;
      const box = crypto.seal(
        key,
        nonce,
        encoder.encode(JSON.stringify(files.map(({ name, mime, base64 }) => ({ name, mime, base64 })))),
        aad(sendId),
      );
      await store.write(sendId, JSON.stringify({ nonce: toHex(nonce), box: toHex(box) }));
      if (!current()) {
        await store.remove(sendId);
        return false;
      }
      return true;
    } catch {
      // An unavailable store or key keeps nothing. Release its memory reservation below.
    } finally {
      sealingChars -= chars;
    }
    return false;
  }
  return {
    /** A file the computer took, under the id it gave. */
    uploaded(pair: string, id: string, file: Picked) {
      const key = uploadKey(pair, id);
      forget(key);
      if (file.base64.length + sealingChars > cacheChars) return;
      while (uploads.size >= MAX_REMEMBERED || rememberedChars + sealingChars + file.base64.length > cacheChars)
        forget(uploads.keys().next().value!);
      uploads.set(key, { pair, file });
      rememberedChars += file.base64.length;
    },
    forgetUploads(pair?: string) {
      for (const [key, upload] of uploads) if (pair === undefined || upload.pair === pair) forget(key);
    },
    /** Keeps the files of a queued message; false when they could not all be kept. */
    keep(pair: string, sendId: string, ids: string[], current: () => boolean) {
      const saving = save(pair, sendId, ids, current).finally(() => keeping.delete(sendId));
      keeping.set(sendId, saving);
      return saving;
    },
    load,
    /** Sends a message with `go`; a computer's refusal forgets the ids it was asked with, so another try uploads again. One that no longer knows the files gets them again at once. */
    async deliver(item: QueuedSend, request: Owned, go: (ready: QueuedSend) => Promise<unknown>) {
      const attempt = async (message: QueuedSend) => {
        const ready = await renew(message, request);
        try {
          return await go(ready);
        } catch (error) {
          if ((error as { code?: unknown } | null)?.code !== undefined) renewed.delete(item.id);
          throw error;
        }
      };
      try {
        return await attempt(item);
      } catch (error) {
        if (!forgotten(error) || !(item.kept || (await keeping.get(item.id)))) throw error;
        return attempt({ ...item, kept: true, restored: true });
      }
    },
    /** Removes the files of every message that no longer waits. */
    async prune(waiting: (id: string) => boolean) {
      for (const id of renewed.keys()) if (!waiting(id)) renewed.delete(id);
      try {
        for (const key of await store.keys()) if (!waiting(key)) await store.remove(key);
      } catch {
        // a store that cannot be read now is pruned at the next change
      }
    },
  };
}
export type KeptFiles = ReturnType<typeof createKeptFiles>;

let provided: KeptFiles | null = null;
/** The app hands its keeper over once at start; without one, files are not kept and a restart loses them, as before. */
export const provideKeptFiles = (files: KeptFiles | null) => {
  provided = files;
};
export const keptFiles = () => provided;
