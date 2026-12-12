// Keeps an ambiguous shared chat start from being sent again under a new ID after the user leaves its composer.
import type { Handoff } from './handoff';

type Attempt = { composer: object; startId: string; status: 'pending' | 'unknown' | 'accepted' };
const attempts = new Map<string, Attempt>();
const identities = new WeakMap<Handoff, object>();
const keyOf = (owner: string, itemId: string) => JSON.stringify([owner, itemId]);
export const shareStartNotice = 'Start not confirmed. Check your chats before sending this shared item again.';
const alreadySent = 'This shared item was already sent. Discard it from this list.';
export const shareStartMessage = (owner: string, itemId: string) => {
  const attempt = attempts.get(keyOf(owner, itemId));
  return attempt ? (attempt.status === 'accepted' ? alreadySent : shareStartNotice) : null;
};
export const forgetShareStart = (owner: string, itemId: string) => void attempts.delete(keyOf(owner, itemId));

export async function startShared<T>(
  held: Handoff | null,
  startId: string,
  send: () => Promise<T>,
  uncertain: (error: unknown) => boolean,
) {
  if (!held?.itemId) return send();
  const key = keyOf(held.owner, held.itemId);
  let composer = identities.get(held);
  if (!composer) identities.set(held, (composer = {}));
  const previous = attempts.get(key);
  if (previous && (previous.status !== 'unknown' || previous.composer !== composer || previous.startId !== startId))
    throw new Error(previous.status === 'accepted' ? alreadySent : shareStartNotice);
  const mine: Attempt = { composer, startId, status: 'pending' };
  attempts.set(key, mine);
  try {
    const result = await send();
    // Keep blocking sends until the durable queue removal has finished, not just until the chat exists.
    mine.status = 'accepted';
    return result;
  } catch (error) {
    if (uncertain(error)) mine.status = 'unknown';
    else if (attempts.get(key) === mine) attempts.delete(key);
    throw error;
  }
}
