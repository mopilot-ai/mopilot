// The store's per-chat maps (pinned, unread, worktreeOf, claudeArchived, claudeChats, chatNotes, segments) and
// prefs, as main keeps them: one v2 record per chat (electron/platform/chats.cjs) and prefs merged
// per key. A window sends only what changed, so two windows never overwrite each other (#39).
import { recordValue, setRecordValue } from '../../shared/recordProperties.mjs';
import { isJsonRecord } from '../../shared/jsonRecord.mjs';
import { isMomoMeta, momoModelOf } from '../../shared/momoChat.mjs';
import { isBotMeta, botOfMeta, botRoleOf } from '../../shared/molly/chat.mjs';
import type { FallbackRecord } from '../../shared/fallbackChain.mjs';
import type { Segment } from '../../shared/model/harness';
import type { TurnAutoRoute } from '../../shared/model/session';
import type { AuthoredInput } from './authoredInput';
import { limitOf, snoozeOf, type Snooze, type UsageLimit } from '../../shared/snooze.mjs';

declare module '../../shared/model/window' {
  interface AppState {
    /** chat id -> where its fallback order moved it (chat meta fallback, main-owned) */
    chatFallback: Record<string, FallbackRecord>;
    /** chat id -> what Auto picked for each routed turn, by turn identity (chat meta autoRoutes, main-owned) */
    chatAutoRoutes: Record<string, Record<string, TurnAutoRoute>>;
    /** chat id -> where a chat moved to another project works, and where its earlier turns ran (chat meta movedTo, main-owned) */
    chatMoved: Record<string, MovedChat>;
  }
}
/** Where a moved chat works, and the folders its earlier turns ran in: each until when the chat left it (ms). */
export interface MovedChat {
  cwd: string;
  ran: { cwd: string; until: number }[];
}
export interface ChatMeta {
  /** A linked session's initial task title, written by main before announcement; native titles take precedence. */
  initialTitle?: string | null;
  rewoundAt?: number | null;
  archived: number | null;
  pinned: boolean;
  unread: boolean;
  projectId: string | null;
  worktreeOf: string | null;
  /** the sidebar section the chat is filed in (lib/chatSections.ts) */
  section?: string | null;
  account: ChatAccountRecord | null;
  config: unknown;
  goalHeld: unknown;
  notes: unknown[];
  /** Stable user-message navigation IDs, independent of whole-chat pins. */
  navigationBookmarks?: string[];
  readingPlace?: { message: string; offset: number; last: string } | null;
  /** the chat this one was forked from (src/session/harness/forkSwitched.ts) */
  forkOf?: string | null;
  /** apps this chat may control (Allow in this chat): electron/capabilities/grants.cjs */
  computerGrants: { bundleId: string; name: string; level: string; at: number }[];
  /** who controls each surface on the chat's current segment: electron/session/controllerPlan.cjs */
  controllerPlan?: { key: string | null; iab: string | null; cu: string | null; bu: string | null } | null;
  /** when the chat was last restored from the archive: automatic archiving counts it as use (main sets it) */
  activeAt?: number | null;
  /** MoMo's own chat ('main' or 'previous'): main sets it, and no list of chats shows it (shared/momoChat.mjs) */
  momo?: string | null;
  /** the bot whose chat this is: main sets it, and no list of chats shows it (shared/molly/chat.mjs) */
  bot?: string | null;
  /** the chat's place under that bot: 'home', 'side' or 'worker' */
  botRole?: string | null;
  /** the item number a worker chat is for */
  botItem?: number | null;
  /** the Claude Code model a MoMo chat's brain names: main sets it, and every Claude turn of the chat runs on it (#2304) */
  momoModel?: string | null;
  /** where the chat's fallback order moved it, and why: main sets it (electron/session/fallbackMoves.cjs) */
  fallback?: FallbackRecord | null;
  /** what Auto picked for each routed turn, by turn identity (electron/autoRoute/service.cjs) */
  autoRoutes?: Record<string, TurnAutoRoute> | null;
  /** how each input main sent that no human wrote is shown, by its client id (electron/session/authoredInput.cjs) */
  authored?: Record<string, AuthoredInput> | null;
  /** snoozed until a time, or back and not opened yet: main sets it (electron/session/chatSnooze.cjs) */
  snooze?: Snooze | null;
  /** the usage limit the last turn ended on: main sets it (electron/session/chatLimit.cjs) */
  limited?: UsageLimit | null;
  /** where a chat moved to another project works now: main sets it (electron/session/chatMove.cjs) */
  movedTo?: { cwd: string; ran?: MovedChat['ran'] } | null;
}
export interface ChatView {
  /** set only when the chat spans several native sessions */
  segments: Segment[] | null;
  /** the kind of the chat's first segment, the native session its own id names ('codex', 'claude', 'acp:<harness>') */
  kind?: string;
  meta: ChatMeta;
}
export interface ChatsSnapshot {
  chats: Record<string, ChatView>;
  /** chats written by a newer version: shown read-only */
  newer: string[];
}

