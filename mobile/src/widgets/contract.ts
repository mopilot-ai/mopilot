// The files the app writes into the App Group for the Home Screen and Lock Screen widgets: who may be shown, each computer's chats that wait and its usage. No plaintext chat title or chat id is ever in them. plugins/Widgets/WidgetStore.swift is the other end.
import { sha256 } from '@noble/hashes/sha256';
import { toHex, utf8 } from '../../../shared/remote/envelope.mjs';
import { chatRef } from '../push/chatRef';
import type { UsageAccount } from '../remote/usage';

/** The folder in the App Group, and the files in it. The app writes `gate.json` and `computers/`; only the notification extension adds to `pushes/`. */
export const WIDGETS_ROOT = 'widgets';
export const GATE = 'gate.json';
export const COMPUTERS = 'computers';
export const PUSHES = 'pushes';
/** Data older than this is not shown at all (WidgetDigest.swift keeps the same). */
export const KEEP_SECONDS = 86_400;
const MAX_CHAT = 300;
const MAX_WINDOWS = 4;
const MAX_LABEL = 40;
/** The agents the usage widget names. */
const USAGE = ['claude', 'codex'] as const;

export type WidgetGate = {
  /** ownerKey of the signed-in account: another account's files are never shown. */
  owner: string;
  /** This phone's "Chat titles on the lock screen"; off, no title is opened. */
  titles: boolean;
  /** The paired computers: any other computer's files are never shown. */
  pairs: string[];
};
export type NeedRow = { ref: string; since: number; st?: string };
export type WidgetWindow = { label: string; left: number; resetsAt: number | null; at: number; stale: boolean };
export type WidgetUsage = { harness: string; windows: WidgetWindow[] };
export type ComputerSnapshot = {
  owner: string;
  pair: string;
  /** Unix seconds, when the read that produced this began. */
  at: number;
  needs: NeedRow[];
  /** The handles of every chat that read covered, waiting or not: a push about one of them that is older is already accounted for. */
  seen: string[];
  usage: WidgetUsage[];
};
/** What the notification extension wrote about one chat. `pair` is known only when the push's sealed title opened under that computer's key. */
export type PushFile = { owner: string; ref: string; needs: boolean; at: number; pair?: string; st?: string };

export const computerFile = (pairId: string) => `${COMPUTERS}/${toHex(sha256(utf8(pairId))).slice(0, 32)}.json`;

export const gateText = (gate: WidgetGate) => JSON.stringify({ v: 1, ...gate });
export const snapshotText = (snapshot: ComputerSnapshot) => JSON.stringify({ v: 1, ...snapshot });
export const pushText = (push: PushFile) => JSON.stringify({ v: 1, ...push });

const record = (raw: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(raw ?? '');
    return v && typeof v === 'object' && (v as { v?: unknown }).v === 1 ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

export function parseGate(raw: string | null): WidgetGate | null {
  const v = record(raw);
  return v && typeof v.owner === 'string' ? { owner: v.owner, titles: v.titles === true, pairs: strings(v.pairs) } : null;
}

/** A computer file as far as the app reads it back; the widget does its own reading. */
export function parseSnapshot(raw: string | null): ComputerSnapshot | null {
  const v = record(raw);
  if (!v || typeof v.owner !== 'string' || typeof v.pair !== 'string' || typeof v.at !== 'number') return null;
  if (!Array.isArray(v.needs) || !Array.isArray(v.usage)) return null;
  return { owner: v.owner, pair: v.pair, at: v.at, needs: v.needs as NeedRow[], seen: strings(v.seen), usage: v.usage as WidgetUsage[] };
}

export function parsePush(raw: string | null): PushFile | null {
  const v = record(raw);
  if (!v || typeof v.owner !== 'string' || typeof v.ref !== 'string' || typeof v.needs !== 'boolean' || typeof v.at !== 'number')
    return null;
  return {
    owner: v.owner,
    ref: v.ref,
    needs: v.needs,
    at: v.at,
    ...(typeof v.pair === 'string' ? { pair: v.pair } : {}),
    ...(typeof v.st === 'string' ? { st: v.st } : {}),
  };
}

/** A computer or push file of that computer, or one that covers a chat in `refs`. */
export function about(raw: string, pairId: string, refs: ReadonlySet<string>, until: number) {
  const push = parsePush(raw);
  if (push) return push.at <= until && (push.pair === pairId || refs.has(push.ref));
  return parseSnapshot(raw)?.pair === pairId;
}

/** A computer or push file with every sealed title taken out; null when there was none (nothing to rewrite). */
export function withoutTitles(raw: string): string | null {
  const snapshot = parseSnapshot(raw);
  if (snapshot) {
    if (!snapshot.needs.some((row) => row.st !== undefined)) return null;
    return snapshotText({ ...snapshot, needs: snapshot.needs.map(({ st: _, ...row }) => row) });
  }
  const push = parsePush(raw);
  if (push?.st === undefined) return null;
  const { st: _, ...rest } = push;
  return pushText(rest);
}

type ListedChat = { id: string; title?: unknown; state?: unknown; at?: unknown };

/**
 * The chats of one read that wait for the person, newest first, and the handles of all of them. `seal` returns the sealed title, or
 * undefined when none may be kept; the title itself never leaves this function.
 */
export function needsFrom(pairId: string, chats: ListedChat[], now: number, seal: (ref: string, title: string) => string | undefined) {
  const read = chats.filter((chat) => chat.id.length <= MAX_CHAT).map((chat) => ({ chat, ref: chatRef(pairId, chat.id) }));
  const needs = read
    .filter(({ chat }) => chat.state === 'waiting')
    .map(({ chat, ref }): NeedRow => {
      const since = typeof chat.at === 'number' && Number.isFinite(chat.at) && chat.at > 0 ? Math.floor(chat.at / 1000) : now;
      const st = typeof chat.title === 'string' && chat.title.trim() ? seal(ref, chat.title.trim()) : undefined;
      return { ref, since, ...(st ? { st } : {}) };
    })
    .sort((a, b) => b.since - a.since);
  return { needs, seen: read.map(({ ref }) => ref) };
}

/** For Claude and Codex, the windows of the login in use (the first readable one when the computer marks none). */
export function usageFrom(accounts: UsageAccount[], readAt: number): WidgetUsage[] {
  return USAGE.flatMap((harness) => {
    const mine = accounts.filter((account) => account.harness === harness);
    const chosen = mine.find((account) => account.active) ?? mine.find((account) => account.state === 'available');
    if (chosen?.state !== 'available') return [];
    const windows = chosen.windows.slice(0, MAX_WINDOWS).map((w) => ({
      label: w.label.slice(0, MAX_LABEL),
      left: Math.max(0, 100 - Math.round(w.usedPercent)),
      resetsAt: w.resetsAt === null ? null : Math.floor(w.resetsAt),
      // the computer's clock stamps it: one that runs ahead must not make a reading look newer than this read of it
      at: Math.min(readAt, Math.floor(w.at / 1000)),
      stale: w.stale,
    }));
    return [{ harness, windows }];
  });
}
