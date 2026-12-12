// Sends what the share extension left in the App Group through the app's own sealed channel: each item waits on disk until its computer is connected, uploads its files and goes out under one send id, and leaves the disk only when the computer accepted it or the person discarded it.
import { failedSend, MAX_AGE_MS, STALE, UNSURE } from '../outbox';
import { Cancelled, computerAway, OtherComputer, type Picked, type Resume } from '../remote/upload';
import { ownerKey, parseItem, type SharedItem } from './contract';

/** The App Group inbox, one folder per shared item. */
export interface ShareStore {
  /** Every item folder; `item` is null while the extension is still writing it (item.json is written last). */
  items(): Promise<{ folder: string; item: string | null; state: string | null }[]>;
  readFile(folder: string, file: string): Promise<string>;
  writeState(folder: string, text: string): Promise<void>;
  remove(folder: string): Promise<void>;
  readTargets(): Promise<string | null>;
  writeTargets(text: string): Promise<void>;
  /** Removes the share sheet's chat list and every waiting item. */
  wipe(): Promise<void>;
}

export type ShareAccount = {
  /** The signed-in account; null while that is not known or nobody is signed in. */
  userId: string | null;
  /** The computer connected right now. */
  online: string | null;
  /** The paired computers; null until the account's pairs are read. */
  pairs: string[] | null;
};

export type ShareEntry = {
  id: string;
  pairId?: string;
  text: string;
  files: string[];
  /** newChat: waiting for the person to start a chat with it. */
  status: 'waiting' | 'uploading' | 'sending' | 'failed' | 'newChat';
  /** 0 to 1 of the files' bytes, while uploading. */
  progress: number;
  error: string | null;
  /** Only Discard is left. */
  final: boolean;
};

export const REMOVED = 'That computer is no longer paired with this phone.';

/** `attempted`: the computer may hold the message; `attachments`: the ids it went out with, so a repeat is the same request. */
type Saved = { attempted?: boolean; attachments?: string[]; error?: string; final?: boolean };

export const STORAGE = "Couldn't update this item on the phone. Try again.";

const savedState = (raw: string | null): Saved => {
  try {
    // an empty file is a write that was cut off: read as unreadable, below
    const v = raw === null ? null : (JSON.parse(raw) as Saved);
    return {
      ...(v?.attempted === true ? { attempted: true } : {}),
      ...(Array.isArray(v?.attachments) && v.attachments.every((id) => typeof id === 'string') ? { attachments: v.attachments } : {}),
      ...(typeof v?.error === 'string' ? { error: v.error } : {}),
      ...(v?.final === true ? { final: true } : {}),
    };
  } catch {
    // a state that cannot be read is treated as a message that may have gone out
    return { attempted: true };
  }
};

