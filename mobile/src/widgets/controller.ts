// Keeps the widgets' App Group files in line with the app: an authoritative snapshot of the connected computer when it connects, when its chats change and as the app leaves the screen; data of a signed-out account, another account or a removed computer goes; titles go as soon as either switch is off. It uses the app's one connection and never starts another.
import { CHAT_PAGE, chatPage } from '../chatPages';
import type { MobileRuntime, MobileSnapshot } from '../contracts';
import { requestForOneJob } from '../remote/client';
import { onRelinked } from '../remote/relinked';
import { parseUsage } from '../remote/usage';
import { ownerKey } from '../share/contract';
import {
  COMPUTERS,
  GATE,
  KEEP_SECONDS,
  PUSHES,
  about,
  computerFile,
  gateText,
  needsFrom,
  parseGate,
  parsePush,
  parseSnapshot,
  snapshotText,
  usageFrom,
  withoutTitles,
  type ComputerSnapshot,
} from './contract';

export interface WidgetStore {
  /** The files of `computers/` or `pushes/`, named as `write` and `remove` take them. */
  list(folder: string): Promise<{ name: string; text: string }[]>;
  read(name: string): Promise<string | null>;
  /** Writes atomically, readable once the phone was unlocked after a restart (the widgets draw on a locked phone). */
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
  /** Removes everything, the gate first. */
  wipe(): Promise<void>;
  /** Asks iOS to draw the widgets again. */
  reload(): Promise<void>;
}

/** How long after a chat or key event the computer is read again; events within it share one read. */
export const SOON_MS = 10_000;

export type WidgetDeps = {
  runtime: Pick<MobileRuntime, 'snapshot' | 'subscribe' | 'request' | 'onEvent'>;
  store: WidgetStore;
  /** This phone's "Chat titles on the lock screen"; null while the saved choice is not read. */
  titles(): boolean | null;
  /** Called when that choice may have changed. */
  onTitles(listener: () => void): () => void;
  /** Called when a computer's own titles setting was saved from this phone. */
  onComputerTitles(listener: (pairId: string | null, titlesInPush: boolean) => void): () => void;
  /** Seals titles under this pair's title key; null where the phone holds none. */
  sealer(pairId: string): Promise<((ref: string, title: string) => string) | null>;
  foreground(listener: () => void): () => void;
  /** Called as the app leaves the screen. */
  leaving(listener: () => void): () => void;
  now?: () => number;
  soonMs?: number;
};

