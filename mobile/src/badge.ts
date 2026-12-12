// The opt-in app icon badge: how many chats wait on the person, across the computers this phone knows. It counts what the phone was last told by each computer (the Mac list it reads, the cards of its machines), so it moves while the app runs; off, the icon has no badge and no permission is asked.
import { useEffect, useSyncExternalStore } from 'react';
import { appChatId } from '../../shared/host/chatIds.mjs';
import type { MobileRuntime } from './contracts';

export type BadgePort = {
  /** Asks the system to let the app badge its icon; false when it may not. */
  request(): Promise<boolean>;
  set(count: number): Promise<unknown>;
};
export type BadgeStore = { read(): Promise<string | null>; write(value: string): Promise<unknown> };

/** The chats kept per source, as 8-digit marks, so what is saved stays within a keychain value. */
export const MAX_WAITING = 20;
/** A chat's mark: enough to count it once whichever source names it, and no id is kept. */
export const markOf = (id: string) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
};
const macSource = (pairId: string) => `mac:${pairId}`;
const hostSource = (machineId: string) => `host:${machineId}`;

type Saved = { on: boolean; seen: Record<string, string[]> };

const readSaved = (raw: string | null): Saved => {
  try {
    const value = JSON.parse(raw ?? '');
    const seen = Object.entries(value?.seen ?? {}).flatMap(([source, ids]): [string, string[]][] =>
      Array.isArray(ids) ? [[source, ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_WAITING)]] : [],
    );
    return { on: value?.on === true, seen: Object.fromEntries(seen) };
  } catch {
    return { on: false, seen: {} };
  }
};

