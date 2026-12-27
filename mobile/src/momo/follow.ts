// Serialize MoMo follow and unfollow requests so a retired view cannot unsubscribe its replacement.
import type { MobileRuntime } from '../contracts';

const tails = new WeakMap<MobileRuntime, Promise<unknown>>();

export function momoFollow(
  runtime: MobileRuntime,
  method: 'momo.chat.follow' | 'momo.chat.unfollow',
  /** a channel's journal (A2); left out, MoMo's main chat */
  channelId: string | null = null,
  /** the computer the view followed it on, when it lets go: another one may be on screen by now */
  pair: string | null = runtime.snapshot().selectedPair,
): Promise<unknown> {
  const owner = runtime.snapshot();
  const result = (tails.get(runtime) ?? Promise.resolve())
    .catch(() => {
      /* Continue the queue after a refused request. */
    })
    .then(() => {
      const now = runtime.snapshot();
      const channel = channelId ? { channelId } : {};
      if (method === 'momo.chat.unfollow' && pair && pair !== now.selectedPair) return runtime.request(method, channel, pair);
      if (now.selectedPair !== owner.selectedPair || now.generation !== owner.generation)
        throw new Error('The connected computer changed. Try again.');
      return runtime.request(method, method === 'momo.chat.follow' ? { items: 50, ...channel } : channel);
    });
  tails.set(runtime, result);
  return result;
}
