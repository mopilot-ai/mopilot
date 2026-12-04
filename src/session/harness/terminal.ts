// Terminal chats as this window sees them (docs/terminal-chats.md): main's terminals (every window shares them), their
// chat rows, and a terminal view onto one. A row's status comes from its agent's hooks (working, waiting) and nothing
// else: an agent without hooks reads as idle while it runs, never as working.
import { create } from 'zustand';
import { native } from '../../lib/native';
import type { TerminalAgentOffer, TerminalView } from '../../lib/native/terminalChats';
import type { TermTransport } from '../terminalTransport';
import type { Thread } from '../../store/types';
import { get as getState, patchRuntime, set as setState, toast, upsertThread } from '../../store/core';
import { acpThread } from '../../harness/acpSessions';
import { rememberChatProject, unhideFolder } from '../../store/projects';
import { beginThreadVisibilityRead } from '../../store/archiveOwnership';
import { noteTerminalLabel } from '../../harness/terminalLabels';
import { errorText, ignoring } from '../../lib/ignored';
import { currentNativeId } from '../../harness/ownership';

export type { TerminalAgentOffer, TerminalView };

export const useTerminalChats = create<{
  /** by segment key */
  views: Record<string, TerminalView>;
  /** the agents a new terminal chat can run, once asked (the composer's + menu) */
  agents: TerminalAgentOffer[] | null;
}>(() => ({ views: {}, agents: null }));

/** The terminal segment a chat shows now: its current segment's key. */
export const terminalKeyOf = (chatId: string, s = getState()) => currentNativeId(s.segments[chatId], chatId);

/**
 * What a terminal's chat row reads: working or waiting only as its agent's hooks said, while its process runs; anything
 * else (no hooks, done, ended, not started since MoPilot started) is idle.
 */
export function threadStatusOf(view: Pick<TerminalView, 'process' | 'status'>): Thread['status'] {
  if (view.process !== 'running') return { type: 'idle' } as Thread['status'];
  if (view.status === 'working') return { type: 'active', activeFlags: [] } as unknown as Thread['status'];
  if (view.status === 'waiting') return { type: 'active', activeFlags: ['waitingOnUserInput'] } as unknown as Thread['status'];
  return { type: 'idle' } as Thread['status'];
}

/** Take main's view of a terminal: its label for every list that names it, and its chat row's status. */
export function adoptTerminal(view: TerminalView) {
  noteTerminalLabel(view.key, view.label);
  useTerminalChats.setState((s) => ({ views: { ...s.views, [view.key]: view } }));
  setState((s) => {
    const t = s.threads[view.chatId];
    // a chat whose current segment is another (it went back to a structured chat) keeps that segment's status
    if (!t || terminalKeyOf(view.chatId, s) !== view.key) return {};
    return { threads: { ...s.threads, [view.chatId]: { ...t, status: threadStatusOf(view), name: t.name ?? view.title ?? view.label } } };
  });
}

/** A chat row for a terminal started in terminal mode (its key is its chat id). */
const rowOf = (v: TerminalView): Thread =>
  ({
    ...acpThread({ id: v.key, cwd: v.cwd, name: v.title ?? v.label, createdAt: v.createdAt, updatedAt: v.updatedAt }),
    status: threadStatusOf(v),
  }) as Thread;

/** Terminal chats from main's list into the sidebar (the archived ones stay out). */
export async function loadTerminalThreads() {
  const visible = beginThreadVisibilityRead();
  try {
    const list = await native.terminalChats.list();
    const archived = getState().claudeArchived;
    for (const v of list) noteTerminalLabel(v.key, v.label);
    useTerminalChats.setState((s) => ({ views: { ...s.views, ...Object.fromEntries(list.map((v) => [v.key, v])) } }));
    setState((s) => {
      const threads = { ...s.threads };
      const order = [...s.threadOrder];
      for (const v of list) {
        if (v.chatId !== v.key || archived[v.key] || !visible.allows(v.key)) continue;
        const prev = threads[v.key];
        threads[v.key] = prev ? { ...prev, status: threadStatusOf(v), name: prev.name ?? v.title ?? v.label } : rowOf(v);
        if (!order.includes(v.key)) order.push(v.key);
      }
      return { threads, threadOrder: order };
    });
    for (const v of list) if (v.chatId === v.key) patchRuntime(v.key, () => ({ loaded: true, loading: false }));
  } catch (e) {
    console.warn('terminal chats', e);
  } finally {
    visible.finish();
  }
}