export function createBadge(o: { port: BadgePort; store: BadgeStore }) {
  let on = false;
  let seen: Record<string, string[]> = {};
  /** Set by a choice or a clear made while the saved state is still being read: it wins over what is read. */
  let chosen = false;
  let cleared = false;
  let choiceEpoch = 0;
  // A live report owns its source even when it reports zero. A pair removal also wins over a read in flight.
  let loading = true;
  const reported = new Set<string>();
  const keepSaved = new Map<string, (source: string) => boolean>();
  let writing: Promise<unknown> = Promise.resolve();
  let applying: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((fn) => fn());
  const quietly = (work: Promise<unknown>) => work.catch(() => undefined);
  const save = () => {
    // Keep the newest complete source reports under the Keychain's practical value budget.
    const latest: Saved['seen'] = {};
    const serialize = () => JSON.stringify({ on, seen: latest } satisfies Saved);
    if (on)
      for (const [source, ids] of Object.entries(seen).reverse()) {
        latest[source] = ids;
        if (new TextEncoder().encode(serialize()).length > 2048) delete latest[source];
      }
    const value = serialize();
    writing = writing.then(() => quietly(o.store.write(value)));
  };
  // a chat two sources name (a machine's chat the Mac lists too) counts once
  const total = () => new Set(Object.values(seen).flat()).size;
  const show = () => {
    const count = on ? total() : 0;
    // A slow OS write must finish before a later clear, just like the saved snapshot.
    applying = applying.then(() => o.port.set(count)).catch(() => undefined);
  };
  const keepSources = (kind: 'mac' | 'host', ids: string[]) => {
    const keys = new Set(ids.map(kind === 'mac' ? macSource : hostSource));
    const keep = (source: string) => !source.startsWith(`${kind}:`) || keys.has(source);
    if (loading) keepSaved.set(kind, keep);
    const next = Object.fromEntries(Object.entries(seen).filter(([source]) => keep(source)));
    if (Object.keys(next).length === Object.keys(seen).length) return;
    seen = next;
    if (on) save(), show();
  };
  const report = (source: string, ids: string[]) => {
    if (loading) reported.add(source);
    const next = [...new Set(ids.map(markOf))].sort().slice(0, MAX_WAITING);
    if (JSON.stringify(seen[source] ?? []) === JSON.stringify(next)) return;
    const { [source]: _was, ...rest } = seen;
    seen = next.length ? { ...rest, [source]: next } : rest;
    if (on) save(), show();
  };
  const clear = () => {
    choiceEpoch++;
    cleared = true;
    seen = {};
    save();
    // Never opted in (or turned off, which already reset the icon): the OS badge is not this app's to touch.
    if (on) show();
  };
  return {
    /** Reads what was saved; a report made before it finished is newer than what it reads. */
    async load() {
      const saved = readSaved(await o.store.read().catch(() => null));
      if (!chosen) on = saved.on;
      if (!cleared) {
        const kept = Object.entries(saved.seen).filter(
          ([source]) => !reported.has(source) && [...keepSaved.values()].every((keep) => keep(source)),
        );
        seen = { ...Object.fromEntries(kept), ...seen };
        if (on && kept.length !== Object.keys(saved.seen).length) save();
      }
      loading = false;
      reported.clear();
      keepSaved.clear();
      if (on) show();
      changed();
    },
    on: () => on,
    total,
    /** Turns the badge on, asking the system first; false when it may not badge, and the badge stays off. */
    async enable() {
      const epoch = ++choiceEpoch;
      if (!(await o.port.request().catch(() => false)) || epoch !== choiceEpoch) return false;
      chosen = true;
      on = true;
      save();
      show();
      changed();
      return true;
    },
    disable() {
      choiceEpoch++;
      chosen = true;
      on = false;
      save();
      show();
      changed();
    },
    /** The chats a Mac last listed as waiting. */
    mac: (pairId: string, ids: string[]) => report(macSource(pairId), ids),
    /** The chats the phone's machines hold a waiting card for, by the app's ids. */
    host: (machineId: string, ids: string[]) => report(hostSource(machineId), ids),
    /** Forgets computers that are no longer paired. */
    keep: (pairIds: string[]) => keepSources('mac', pairIds),
    keepHosts: (machineIds: string[]) => keepSources('host', machineIds),
    clear,
    /** Forgets everything when the account signs out, and a computer's count when it is removed. */
    follow(runtime: Pick<MobileRuntime, 'snapshot' | 'subscribe'>) {
      let user = runtime.snapshot().user?.id;
      let pairs = runtime.snapshot().pairs.map((p) => p.pairId);
      return runtime.subscribe(() => {
        const now = runtime.snapshot();
        const next = now.pairs.map((p) => p.pairId);
        if (user && user !== now.user?.id) clear();
        // only a computer that was listed and is gone: a list not read yet removes nothing
        else if (pairs.some((id) => !next.includes(id))) this.keep(next);
        user = now.user?.id;
        pairs = next;
      });
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
export type Badge = ReturnType<typeof createBadge>;

let provided: Badge | null = null;
/** The app hands its badge over once at start; a build or a test without one offers no setting and reports nothing. */
export const provideBadge = (badge: Badge | null) => {
  provided = badge;
};
export const appBadge = () => provided;

/** Whether the badge is on, drawn again when it changes. */
export const useBadgeOn = (badge: Badge) => useSyncExternalStore(badge.subscribe, badge.on);

/** An unresponsive Host keeps its last count. Only its own pending response can clear it. */
export function reportHostBadges(badge: Badge, direct: NonNullable<MobileRuntime['direct']>) {
  const { phones, cards } = direct;
  const machineIds = phones.records().map(({ machineId }) => machineId);
  badge.keepHosts(machineIds);
  for (const id of machineIds) {
    const key = phones.hostKeyOf(id);
    if (!key || !cards.hasPending(String(key))) continue;
    const waiting = cards.list(String(key)).filter(({ state }) => state.kind === 'waiting' || state.kind === 'unreachable');
    badge.host(
      id,
      waiting.map(({ card }) => appChatId(card.chatId)),
    );
  }
}

/** Tells the badge what the home knows now: the selected Mac's waiting chats while its list is live, and the machines' waiting cards. */
export function useBadgeReport(o: {
  pairId: string | null | undefined;
  chats: { id: string; state?: string }[] | null;
  live: boolean;
  direct: MobileRuntime['direct'];
}) {
  const { pairId, chats, live, direct } = o;
  useEffect(() => {
    if (!live || !chats || !pairId) return;
    appBadge()?.mac(
      pairId,
      chats.filter((c) => c.state === 'waiting').map((c) => c.id),
    );
  }, [pairId, chats, live]);
  useEffect(() => {
    if (!direct) return;
    const report = () => {
      const badge = appBadge();
      if (badge) reportHostBadges(badge, direct);
    };
    report();
    return direct.subscribe(report);
  }, [direct]);
}
