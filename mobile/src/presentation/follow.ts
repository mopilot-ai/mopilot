// Serialize follow and unfollow within one connection; a retired connection cannot hold or unsubscribe its replacement.
import type { MobileRuntime } from '../contracts';
import { linesOf, type FollowLines } from './followLine';
/** Rows asked for when a chat opens: the last page only, so an open costs the same however long the chat is. */
export const FOLLOW_ROWS = 30;
/** The computer the phone follows changed while a request waited: the page follows the new one instead. */
export const COMPUTER_CHANGED = 'The connected computer changed. Try again.';
/** The computer answered without the chat's history while the phone holds some: one that has just started has not read it yet. */
export const NOT_LOADED = "Your computer hasn't loaded this chat yet. Try again.";
const lines = new WeakMap<MobileRuntime, FollowLines>();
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
  const leave = linesOf(lines, runtime).screen();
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
    if (--hold.count > 0) return leave();
    chats.delete(key);
    // another computer is on screen by now: the one before goes on sending what happens in the chat until it is told
    const told =
      keyOf(runtime, chatId) === key
        ? followRequest(runtime, chatId, 'chat.unfollow')
        : pair && pair !== runtime.snapshot().selectedPair && runtime.request('chat.unfollow', { chatId }, pair);
    // after the end is in its line, which hears on until it is over
    leave();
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
  const line = linesOf(lines, runtime);
  const owner = runtime.snapshot();
  const key = keyOf(runtime, chatId);
  const send = (params: Record<string, unknown>) => () => {
    if (runtime.snapshot().selectedPair !== owner.selectedPair || runtime.snapshot().generation !== owner.generation)
      throw new Error(COMPUTER_CHANGED);
    return runtime.request(method, params);
  };
  if (method === 'chat.unfollow') return line.end(key, send({ chatId }));
  const gaps = owner.relinks ?? 0;
  const result = line.follow(
    key,
    { chat: chatId, same: have ? null : String(rows), gaps },
    send({ chatId, items: rows, ...(have && { have }) }),
  );
  const held = () => holds.get(runtime)?.get(key);
  const asking = held();
  if (asking) asking.asking = result;
  const over = () => {
    const hold = held();
    if (hold?.asking === result) hold.asking = null;
  };
  void result.then(() => {
    // the hold of a screen whose follow left before it was held counts too
    const hold = held();
    if (hold) hold.followedAt = gaps;
    over();
  }, over);
  return result;
}