export interface ChatMaps {
  /** Initial task titles from main, never sent back by a window. */
  chatInitialTitles?: Record<string, string>;
  chatRewoundAt?: Record<string, number>;
  /** Moves along the fallback order from main, never sent back by a window. */
  chatFallback?: Record<string, FallbackRecord>;
  /** Per-turn Auto routing decisions from main, never sent back by a window. */
  chatAutoRoutes?: Record<string, Record<string, TurnAutoRoute>>;
  /** Snoozes and usage limits from main, never sent back by a window. */
  chatSnooze?: Record<string, Snooze>;
  chatLimited?: Record<string, UsageLimit>;
  /** chats moved to another project: the folder each works in now, from main, never sent back by a window */
  chatMoved?: Record<string, MovedChat>;
  pinned: Record<string, boolean>;
  unread: Record<string, boolean>;
  worktreeOf: Record<string, string>;
  /** chat id -> the saved project it was started in (meta.projectId): the link that survives a cwd no root matches */
  chatProject: Record<string, string>;
  /** chat id -> the sidebar section it is filed in */
  chatSection?: Record<string, string>;
  claudeArchived: Record<string, number>;
  claudeChats: Record<string, ChatAccountRecord>;
  chatNotes: Record<string, ChatNote[]>;
  chatConfig: Record<string, ChatConfig>;
  navigationBookmarks?: Record<string, string[]>;
  readingPlaces?: Record<string, { message: string; offset: number; last: string }>;
  chatForkOf?: Record<string, string>;
  /** MoMo's chats (meta.momo, lib/momoChats.ts): main writes it, so it is never sent back as a change */
  momoChats?: Record<string, string>;
  /** the bots' chats (meta.bot, lib/botChats.ts): main writes it, so it is never sent back as a change */
  botChats?: Record<string, string>;
  /** the Claude Code model each MoMo chat's brain names (meta.momoModel): main writes it, never sent back */
  momoModels?: Record<string, string>;
  /** inputs no human wrote (meta.authored, lib/authoredInput.ts): main writes it, so it is never sent back as a change */
  authoredInputs?: Record<string, Record<string, AuthoredInput>>;
  segments: Record<string, Segment[]>;
}
const MAP_KEYS = [
  'pinned',
  'unread',
  'worktreeOf',
  'chatProject',
  'chatSection',
  'claudeArchived',
  'claudeChats',
  'chatNotes',
  'chatConfig',
  'navigationBookmarks',
  'readingPlaces',
  'chatForkOf',
] as const;
/** store map -> meta key */
const META_OF = {
  pinned: 'pinned',
  unread: 'unread',
  worktreeOf: 'worktreeOf',
  chatProject: 'projectId',
  chatSection: 'section',
  claudeArchived: 'archived',
  claudeChats: 'account',
  chatNotes: 'notes',
  chatConfig: 'config',
  navigationBookmarks: 'navigationBookmarks',
  readingPlaces: 'readingPlace',
  chatForkOf: 'forkOf',
} as const;

const empty = (): ChatMaps => ({
  chatInitialTitles: {},
  chatRewoundAt: {},
  chatFallback: {},
  chatAutoRoutes: {},
  chatSnooze: {},
  chatLimited: {},
  chatMoved: {},
  pinned: {},
  unread: {},
  worktreeOf: {},
  chatProject: {},
  chatSection: {},
  claudeArchived: {},
  claudeChats: {},
  chatNotes: {},
  chatConfig: {},
  navigationBookmarks: {},
  readingPlaces: {},
  chatForkOf: {},
  momoChats: {},
  botChats: {},
  momoModels: {},
  authoredInputs: {},
  segments: {},
});

