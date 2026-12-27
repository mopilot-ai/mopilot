// How long the sidebar's minute poll leaves a branch or a link that has nothing to change, and what a read may take from the cache.
import type { GhAnswer } from './pullRequestSources';

/** How long "no pull request", "closed" and "merged" stand for the poll; every other cause reads at once. */
export const REST_MS = 10 * 60_000;

/**
 * `true` reads again; `false` takes a cached answer younger than its TTL; `'poll'` reads again unless the answer rests;
 * `'kept'` takes a cached answer that is young or rests (a chat's other links, read on the poll).
 */
export type Freshness = boolean | 'poll' | 'kept';

type Entry<T> = { asked: number; settled: boolean; until: number; rest: number; value: Promise<T> };

/** Whether a settled answer stands for this read. A time further off than it was set for means the clock went back. */
function stands(entry: { until: number; rest: number }, fresh: Freshness, now: number, ttl: number) {
  if (entry.until === Infinity) return true;
  if (fresh === true) return false;
  const holds = (at: number, most: number) => at > now && at - now <= most;
  if (fresh !== false && holds(entry.rest, REST_MS)) return true;
  return fresh !== 'poll' && holds(entry.until, ttl);
}

/** gh saying a folder's branch has no pull request, which is an answer; any other failure is not. */
export const saysNone = (answer: GhAnswer) =>
  !answer.ok && /no pull requests found|no git remotes|none of the git remotes/i.test(answer.stderr ?? '');

/**
 * The reader's caches: one read per key at a time, its answer standing for the TTL, or for REST_MS from the poll's side
 * when the read called `rest`. A full read never takes a read that started before it was asked for (`mark()`, taken when
 * its cause happened): one more read follows that one, shared by all who wait for it.
 */
export function restingCaches(now: () => number, defaultTtl: number) {
  let order = 0;
  /** `final`: a settled value that never changes again (a merged PR), kept for good, even for a fresh read. */
  function cache<T>(read: (key: string, rest: () => void) => Promise<T>, final: (value: T) => boolean = () => false, ttl = defaultTtl) {
    const entries = new Map<string, Entry<T>>();
    return (key: string, fresh: Freshness = false, since = 0) => {
      const entry = entries.get(key);
      const pending = entry?.settled === false;
      if (entry && (pending ? fresh !== true || entry.asked > since : stands(entry, fresh, now(), ttl))) return entry.value;
      let rests = false;
      // `asked` is when the read started: until then anyone may wait for it
      const next = { asked: Infinity, settled: false, until: 0, rest: 0 } as Entry<T>;
      const start = () => {
        next.asked = ++order;
        return read(key, () => (rests = true));
      };
      next.value = entry && pending ? entry.value.then((value) => (final(value) ? value : start()), start) : Promise.resolve().then(start);
      entries.set(key, next);
      // the entry expires a TTL after it settles either way; callers get its rejection from next.value
      void next.value.then(
        (value) => {
          next.settled = true;
          next.until = final(value) ? Infinity : now() + ttl;
          if (rests) next.rest = now() + REST_MS;
        },
        () => {
          next.settled = true;
          next.until = now() + ttl;
        },
      );
      return next.value;
    };
  }
  return Object.assign(cache, { mark: () => ++order });
}
