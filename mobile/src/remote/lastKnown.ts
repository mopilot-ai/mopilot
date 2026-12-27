// What an open chat's header, pill and task line last showed, kept per chat so the first frame draws them at once and the Mac's answer replaces them silently: in memory, and sealed with the chat's rows (presentation/chatCache.ts) for the next launch.
import { useSyncExternalStore } from 'react';
import type { SavedChanges } from '../presentation/threadCache';

/** A plan window as the ring reads it; defined here, not picked from the usage reader, so this store and what uses it (the row memory) stay free of the platform. */
export type RingWindow = { usedPercent: number; resetsAt: number | null; at: number; stale: boolean };
/** The plan windows the ring draws (what `ringFigure` reads), without the login's name or the label the sheet shows. */
export type RingMemory = { windows: RingWindow[] };
/** The model pill's words and the permission the chat ran with. */
export type PillMemory = { model: string; detail?: string; permission?: string; permissionId?: string };
/** The first running task as the strip above the composer says it, on the computer's clock. */
export type TaskMemory = { count: number; title: string; startedAt?: number; ahead: number; at: number };
export type Known = {
  ring?: RingMemory | null;
  pill?: PillMemory | null;
  agent?: string | null;
  changes?: SavedChanges | null;
  tasks?: TaskMemory | null;
};

/** How long a running-task line from an earlier visit is still believed. */
export const TASKS_FRESH_MS = 5 * 60 * 1000;
/** Chats kept in memory, as many as the rows' own memory keeps. */
const KEPT = 20;

const memory = new Map<string, Known>();
const watchers = new Set<() => void>();
/** Chats whose memory holds something the sealed copy does not. */
const unsaved = new Set<string>();

const subscribe = (fn: () => void) => (watchers.add(fn), () => void watchers.delete(fn));
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 200;

type Loose = Record<string, unknown>;
const rec = (v: unknown): Loose | null => (v && typeof v === 'object' ? (v as Loose) : null);

/** What a sealed copy says, kept only where it is the shape written here: anything doubtful is left out. */
export function readKnown(value: unknown): Known {
  const v = rec(value) ?? {};
  const out: Known = {};
  const windows = rec(v.ring)?.windows;
  if (Array.isArray(windows)) {
    out.ring = {
      windows: windows.flatMap((w): RingWindow[] => {
        const r = rec(w);
        return r && num(r.usedPercent) && (r.resetsAt === null || num(r.resetsAt)) && num(r.at) && typeof r.stale === 'boolean'
          ? [{ usedPercent: r.usedPercent, resetsAt: r.resetsAt, at: r.at, stale: r.stale }]
          : [];
      }),
    };
  }
  const pill = rec(v.pill);
  if (pill && str(pill.model)) {
    out.pill = {
      model: pill.model,
      ...(str(pill.detail) ? { detail: pill.detail } : {}),
      ...(str(pill.permission) ? { permission: pill.permission } : {}),
      ...(str(pill.permissionId) ? { permissionId: pill.permissionId } : {}),
    };
  }
  if (str(v.agent)) out.agent = v.agent;
  const c = rec(v.changes);
  if (c && num(c.files) && num(c.added) && num(c.removed)) out.changes = { files: c.files, added: c.added, removed: c.removed };
  const t = rec(v.tasks);
  if (t && num(t.count) && t.count > 0 && str(t.title) && num(t.ahead) && num(t.at)) {
    out.tasks = { count: t.count, title: t.title, ahead: t.ahead, at: t.at, ...(num(t.startedAt) ? { startedAt: t.startedAt } : {}) };
  }
  return out;
}

export const known = (key: string | undefined): Known | undefined => (key ? memory.get(key) : undefined);

function set(key: string, next: Known) {
  memory.delete(key);
  memory.set(key, next);
  if (memory.size > KEPT) memory.delete(memory.keys().next().value!);
  watchers.forEach((w) => w());
}

/** The Mac answered: what it said now is what shows next time. A value that did not change draws nothing. */
export function learn(key: string | undefined, patch: Known) {
  if (!key) return;
  const old = memory.get(key) ?? {};
  const same = (Object.keys(patch) as (keyof Known)[]).every((k) => JSON.stringify(old[k] ?? null) === JSON.stringify(patch[k] ?? null));
  if (same) return;
  set(key, { ...old, ...patch });
  unsaved.add(key);
}

/** A sealed copy was read (after the chat slid in): it fills only what this run has not learned itself. */
export function restore(key: string, saved: Known) {
  if (!Object.keys(saved).length) return;
  set(key, { ...saved, ...(memory.get(key) ?? {}) });
}

/** Whether the sealed copy lacks something learned since it was written; false once asked, so a save is made once. */
export const takeUnsaved = (key: string) => unsaved.delete(key);

/** The chat is gone or the account left: nothing of it is kept. */
export function forgetKnown(key?: string) {
  if (key === undefined) {
    memory.clear();
    unsaved.clear();
  } else {
    memory.delete(key);
    unsaved.delete(key);
  }
  watchers.forEach((w) => w());
}

/** A computer was removed from this phone: what its chats showed goes. */
export function forgetKnownPair(pairId: string) {
  for (const key of [...memory.keys()]) {
    if ((JSON.parse(key) as string[])[1] !== pairId) continue;
    memory.delete(key);
    unsaved.delete(key);
  }
  watchers.forEach((w) => w());
}

/** What the chat last showed, drawn again when it changes. */
export function useKnown(key: string | undefined): Known | undefined {
  return useSyncExternalStore(subscribe, () => known(key));
}
