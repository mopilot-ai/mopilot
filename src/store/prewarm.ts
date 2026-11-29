// The new-chat composer's prewarm (#1664). While Home shows a new chat, this tells main what that chat's first send
// would start (electron/session/contract/prewarm.cjs), and that send takes it. Each family's spec comes from the same folder
// and params the send uses. Main works out the rest itself (account, model, permission), and says what the warmed
// session's context holds before any message (useNewChatContext).
import { useSyncExternalStore } from 'react';
import { native } from '../lib/native';
import { contextReading, type ContextReading } from './contextUsage';
import { noteIgnored } from '../lib/ignored';
import type { HarnessFamily } from '../harness/family';
import type { AppState } from '../store/state';
import { get, useStore } from './core';
import { newChatBasic, newChatFamily, newChatWorktreeOn } from './chats';
import { codexThreadParams, newChatBase } from './projects';

/** What a new chat's first send would start: its harness kind, and the folder or thread/start params where known. */
export type PrewarmSpec = { kind: string; cwd?: string; params?: ReturnType<typeof codexThreadParams> | null };

/** A shown composer tells main again this often, so main keeps what it warmed (it lets an entry go after 3 minutes). */
export const HEARTBEAT_MS = 60_000;
/** Changes settle this long before main hears of them: typing a folder or flipping a picker warms once. */
export const SETTLE_MS = 250;

/** The folder the send runs in when it is known now: not one it makes itself (a projectless chat, a worktree). */
function knownFolder(s: AppState): { cwd: string; codexProjectId: string | null } | null {
  const base = newChatBase(s);
  // a picked workspace is there already: the send runs in it
  if (base.cwd && s.newChatWorkspace?.root === base.cwd)
    return { cwd: s.newChatWorkspace.path, codexProjectId: base.proj?.codexId ?? null };
  if (!base.cwd || (newChatWorktreeOn(s) && (base.proj || base.explicitCwd))) return null;
  return { cwd: base.cwd, codexProjectId: base.proj?.codexId ?? null };
}

/** Each family's spec: a Claude CLI needs its folder; Codex warms its app-server even without one; ACP warms its process. */
const SPECS: Record<HarnessFamily, ((s: AppState) => PrewarmSpec | null) | null> = {
  claude: (s) => {
    const f = knownFolder(s);
    return f ? { kind: 'claude', cwd: f.cwd } : null;
  },
  codex: (s) => {
    const f = knownFolder(s);
    return { kind: 'codex', params: f ? codexThreadParams(s.prefs, { cwd: f.cwd, projectId: f.codexProjectId }) : null };
  },
  acp: (s) => ({ kind: `acp:${newChatBasic(s)}` }),
  // a terminal agent starts when the user asks, never ahead of time
  terminal: null,
};

/** What this window's new chat would start now, or null (no new chat on screen, or a temporary one, which isn't warmed). */
export function prewarmSpec(s: AppState = get()): PrewarmSpec | null {
  if (s.route.name !== 'home' || s.newChatTemporary) return null;
  return SPECS[newChatFamily(s)]?.(s) ?? null;
}

/** The first send of a new Claude chat in `cwd`: `{ sid }` of the CLI main warmed for it, or `{}` to start one. */
export async function takeClaudeSession(cwd: string): Promise<{ sid?: string }> {
  const r = (await native.session.prewarmTake({ kind: 'claude', cwd }).catch((error) => {
    noteIgnored('take the prewarmed Claude Code session', error);
    return null;
  })) as { id?: unknown } | null;
  return typeof r?.id === 'string' ? { sid: r.id } : {};
}

/** A new chat's context before its first send, and where Claude Code starts auto-compacting it (null: unknown or off). */
export type NewChatContext = ContextReading & { autoCompactAt: number | null };

/**
 * What this window's new chat's warmed session holds before any message, as main last said, and the spec (JSON) it
 * was warmed for (null: nothing to show).
 */