let botsAreOn: () => boolean = () => true;
/** Tells the maps whether Bots are on: while they are off, a bot's worker and side chats show as ordinary chats. */
export function setBotsOn(on: () => boolean) {
  botsAreOn = on;
}
/** Whether Bots are on in this window. */
export const botsOn = (): boolean => botsAreOn();
/** Whether a chat's meta hides it from every list now: a bot's chat, except a worker or side chat while Bots are off. */
function hiddenBotChat(m: ChatMeta | undefined): boolean {
  if (!isBotMeta(m)) return false;
  const role = botRoleOf(m);
  return botsAreOn() || (role !== 'worker' && role !== 'side');
}

/** Every per-chat map the meta fills: a window's maps are picked by this one list, so none is left out of an update. */
export const CHAT_MAP_FIELDS = Object.freeze(Object.keys(empty()) as (keyof ChatMaps)[]);

/**
 * The store's per-chat maps, each one the meta fills. applyChat copies only the maps it is given, so a map left out
 * here would be replaced by that one chat's entry (a missing botChats once put a bot's other chats in the sidebar).
 */
export function chatMapsOf(s: ChatMaps): ChatMaps {
  const out = {} as Record<keyof ChatMaps, unknown>;
  for (const k of CHAT_MAP_FIELDS) out[k] = s[k];
  return out as unknown as ChatMaps;
}

/** Put one chat's view into the maps (a copy of each map it touches). */
export function applyChat(maps: ChatMaps, id: string, chat: ChatView | null): ChatMaps {
  return updateChatMaps(maps, id, chat, true);
}

/** Snapshot construction owns fresh maps; incremental updates must copy the maps they touch. */
function updateChatMaps(maps: ChatMaps, id: string, chat: ChatView | null, copy: boolean): ChatMaps {
  const out = copy ? { ...maps } : maps;
  const put = <K extends keyof ChatMaps>(k: K, v: unknown) => {
    const map = (maps[k] ?? {}) as Record<string, unknown>;
    const cur = recordValue(map, id);
    if (v === null || v === undefined || v === false) {
      if (!Object.hasOwn(map, id)) return;
      const { [id]: _drop, ...rest } = map;
      out[k] = rest as ChatMaps[K];
    } else if (cur !== v && JSON.stringify(cur) !== JSON.stringify(v)) {
      if (copy) out[k] = { ...(maps[k] as object), [id]: v } as ChatMaps[K];
      // Chat ids are opaque: even __proto__ must be an ordinary own property.
      else setRecordValue(map, id, v);
    }
  };
  const m = chat?.meta;
  put('chatInitialTitles', typeof m?.initialTitle === 'string' ? m.initialTitle.trim() || null : null);
  put('chatRewoundAt', typeof m?.rewoundAt === 'number' && Number.isFinite(m.rewoundAt) && m.rewoundAt > 0 ? m.rewoundAt : null);
  put('chatFallback', m?.fallback);
  put(
    'chatAutoRoutes',
    m?.autoRoutes && typeof m.autoRoutes === 'object' && !Array.isArray(m.autoRoutes) && Object.keys(m.autoRoutes).length
      ? m.autoRoutes
      : null,
  );
  put('chatSnooze', snoozeOf(m?.snooze));
  put('chatLimited', limitOf(m?.limited));
  put('chatMoved', typeof m?.movedTo?.cwd === 'string' ? { cwd: m.movedTo.cwd, ran: m.movedTo.ran ?? [] } : null);
  put('pinned', m?.pinned);
  put('unread', m?.unread);
  put('worktreeOf', m?.worktreeOf);
  put('chatProject', m?.projectId);
  put('chatSection', typeof m?.section === 'string' ? m.section : null);
  put('claudeArchived', typeof m?.archived === 'number' ? m.archived : null);
  put('claudeChats', m?.account);
  put('chatNotes', Array.isArray(m?.notes) && m.notes.length ? m.notes : null);
  put('chatConfig', m?.config && typeof m.config === 'object' ? m.config : null);
  put('navigationBookmarks', Array.isArray(m?.navigationBookmarks) && m.navigationBookmarks.length ? m.navigationBookmarks : null);
  put('readingPlaces', typeof m?.readingPlace?.message === 'string' ? m.readingPlace : null);
  put('chatForkOf', typeof m?.forkOf === 'string' ? m.forkOf : null);
  put('momoChats', isMomoMeta(m) ? m!.momo : null);
  put('botChats', hiddenBotChat(m) ? botOfMeta(m) : null);
  put('momoModels', momoModelOf(m));
  put('authoredInputs', m?.authored && typeof m.authored === 'object' && Object.keys(m.authored).length ? m.authored : null);
  put('segments', chat?.segments);
  return out;
}

