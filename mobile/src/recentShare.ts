// The Mac's recent chats asked once for two readers: on a foreground the chats list and the Live Activity's counts wanted the same page a moment apart. The list always asks anew (a change it heard of must be read); the counts take the list's request when it was just made on this connection.
import type { MobileRuntime } from './contracts';

/** How long a request just made answers a second reader. */
export const SHARE_MS = 2000;

type Asking = Pick<MobileRuntime, 'request' | 'snapshot'>;
type Held = { key: string; at: number; answer: Promise<unknown> };
const held = new WeakMap<object, Held>();
const keyOf = (runtime: Asking, params: object) => `${runtime.snapshot().generation}:${JSON.stringify(params)}`;

/** Asks the Mac, and keeps the request for a reader that comes just after. */
export function askRecent(runtime: Asking, params: { limit: number; offset?: number }): Promise<unknown> {
  const answer = runtime.request('chats.recent', params);
  const entry = { key: keyOf(runtime, params), at: Date.now(), answer };
  held.set(runtime, entry);
  // a failed request answers nobody else
  answer.catch(() => held.get(runtime) === entry && held.delete(runtime));
  return answer;
}

/** The request just made for this page, else a new one. */
export function sharedRecent(runtime: Asking, params: { limit: number; offset?: number }): Promise<unknown> {
  const last = held.get(runtime);
  if (last && last.key === keyOf(runtime, params) && Date.now() - last.at < SHARE_MS) return last.answer;
  return askRecent(runtime, params);
}
