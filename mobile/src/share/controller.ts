// Follows the app's runtime for the share queue: sends what waits whenever its computer is connected or the app comes forward, keeps the share sheet's recent-chat list current, and wipes both at sign-out.
import { CHAT_PAGE, chatPage } from '../chatPages';
import type { MobileRuntime, MobileSnapshot } from '../contracts';
import { computerAway, connectionLost, upload } from '../remote/upload';
import { requestForOneJob } from '../remote/client';
import { onRelinked } from '../remote/relinked';
import { sendLost } from '../outbox';
import { createSendIdLearner } from '../remote/sendIdLearner';
import { mergeTargets, ownerKey, parseTargets, targetsText, withoutRemoved } from './contract';
import { createShareQueue, type ShareEntry, type ShareStore } from './queue';

export function createShare(o: {
  runtime: Pick<MobileRuntime, 'snapshot' | 'subscribe' | 'request'>;
  store: ShareStore;
  foreground(listener: () => void): () => void;
  /** What the share sheet calls a computer this phone has no name for. */
  computerName?: string;
  now?: () => number;
}) {
  const now = o.now ?? Date.now;
  let entries: ShareEntry[] = [];
  const listeners = new Set<() => void>();
  const sendIds = new Map<string, boolean>();
  const known = new Map<string, boolean>();
  const learn = createSendIdLearner({
    request: (method, params) => o.runtime.request(method, params),
    generation: () => o.runtime.snapshot().generation,
    sendIds,
    lastSendIds: known,
  });
  let connection = -1;

  const queue = createShareQueue({
    store: o.store,
    now,
    account() {
      const s = o.runtime.snapshot();
      const read = s.phase !== 'loading' && s.phase !== 'signedOut';
      return {
        userId: s.user?.id ?? null,
        online: s.phase === 'online' ? s.selectedPair : null,
        pairs: read && s.user ? s.pairs.map((p) => p.pairId) : null,
      };
    },
    async idempotent(pairId) {
      const { generation } = o.runtime.snapshot();
      if (generation !== connection) {
        connection = generation;
        sendIds.clear();
      }
      return (await learn(pairId)) ? sendIds.get(pairId) === true : null;
    },
    async upload(file, progress, signal, resume) {
      return (await upload(requestForOneJob(o.runtime as MobileRuntime), file, progress, signal, resume)).id;
    },
    send: ({ sendId, ...params }) => o.runtime.request('chat.send', { ...params, sendId, deadline: now() + 30_000 }),
    lost: (error) => sendLost(error) || connectionLost(error) || computerAway(error),
    onChange(next) {
      entries = next;
      for (const listener of listeners) listener();
    },
  });

  /** One write of the share sheet's list at a time; the last read wins. */
  let writing: Promise<unknown> = Promise.resolve();
  /** Bumped by a wipe: a list read before it is not written after it. */
  let wiped = 0;
  /** The connection whose chats were last read. */
  let listed = '';
  function list(s: MobileSnapshot, again: boolean) {
    const user = s.user;
    const pairId = s.selectedPair;
    if (s.phase !== 'online' || !user || !pairId) return;
    const key = JSON.stringify([user.id, pairId, s.generation]);
    if (!again && key === listed) return;
    listed = key;
    const mine = wiped;
    writing = writing.then(async () => {
      try {
        // a whole page: the chats that wait stand first in it, however old they are, and only the newest are offered
        const page = chatPage(await o.runtime.request('chats.recent', { limit: CHAT_PAGE }));
        const after = o.runtime.snapshot();
        if (after.user?.id !== user.id || after.selectedPair !== pairId) return;
        const old = parseTargets((await o.store.readTargets()) ?? '');
        if (mine !== wiped) return;
        const computers = after.pairs.map((p) => ({ pairId: p.pairId, name: p.name ?? o.computerName ?? 'Computer' }));
        await o.store.writeTargets(targetsText(mergeTargets(old, { owner: ownerKey(user.id), pairId, chats: page.chats }, computers)));
      } catch {
        // read again at the next connection or foreground
        listed = '';
      }
    });
  }

  /** The paired computers the list was last checked against. */
  let paired = '';
  /** A computer removed here leaves the share sheet at once, connected or not. */
  function prune(s: MobileSnapshot) {
    if (!s.user || s.phase === 'loading') return;
    const ids = s.pairs.map((p) => p.pairId);
    const key = JSON.stringify([s.user.id, ids]);
    if (key === paired) return;
    paired = key;
    const mine = wiped;
    writing = writing.then(async () => {
      try {
        const old = parseTargets((await o.store.readTargets()) ?? '');
        const kept = old && withoutRemoved(old, ids);
        if (kept && mine === wiped) await o.store.writeTargets(targetsText(kept));
      } catch {
        // a list that could not be read (a locked phone) is checked again at the next change
        paired = '';
      }
    });
  }

  /** Wipes at once, and again after any list write under way, which could recreate the folder. */
  function wipe() {
    ++wiped;
    void queue.wipe().catch(() => undefined);
    writing = writing.then(() => o.store.wipe()).catch(() => undefined);
  }

  let account: string | null = null;
  let seen = '';
  function follow() {
    const s = o.runtime.snapshot();
    // signed out, or another account: what was shared under the old one goes. Loading is not signed out.
    if (s.phase === 'signedOut' || (account && s.user && s.user.id !== account)) {
      const had = account;
      account = s.user?.id ?? null;
      seen = '';
      listed = '';
      paired = '';
      // also at a launch that finds nobody signed in: a sign-out that was cut off leaves nothing behind
      if (had !== null || s.phase === 'signedOut') wipe();
      if (!account) return;
    }
    account = s.user?.id ?? account;
    const key = JSON.stringify([s.phase, s.user?.id, s.selectedPair, s.generation, s.pairs.map((p) => p.pairId)]);
    if (key === seen) return;
    seen = key;
    prune(s);
    list(s, false);
    void queue.drain();
  }

  return {
    entries: () => entries,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start() {
      const offRuntime = o.runtime.subscribe(follow);
      // the computer may be another version by now, and what the gap interrupted goes on
      const offRelinked = onRelinked(o.runtime, () => {
        connection = -1;
        void queue.drain();
      });
      const offForeground = o.foreground(() => {
        list(o.runtime.snapshot(), true);
        void queue.drain();
      });
      follow();
      return () => {
        offRuntime();
        offRelinked();
        offForeground();
      };
    },
    retry: queue.retry,
    discard: queue.discard,
    readNewChat: queue.readNewChat,
    /** Tries what waits again (a request that stalled while the computer stayed connected). */
    drain: queue.drain,
    /** Resolves when the list writes begun so far are done. */
    settled: () => writing,
  };
}

export type Share = ReturnType<typeof createShare>;