let newChatContext: { reading: NewChatContext; spec: string } | null = null;
const contextListeners = new Set<() => void>();
function putNewChatContext(c: { used?: unknown; window?: unknown; autoCompactAt?: unknown; spec?: unknown } | null) {
  const reading = c ? contextReading(c.used, c.window) : null;
  const at = c && typeof c.autoCompactAt === 'number' && Number.isFinite(c.autoCompactAt) ? c.autoCompactAt : null;
  newChatContext = reading && c?.spec ? { reading: { ...reading, autoCompactAt: at }, spec: JSON.stringify(c.spec) } : null;
  for (const fn of contextListeners) fn();
}
/** Hear each change of the new chat's context; returns the unsubscribe. */
export function onNewChatContext(fn: () => void): () => void {
  contextListeners.add(fn);
  return () => void contextListeners.delete(fn);
}
const newChatContextNow = () => newChatContext;

/**
 * The new chat's context before its first send, as Claude Code shows it: what the session warmed for it holds (system
 * prompt, tools, memory files). Null when `on` is false, while nothing is warm or ready, on harnesses that can't say
 * before a turn, and as soon as the composer would start something else (another folder or harness) than what was
 * warmed, before main has let that go.
 */
export function useNewChatContext(on: boolean): NewChatContext | null {
  const warmed = useSyncExternalStore(onNewChatContext, newChatContextNow, newChatContextNow);
  const spec = useStore((s) => (on && warmed ? JSON.stringify(prewarmSpec(s)) : null));
  return warmed && spec === warmed.spec ? warmed.reading : null;
}

/** The slices a spec reads: a change in any of them may change what the new chat would start. */
const inputsOf = (s: AppState) => [
  s.route,
  s.prefs,
  s.newChatCwd,
  s.newChatProjectId,
  s.newChatWorktree,
  s.newChatWorkspace,
  s.newChatTemporary,
  s.savedProjects,
  s.threadOrder,
  // which harness the new chat runs on: Codex's connection, Claude's status, the basic harnesses' admission
  s.conn,
  s.claude.status,
  s.basicHarnesses,
  s.claudeAccounts,
  s.accounts,
];
/**
 * The picks main works a new Claude chat's warm key out from beyond the spec (model, effort, fast, permission, binary,
 * login): a change keeps the spec's text but changes what the send would start. Only these: a whole slice also holds
 * readings that change on their own (plan usage), and resending on each would keep main's entry from going idle.
 * Settings only main holds (billing, the gateway) are caught by the heartbeat.
 */
const settingsOf = (s: AppState) => [s.prefs.claudeSelection, s.prefs.permission, s.prefs.claudeBin, s.claudeAccounts.active];

/**
 * Follow this window's new-chat composer. A spec goes to main when it or anything it is worked out from changes (a
 * model or login picked keeps the spec's text but changes what main warms: main re-keys at once, so the composer
 * never shows a reading of a CLI its send won't take), and again every HEARTBEAT_MS while the window is in front.
 * Leaving Home sends null, so main lets go of what it warmed.
 * @returns the unsubscribe (tests)
 */
export function startPrewarm() {
  let sent: string | null = null;
  let sentAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** a pick changed since the last send (settingsOf): the same spec goes again, so main works out its key afresh */
  let changed = false;
  const flush = () => {
    timer = undefined;
    const s = get();
    const spec = prewarmSpec(s);
    const text = JSON.stringify(spec);
    // the same spec again only while the window is in front: after a pick changed, or as the heartbeat. A window left
    // behind lets main's entry go idle; a pick made meanwhile (in another window) goes when it comes to the front.
    if (text === sent && !(spec && s.focused && (changed || Date.now() - sentAt >= HEARTBEAT_MS))) return;
    changed = false;
    sent = text;
    sentAt = Date.now();
    native.session.prewarm(spec);
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, SETTLE_MS);
  };
  let last = inputsOf(get());
  let settings = settingsOf(get());
  let focused = get().focused;
  const stopContext = native.session.onPrewarmContext(putNewChatContext);
  const stop = useStore.subscribe((s) => {
    const next = inputsOf(s);
    const nextSettings = settingsOf(s);
    if (nextSettings.some((v, i) => v !== settings[i])) changed = true;
    // coming to the front sends a heartbeat when one is due
    if (next.every((v, i) => v === last[i]) && s.focused === focused) return;
    last = next;
    settings = nextSettings;
    focused = s.focused;
    schedule();
  });
  const beat = setInterval(schedule, HEARTBEAT_MS);
  schedule();
  return () => {
    stop();
    stopContext();
    putNewChatContext(null);
    clearInterval(beat);
    clearTimeout(timer);
  };
}
