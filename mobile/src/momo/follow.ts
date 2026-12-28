// Serialize MoMo follow and unfollow requests, chat by chat, so a retired view cannot unsubscribe its replacement.
import type { MobileRuntime } from '../contracts';
import { COMPUTER_CHANGED } from '../presentation/follow';
import { linesOf, type FollowLines } from '../presentation/followLine';

const lines = new WeakMap<MobileRuntime, FollowLines>();

export function momoFollow(
  runtime: MobileRuntime,
  method: 'momo.chat.follow' | 'momo.chat.unfollow',
  /** a channel's journal (A2); left out, MoMo's main chat */
  channelId: string | null = null,
  /** the computer the view followed it on, when it lets go: another one may be on screen by now */
  pair: string | null = runtime.snapshot().selectedPair,
): Promise<unknown> {
  const owner = runtime.snapshot();
  const line = linesOf(lines, runtime);
  const key = JSON.stringify([owner.selectedPair, owner.generation, channelId]);
  const channel = channelId ? { channelId } : {};
  const current = () => {
    const now = runtime.snapshot();
    if (now.selectedPair !== owner.selectedPair || now.generation !== owner.generation) throw new Error(COMPUTER_CHANGED);
  };
  if (method === 'momo.chat.unfollow')
    return line.end(key, () => {
      if (pair && pair !== runtime.snapshot().selectedPair) return runtime.request(method, channel, pair);
      current();
      return runtime.request(method, channel);
    });
  return line.follow(key, { chat: null, same: '', gaps: owner.relinks ?? 0 }, () => {
    current();
    return runtime.request(method, { items: 50, ...channel });
  });
}
