// Serialize follow and unfollow within one connection; a retired connection cannot hold or unsubscribe its replacement.
import type { MobileRuntime } from '../contracts';
/** Rows asked for when a chat opens: the last page only, so an open costs the same however long the chat is. */
export const FOLLOW_ROWS = 30;
/** The computer the phone follows changed while a request waited: the page follows the new one instead. */
export const COMPUTER_CHANGED = 'The connected computer changed. Try again.';
const tails = new WeakMap<MobileRuntime, Map<string, Promise<unknown>>>();
/** A chat screens hold open: how many hold it, the follow that is on its way, and at which gap in the connection (`relinks`) the computer last answered one: a gap since may have cost the follow. */
type Hold = { count: number; asking: Promise<unknown> | null; followedAt: number | null };
const holds = new WeakMap<MobileRuntime, Map<string, Hold>>();
const gapsOf = (runtime: MobileRuntime) => runtime.snapshot().relinks ?? 0;
const keyOf = (runtime: MobileRuntime, chatId: string) => {
  const { selectedPair, generation } = runtime.snapshot();
  return JSON.stringify([selectedPair, generation, chatId]);
};
const holdOf = (runtime: MobileRuntime, chatId: string) => holds.get(runtime)?.get(keyOf(runtime, chatId));

/** Keeps a chat followed for a screen until the returned call. The computer has one follow per chat, so only the last screen to let go ends it: a sheet that closes must not stop the chat under it. */
export function holdFollow(runtime: MobileRuntime, chatId: string): () => void {
  const chats = holds.get(runtime) ?? new Map<string, Hold>();
  holds.set(runtime, chats);
  const key = keyOf(runtime, chatId);
  const pair = runtime.snapshot().selectedPair;
  const hold = chats.get(key) ?? { count: 0, asking: null, followedAt: null };
  chats.set(key, hold);
  hold.count++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--hold.count > 0) return;
    chats.delete(key);
    // another computer is on screen by now: the one before goes on sending what happens in the chat until it is told
    const told =
      keyOf(runtime, chatId) === key
        ? followRequest(runtime, chatId, 'chat.unfollow')
        : pair && pair !== runtime.snapshot().selectedPair && runtime.request('chat.unfollow', { chatId }, pair);
    void Promise.resolve(told).catch(() => {
      /* Cleanup is best effort after the view is retired. */
    });
  };
}
/** Follows the chat for a screen that needs only that: one that is followed already is not asked for its rows again. */
export function ensureFollowed(runtime: MobileRuntime, chatId: string): Promise<unknown> {
  const hold = holdOf(runtime, chatId);
  if (hold?.followedAt === gapsOf(runtime)) return Promise.resolve();
  return hold?.asking ?? followRequest(runtime, chatId, 'chat.follow');
}

/** `rows`: how many of the chat's last rows a follow asks for (a read again of a chat paged back asks for what is on screen). `have`: the mark of the answer that is still shown as it came. */
export function followRequest(
  runtime: MobileRuntime,
  chatId: string,
  method: 'chat.follow' | 'chat.unfollow',
  rows = FOLLOW_ROWS,
  have?: string,
): Promise<unknown> {
  let chats = tails.get(runtime);
  if (!chats) {
    chats = new Map();
    tails.set(runtime, chats);
  }
  const queue = chats;
  const owner = runtime.snapshot();
  const key = JSON.stringify([owner.selectedPair, owner.generation, chatId]);
  const send = () => {
    if (runtime.snapshot().selectedPair !== owner.selectedPair || runtime.snapshot().generation !== owner.generation)
      throw new Error(COMPUTER_CHANGED);
    return runtime.request(method, method === 'chat.follow' ? { chatId, items: rows, ...(have && { have }) } : { chatId });
  };
  const tail = queue.get(key);
  // nothing ahead of it: the request leaves in this call, not a tick later, so it is first on the wire
  let result: Promise<unknown>;
  if (tail) {
    result = tail
      .catch(() => {
        /* Continue the queue after a refused request. */
      })
      .then(send);
  } else {
    try {
      result = Promise.resolve(send());
    } catch (error) {
      result = Promise.reject(error);
    }
  }
  queue.set(key, result);
  const held = () => (method === 'chat.follow' ? holds.get(runtime)?.get(key) : undefined);
  const asking = held();
  if (asking) asking.asking = result;
  const over = () => {
    if (asking?.asking === result) asking.asking = null;
    if (queue.get(key) === result) queue.delete(key);
  };
  void result.then(() => {
    // the hold of a screen whose follow left before it was held counts too
    const hold = held();
    if (hold) hold.followedAt = owner.relinks ?? 0;
    over();
  }, over);
  return result;
}