/** Terminal chats that are archived (Settings → Archived chats); rejects when main can't list them. */
export async function archivedTerminalThreads(): Promise<Thread[]> {
  const archived = getState().claudeArchived;
  return (await native.terminalChats.list()).filter((v) => v.chatId === v.key && archived[v.key]).map(rowOf);
}

let started = false;
/** Follow main's terminals: each change of one comes to every window. */
export function startTerminal() {
  if (started) return;
  started = true;
  native.terminalChats.onState(adoptTerminal);
  loadTerminalThreads().catch(ignoring('list the terminal chats at startup'));
}

/** The agents a new terminal chat can run, asked again each time the + menu opens (one installed since shows up). */
export async function refreshTerminalAgents() {
  try {
    useTerminalChats.setState({ agents: await native.terminalChats.agents() });
  } catch (e) {
    ignoring('list the terminal agents')(e);
  }
}

/** The size each terminal's view last had, so Start again starts its agent at it. */
const sizes = new Map<string, { cols: number; rows: number }>();

/**
 * Start a terminal's agent (the user asked: a new chat, Start again, or Resume session to reopen the agent's own session
 * its hooks named). Says why when it could not start.
 */
export async function startTerminalAgent(key: string, { resume = false } = {}): Promise<boolean> {
  try {
    const r = await native.terminalChats.start(key, { ...sizes.get(key), resume });
    if (!r.ok) return toast(r.error, 'error'), false;
    adoptTerminal(r.view);
    return true;
  } catch (e) {
    toast(`Couldn't start the terminal: ${errorText(e)}`, 'error');
    return false;
  }
}

/** A new chat running `agent` in a terminal in `cwd`; its agent starts now. With `machine` the agent runs on that machine over ssh, in its folder there. Throws when main can't make it. */
export async function startTerminalThread(o: {
  cwd: string;
  projectId?: string | null;
  agent: string;
  machine?: { name: string; target: string; folder: string };
}): Promise<string> {
  unhideFolder(o.cwd);
  const key = `terminal:${o.agent}:${crypto.randomUUID()}`;
  const made = await native.terminalChats.create(key, { cwd: o.cwd, ...(o.machine ? { machine: o.machine } : {}) });
  if (!made.ok) throw new Error(made.error);
  upsertThread({ ...rowOf(made.view), projectId: o.projectId ?? null } as Thread, true);
  adoptTerminal(made.view);
  rememberChatProject(key, o.projectId);
  patchRuntime(key, () => ({ loaded: true, loading: false }));
  // cannot reject: it says itself why the agent didn't start, and the chat's view offers Start again
  void startTerminalAgent(key);
  return key;
}

/** End the agent's process of a chat's current terminal (Stop, or archiving the chat). */
export async function stopTerminal(chatId: string): Promise<boolean> {
  return native.terminalChats.stop(terminalKeyOf(chatId));
}

/** Name a chat started in a terminal; false when main has no such terminal, a rejection when it couldn't say. */
export function renameTerminal(key: string, name: string): Promise<boolean> {
  return native.terminalChats.rename(key, name);
}

/**
 * A terminal view onto a terminal main owns: the output it kept (its saved scrollback after a restart), then what
 * follows, each byte once (data events carry the terminal's output length, so a chunk the kept output already holds is
 * cut, and one that came before it was read waits). Closing the view leaves the agent running.
 */
export const terminalTransport =
  (key: string): TermTransport =>
  (_tab, size, on) => {
    let alive = true;
    /** how much of the terminal's output the view has; -1 until the kept output is in */
    let end = -1;
    const early: { data: string; end: number }[] = [];
    sizes.set(key, size);
    const take = (e: { data: string; end: number }) => {
      if (e.end <= end) return;
      on.data(e.data.slice(Math.max(0, e.data.length - (e.end - end))));
      end = e.end;
    };
    const off = native.terminalChats.onData((e) => {
      if (e.key !== key) return;
      if (end < 0) early.push(e);
      else take(e);
    });
    native.terminalChats.attach(key).then(
      (a) => {
        if (!alive) return;
        if (!a) return on.error('This terminal chat is gone');
        end = a.end;
        on.data(a.output);
        for (const e of early.splice(0)) take(e);
        native.terminalChats.resize(key, size.cols, size.rows);
      },
      (e) => alive && on.error(errorText(e)),
    );
    return {
      write: (d) => native.terminalChats.write(key, d),
      resize: (cols, rows) => {
        sizes.set(key, { cols, rows });
        native.terminalChats.resize(key, cols, rows);
      },
      close: () => {
        alive = false;
        off();
      },
    };
  };