export function createWidgets(o: WidgetDeps) {
  const now = o.now ?? Date.now;
  const seconds = () => Math.floor(now() / 1000);
  /** One change of the files at a time; reads of the computer happen outside it, so a stalled request holds nothing back. */
  let files: Promise<unknown> = Promise.resolve();
  const serial = (work: () => Promise<void>) => (files = files.then(work).catch(() => undefined));
  /** Bumped by a wipe: nothing read before it is written after it. */
  let epoch = 0;
  /** Bumped when a computer's titles are switched off: a read that began before keeps none. */
  let muted = 0;
  let account: string | null = null;
  let seen = '';
  let connection = '';

  const reload = () => o.store.reload().catch(() => undefined);
  const clear = async () => {
    await o.store.wipe();
    await reload();
  };

  /** Signed out or another account: at once, and again after whatever write was under way. */
  function wipe() {
    ++epoch;
    seen = '';
    connection = '';
    void clear().catch(() => undefined);
    void serial(clear);
  }

  /** The notification extension writes beside the app: a file is read again right before it is rewritten or removed. */
  async function strip(which: (text: string) => boolean) {
    for (const folder of [COMPUTERS, PUSHES])
      for (const file of await o.store.list(folder)) {
        const text = await o.store.read(file.name);
        const bare = text !== null && which(text) ? withoutTitles(text) : null;
        if (bare !== null) await o.store.write(file.name, bare);
      }
  }

  /** Writes who may be shown and removes what no longer may. */
  function gate(s: MobileSnapshot) {
    const userId = s.user!.id;
    const pairs = s.pairs.map((p) => p.pairId);
    const mine = epoch;
    return serial(async () => {
      if (mine !== epoch) return;
      const owner = ownerKey(userId);
      const old = parseGate(await o.store.read(GATE));
      if (old && old.owner !== owner) await o.store.wipe();
      // the gate first: what it no longer lists stops being shown even if a removal below is cut off
      await o.store.write(GATE, gateText({ owner, titles: o.titles() === true, pairs }));
      const live = new Set(pairs.map(computerFile));
      /** The chats of the computers that stay. */
      const kept = new Set<string>();
      let left = !!old && old.pairs.some((pair) => !pairs.includes(pair));
      for (const file of await o.store.list(COMPUTERS)) {
        const snapshot = parseSnapshot(file.text);
        if (snapshot && snapshot.owner === owner && live.has(file.name)) for (const ref of snapshot.seen) kept.add(ref);
        else {
          await o.store.remove(file.name);
          left = true;
        }
      }
      for (const file of await o.store.list(PUSHES)) {
        const push = parsePush(file.text);
        const dead = !push || push.owner !== owner || push.at < seconds() - KEEP_SECONDS;
        // after a computer left, a push that cannot be told to be a remaining computer's may be its own
        const goes = dead || (push.pair ? !pairs.includes(push.pair) : left && !kept.has(push.ref));
        // one the extension has just replaced is not the one judged here
        if (goes && (await o.store.read(file.name)) === file.text) await o.store.remove(file.name);
      }
      if (o.titles() === false) await strip(() => true);
      await reload();
    });
  }

  /** Reads the connected computer and replaces its file; every other computer's stays. A failed read changes nothing. */
  async function read() {
    const before = o.runtime.snapshot();
    const userId = before.user?.id;
    const pairId = before.selectedPair;
    if (before.phase !== 'online' || !userId || !pairId) return;
    const mine = epoch;
    const quiet = muted;
    const at = seconds();
    // bound to this computer and connection: an answer of another one is refused
    const request = requestForOneJob(o.runtime as MobileRuntime);
    const page = chatPage(await request('chats.recent', { limit: CHAT_PAGE }), now());
    // a computer that does not answer these gets no titles, and keeps the usage read before
    const theirs = await request('push.settings.get').then(
      (reply) => (reply as { titlesInPush?: unknown } | null)?.titlesInPush === true,
      () => false,
    );
    const usage = await request('usage.get', { refresh: false })
      .then((reply) => usageFrom(parseUsage(reply), at))
      .catch(() => null);
    const sealer = theirs && o.titles() === true ? await o.sealer(pairId).catch(() => null) : null;
    await serial(async () => {
      const after = o.runtime.snapshot();
      if (mine !== epoch || after.user?.id !== userId || !after.pairs.some((p) => p.pairId === pairId)) return;
      const owner = ownerKey(userId);
      const name = computerFile(pairId);
      const held = parseSnapshot(await o.store.read(name));
      // the choice is asked again here: it may have gone off while the computer answered
      const seal = o.titles() === true && quiet === muted ? sealer : null;
      const snapshot: ComputerSnapshot = {
        owner,
        pair: pairId,
        at,
        ...needsFrom(pairId, page.chats, at, (ref, title) => seal?.(ref, title)),
        usage: usage ?? (held?.owner === owner ? held.usage : []),
      };
      await o.store.write(name, snapshotText(snapshot));
      if (!theirs) {
        const covered = new Set(snapshot.seen);
        await strip((text) => about(text, pairId, covered, at));
      }
      await reload();
    });
  }

  /** One read at a time; one asked for meanwhile follows it. */
  let reading: Promise<void> | null = null;
  let again = false;
  function refresh(): Promise<void> {
    if (reading !== null) {
      again = true;
      return reading;
    }
    reading = (async () => {
      do {
        again = false;
        await read().catch(() => undefined);
      } while (again);
      reading = null;
    })();
    return reading;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  function soon() {
    timer ??= setTimeout(() => {
      timer = null;
      void refresh();
    }, o.soonMs ?? SOON_MS);
  }

  function follow() {
    const s = o.runtime.snapshot();
    // also at a launch that finds nobody signed in: a sign-out that was cut off leaves nothing behind
    if (s.phase === 'signedOut') {
      if (seen !== 'out') {
        account = null;
        wipe();
        seen = 'out';
      }
      return;
    }
    if (s.phase === 'loading' || !s.user) return;
    if (account && account !== s.user.id) wipe();
    account = s.user.id;
    const key = JSON.stringify([s.user.id, s.pairs.map((p) => p.pairId), o.titles()]);
    if (key !== seen) {
      seen = key;
      void gate(s);
    }
    const joined = s.phase === 'online' ? JSON.stringify([s.selectedPair, s.generation]) : '';
    if (joined !== connection) {
      connection = joined;
      if (joined) void refresh();
    }
  }

  return {
    start() {
      const offs = [
        o.runtime.subscribe(follow),
        onRelinked(o.runtime, soon),
        o.runtime.onEvent((event) => {
          const { kind, ev } = event as { kind?: unknown; ev?: unknown };
          if (kind === 'event' && (ev === 'chats.changed' || ev === 'push.titleKey')) soon();
        }),
        o.onTitles(() => {
          const was = seen;
          follow();
          // switched on: the titles come with the next read
          if (seen !== was && o.titles() === true) soon();
        }),
        o.onComputerTitles((pairId, on) => {
          if (!on && pairId) {
            ++muted;
            void serial(async () => {
              await strip((text) => about(text, pairId, new Set(), Number.MAX_SAFE_INTEGER));
              await reload();
            });
          }
          void refresh();
        }),
        o.foreground(() => void refresh()),
        o.leaving(() => void refresh()),
      ];
      follow();
      return () => {
        for (const off of offs) off();
        if (timer) clearTimeout(timer);
        timer = null;
      };
    },
    refresh,
    /** Resolves when the reads and file changes begun so far are done. */
    async settled() {
      await reading;
      await files;
    },
  };
}

export type Widgets = ReturnType<typeof createWidgets>;