// where saved notes go back among the turns: shared with Chrome's side panel (shared/chatNotes.mjs)
export { sameTurn, withChatNotes } from '../../shared/chatNotes.mjs';
import type { ChatAccountRecord, ChatConfig, ChatNote } from '../../shared/model/window';
export type { ChatAccountRecord, ChatConfig, ChatNote } from '../../shared/model/window';

export function mapsFromSnapshot(snap: ChatsSnapshot | null | undefined): ChatMaps {
  const maps = empty();
  // These maps are private until return: do not copy every growing map for each chat.
  for (const [id, chat] of Object.entries(snap?.chats ?? {})) updateChatMaps(maps, id, chat, false);
  return maps;
}

/**
 * What changed between two states of the maps, per chat: meta patches (only the keys that
 * changed) and segment lists (null: back to a single segment).
 */
export function chatChanges(prev: ChatMaps, next: ChatMaps) {
  const meta: Record<string, Partial<ChatMeta>> = {};
  const segments: Record<string, Segment[] | null> = {};
  for (const k of MAP_KEYS) {
    if (prev[k] === next[k]) continue;
    const a = (prev[k] ?? {}) as Record<string, unknown>;
    const b = (next[k] ?? {}) as Record<string, unknown>;
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const before = recordValue(a, id);
      const v = recordValue(b, id);
      if (before === v) continue;
      // main writes a chat's config and notes too: the window sends only what it changed, merged there onto main's (#2520)
      const [key, val] =
        k === 'chatConfig'
          ? ['configKeys', configDelta(before, v)]
          : k === 'chatNotes'
            ? ['notesAdded', notesAdded(before, v)]
            : [META_OF[k], k === 'pinned' || k === 'unread' ? !!v : k === 'navigationBookmarks' ? (v ?? []) : (v ?? null)];
      if (val === undefined || ((k === 'pinned' || k === 'unread') && !!before === val)) continue;
      let patch = recordValue(meta, id);
      if (!patch) {
        patch = {};
        setRecordValue(meta, id, patch);
      }
      (patch as Record<string, unknown>)[key] = val;
    }
  }
  if (prev.segments !== next.segments)
    for (const id of new Set([...Object.keys(prev.segments), ...Object.keys(next.segments)])) {
      const value = recordValue(next.segments, id);
      if (recordValue(prev.segments, id) !== value) setRecordValue(segments, id, value ?? null);
    }
  return { meta, segments };
}

/** A chat config's keys the window changed (`set`) or removed (`unset`); undefined when none did. */
function configDelta(before: unknown, after: unknown) {
  const d = prefsDelta(isJsonRecord(before) ? before : {}, isJsonRecord(after) ? after : {});
  return d.empty ? undefined : { set: d.set, unset: d.unset };
}

/** The notes the window added to a chat (by id); undefined when it added none. */
function notesAdded(before: unknown, after: unknown) {
  const had = new Set((Array.isArray(before) ? (before as ChatNote[]) : []).map((n) => n?.id));
  const added = (Array.isArray(after) ? (after as ChatNote[]) : []).filter((n) => !had.has(n?.id));
  return added.length ? added : undefined;
}

/** The prefs keys that changed: `set` for new or different values, `unset` for removed keys. */
export function prefsDelta(prevPrefs: object, nextPrefs: object) {
  const prev = prevPrefs as Record<string, unknown>;
  const next = nextPrefs as Record<string, unknown>;
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  for (const k of Object.keys(next)) {
    const before = recordValue(prev, k);
    if (before !== next[k] && JSON.stringify(before) !== JSON.stringify(next[k])) setRecordValue(set, k, next[k]);
  }
  for (const k of Object.keys(prev)) if (!Object.hasOwn(next, k)) unset.push(k);
  return { set, unset, empty: Object.keys(set).length === 0 && unset.length === 0 };
}

/** Another window's prefs delta applied to ours. */
export function applyPrefsDelta<T extends object>(
  prefs: T,
  d: { set?: Record<string, unknown>; unset?: string[]; binding?: { id: string; key?: string | null } },
): T {
  const out: Record<string, unknown> = { ...prefs, ...(d.set ?? {}) };
  for (const k of d.unset ?? []) delete out[k];
  if (d.binding) {
    const bindings = { ...(out.keybindings as Record<string, string | null>) };
    if (d.binding.key === undefined) delete bindings[d.binding.id];
    else Object.defineProperty(bindings, d.binding.id, { value: d.binding.key, enumerable: true, configurable: true, writable: true });
    out.keybindings = bindings;
  }
  return out as T;
}