export function createShareQueue(o: {
  store: ShareStore;
  now(): number;
  account(): ShareAccount;
  /** Whether this computer answers a repeated send id once (asked once it is connected); null when the connection moved while asking. */
  idempotent(pairId: string): Promise<boolean | null>;
  /** Uploads one file to the connected computer and resolves with its attachment id; `resume` carries a cut-off stream on. */
  upload(file: Picked, progress: (sent: number, total: number) => void, signal: AbortSignal, resume: Resume): Promise<string>;
  send(params: { chatId: string; text: string; attachments: string[]; sendId: string }): Promise<unknown>;
  /** The connection went away under the request. */
  lost(error: unknown): boolean;
  onChange(entries: ShareEntry[]): void;
}) {
  let entries: ShareEntry[] = [];
  const items = new Map<string, { item: SharedItem; saved: Saved }>();
  /** Where each file's upload stands, so a cut-off one carries on instead of opening another stream on the computer. */
  const resumes = new Map<string, Resume>();
  /** Items removed while a scan may still hold their old contents. */
  const removed = new Set<string>();
  let running: Promise<void> | null = null;
  let again = false;
  let active: { id: string; abort: AbortController } | null = null;
  /** Bumped by wipe(): work begun before it publishes and writes nothing. */
  let epoch = 0;

  const publish = (next: ShareEntry[]) => {
    entries = next;
    o.onChange(entries);
  };
  const patch = (id: string, change: Partial<ShareEntry>) => publish(entries.map((e) => (e.id === id ? { ...e, ...change } : e)));
  const drop = async (id: string) => {
    removed.add(id);
    for (const key of resumes.keys()) if (key.startsWith(`${id}/`)) resumes.delete(key);
    await o.store.remove(id);
    items.delete(id);
    publish(entries.filter((e) => e.id !== id));
  };
  const save = async (id: string, saved: Saved) => {
    const held = items.get(id);
    if (held) held.saved = saved;
    await o.store.writeState(id, JSON.stringify(saved));
  };
  const fail = async (id: string, error: string, final: boolean) => {
    await save(id, { ...items.get(id)?.saved, error, ...(final ? { final: true } : {}) });
    patch(id, { status: 'failed', error, final, progress: 0 });
  };

  const entryOf = (item: SharedItem, saved: Saved): ShareEntry => ({
    id: item.id,
    ...(item.pairId ? { pairId: item.pairId } : {}),
    text: item.text,
    files: item.files.map((f) => f.name),
    status: saved.error ? 'failed' : item.chatId ? 'waiting' : 'newChat',
    progress: 0,
    error: saved.error ?? null,
    final: saved.final === true,
  });

  /** Reads the inbox. Another account's items and ones that cannot be read whole are removed. */
  async function scan(owner: string, mine: number) {
    const found: SharedItem[] = [];
    for (const raw of await o.store.items()) {
      if (raw.item === null) continue;
      const item = parseItem(raw.item, raw.folder);
      if (mine !== epoch) return;
      if (!item || item.owner !== owner) {
        await o.store.remove(raw.folder);
        continue;
      }
      // a state held in memory is newer than the one this read may have taken
      if (!items.has(item.id)) items.set(item.id, { item, saved: savedState(raw.state) });
      found.push(item);
    }
    if (mine !== epoch) return;
    // discarded while the folders were being read
    for (let i = found.length - 1; i >= 0; i--) {
      if (!removed.has(found[i].id)) continue;
      items.delete(found[i].id);
      found.splice(i, 1);
    }
    const ids = new Set(found.map((i) => i.id));
    for (const id of [...items.keys()]) if (!ids.has(id)) items.delete(id);
    publish(
      found
        .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
        .map((item) => entries.find((e) => e.id === item.id) ?? entryOf(item, items.get(item.id)!.saved)),
    );
  }

  /** Whether the work begun for this item may still go on: same account, same computer, not wiped, not discarded. */
  const owns = (item: SharedItem, mine: number, signal: AbortSignal) => {
    const account = o.account();
    return (
      mine === epoch && !signal.aborted && account.online === item.pairId && !!account.userId && ownerKey(account.userId) === item.owner
    );
  };

  async function deliver(id: string, mine: number) {
    const held = items.get(id)!;
    const { item } = held;
    const account = o.account();
    if (o.now() - item.at * 1000 > MAX_AGE_MS) return fail(id, STALE, true);
    if (account.pairs && !account.pairs.includes(item.pairId!)) return fail(id, REMOVED, true);
    if (account.online !== item.pairId) return;
    const abort = new AbortController();
    active = { id, abort };
    try {
      const idempotent = await o.idempotent(item.pairId!);
      if (idempotent === null || !owns(item, mine, abort.signal)) return;
      if (held.saved.attempted && !idempotent) return void (await fail(id, UNSURE, true));
      const total = item.files.reduce((sum, f) => sum + f.size, 0);
      let before = 0;
      /** An earlier run's request may have reached the computer: it is repeated as it was, so the computer can answer it once. */
      const earlier = held.saved.attempted === true;
      const reused = earlier ? held.saved.attachments : undefined;
      const attachments: string[] = reused ? [...reused] : [];
      patch(id, { status: !reused && item.files.length ? 'uploading' : 'sending', progress: 0, error: null });
      try {
        for (const file of reused ? [] : item.files) {
          const base64 = await o.store.readFile(id, file.file);
          if (!owns(item, mine, abort.signal)) return release(id, mine);
          const key = `${id}/${file.file}`;
          const resume = resumes.get(key) ?? { stream: null, next: 0 };
          resumes.set(key, resume);
          attachments.push(
            await o.upload(
              { name: file.name, mime: file.mime, base64 },
              (sent, parts) => {
                if (owns(item, mine, abort.signal) && total) patch(id, { progress: (before + (file.size * sent) / parts) / total });
              },
              abort.signal,
              resume,
            ),
          );
          resumes.delete(key);
          before += file.size;
        }
      } catch (error) {
        if (mine !== epoch || abort.signal.aborted) return;
        if (error instanceof Cancelled || error instanceof OtherComputer || o.lost(error) || computerAway(error)) return release(id, mine);
        return void (await fail(id, error instanceof Error ? error.message : 'A file could not be sent.', false));
      }
      if (!owns(item, mine, abort.signal)) return release(id, mine);
      // written before the request leaves: an app killed here knows the computer may hold it, and under which attachment ids
      await save(id, { attempted: true, attachments });
      if (!owns(item, mine, abort.signal)) return release(id, mine);
      patch(id, { status: 'sending', progress: 1 });
      try {
        await o.send({ chatId: item.chatId!, text: item.text, attachments, sendId: item.id });
      } catch (error) {
        if (mine !== epoch || abort.signal.aborted) return;
        // a lost request to a computer that cannot recognise a repeat is never sent again
        if (o.lost(error)) return idempotent ? release(id, mine) : void (await fail(id, UNSURE, true));
        const code = (error as { code?: unknown } | null)?.code;
        // the computer answers a repeat it took before it looks at the files, so this one was never taken: upload them again
        if (reused?.length && code === 'forbidden') {
          await save(id, {});
          again = true;
          return release(id, mine);
        }
        const refusal = failedSend(error);
        // refused with nothing sent before: a later Retry starts clean. An earlier lost request stays in doubt whatever this one says.
        if (!earlier && refusal.errorCode && !refusal.uncertain) await save(id, {});
        return void (await fail(id, earlier ? failedSend(error, true).error! : refusal.error!, refusal.final === true));
      }
      if (mine === epoch) await drop(id);
    } catch {
      // the phone's own storage failed: said on the item, never left looking busy
      if (mine === epoch && !abort.signal.aborted) patch(id, { status: 'failed', error: STORAGE, final: false, progress: 0 });
    } finally {
      active = null;
    }
  }

  /** Back to waiting: the connection or the account moved on under it. */
  function release(id: string, mine: number) {
    if (mine === epoch) patch(id, { status: 'waiting', progress: 0 });
  }

  async function pass() {
    const mine = epoch;
    const { userId } = o.account();
    if (!userId) return;
    await scan(ownerKey(userId), mine);
    for (const entry of [...entries]) {
      if (mine !== epoch) return;
      if (entries.find((e) => e.id === entry.id)?.status === 'waiting') await deliver(entry.id, mine);
    }
  }

  /** One pass at a time; a call during one asks for another. */
  function drain(): Promise<void> {
    if (running !== null) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          // a store that fails is tried again at the next drain
          await pass().catch(() => undefined);
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return {
    entries: () => entries,
    drain,
    async retry(id: string) {
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.status !== 'failed' || entry.final) return;
      const { item, saved } = items.get(id)!;
      await save(id, saved.attempted ? { attempted: true, ...(saved.attachments ? { attachments: saved.attachments } : {}) } : {});
      patch(id, { status: item.chatId ? 'waiting' : 'newChat', error: null });
      await drain();
    },
    async discard(id: string) {
      if (active?.id === id) active.abort.abort();
      if (items.has(id)) await drop(id);
    },
    /** Reads a New chat item for the composer, keeping it until the chat is started (or the person discards it); null when it is not one. */
    async readNewChat(id: string): Promise<{ text: string; files: Picked[] } | null> {
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.status !== 'newChat') return null;
      const { item } = items.get(id)!;
      const files: Picked[] = [];
      for (const file of item.files) files.push({ name: file.name, mime: file.mime, base64: await o.store.readFile(id, file.file) });
      // discarded or wiped while the files were read
      return items.has(id) ? { text: item.text, files } : null;
    },
    /** Sign-out: nothing shared stays on the phone. */
    async wipe() {
      ++epoch;
      active?.abort.abort();
      items.clear();
      resumes.clear();
      publish([]);
      await o.store.wipe();
    },
  };
}

export type ShareQueue = ReturnType<typeof createShareQueue>;
