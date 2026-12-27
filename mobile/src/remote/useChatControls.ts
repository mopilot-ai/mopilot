// The open chat's controls (its menus, agents and what this Mac lets the phone change), read once and again after a change, for the header's ⋯ and the composer's model pill alike.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { afterTransition } from '../transition';
import type { Owned } from './client';
import { loadChatControls, pendingAgentSwitch, queuedSwitch, switchEpoch, watchAgentSwitch, type ChatControls } from './controls';

/** A pick the person made in the chat's model sheet, shown on the controls until the Mac's own read-back replaces it. */
type Pick = {
  apply: (controls: ChatControls) => ChatControls;
  /** The Mac answered the pick (accepted); a refused pick is not kept. */
  settled: boolean;
  /** The first read of the controls that counts as the Mac's read-back: one that began at or after this count of reads. */
  from: number;
  /** Which pick this is: an answer to an earlier one (a sheet left meanwhile) cannot settle or take back a later one. */
  token: number;
  /** The pick this one was shown on top of, which a refusal of this one brings back. */
  base?: Pick;
};
const picks = new Map<string, Pick>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((watch) => watch());
let tokens = 0;

/**
 * What a pick shows before the Mac answers (#4986). The write's answer carries no controls on any Mac or Host, so the pick is an overlay
 * on the controls the phone last read: it goes when the Mac refuses it, or when a read that began after the Mac accepted it lands.
 * A read that began earlier cannot take it away, and a second pick shows on top of one still waiting for its read-back; refused, it
 * leaves that one showing.
 */
export const optimistic = {
  get: (chatId: string) => picks.get(chatId),
  /** Shows a pick; the token it returns is what its answer settles it with. */
  show(chatId: string, apply: Pick['apply']): number {
    const before = picks.get(chatId);
    const token = ++tokens;
    picks.set(chatId, {
      apply: before ? (c) => apply(before.apply(c)) : apply,
      settled: false,
      from: Infinity,
      token,
      ...(before && { base: before }),
    });
    changed();
    return token;
  },
  settle(chatId: string, token: number, saved: boolean) {
    const pick = picks.get(chatId);
    if (pick?.token !== token) return;
    if (saved) picks.set(chatId, { ...pick, settled: true });
    else if (pick.base) picks.set(chatId, pick.base);
    else picks.delete(chatId);
    changed();
  },
  /** The controls are being read again: a read with this count or a later one is the Mac's answer to a settled pick. */
  after(chatId: string, count: number) {
    const pick = picks.get(chatId);
    if (pick?.settled && pick.from === Infinity) picks.set(chatId, { ...pick, from: count });
  },
  /** A read of the controls landed; it began as read `count`. */
  landed(chatId: string, count: number) {
    const pick = picks.get(chatId);
    if (!pick?.settled || count < pick.from) return;
    picks.delete(chatId);
    changed();
  },
  drop(chatId: string) {
    settling.delete(chatId);
    // every one is deleted: joined with `||`, the first hit would leave the rest behind
    if ([picks.delete(chatId), served.delete(chatId), carrying.delete(chatId)].includes(true)) changed();
  },
  /**
   * The Mac answered a pick with the chat's controls (a switch does): they are what the chat has now, so they show at once and no read
   * follows. A pick made on top of this one while it was out stays showing over them, until its own read-back.
   */
  serve(chatId: string, token: number, controls: ChatControls, epoch: number) {
    const pick = picks.get(chatId);
    if (pick?.token === token) picks.delete(chatId);
    if (screens.has(chatId)) served.set(chatId, { controls, epoch }); // a chat that was left reads for itself on its next visit
    changed();
  },
};
/** The chats on screen, each with how to read its controls again: a pick's answer can arrive after the screen that made it has gone. */
const screens = new Map<string, () => void>();
/** The controls a pick's answer carried, until the chat's screen has taken them in. */
const served = new Map<string, { controls: ChatControls; epoch: number }>();
/** Chats whose first message after a held move has been sent: until the Mac says the move is no longer held, the controls say it is under way. */
const carrying = new Set<string>();
/** Of those, the ones whose message has left the outbox: the next read of the chat ends the words. */
const settling = new Set<string>();
const watch = (fn: () => void) => (watchers.add(fn), () => void watchers.delete(fn));

/**
 * Null while the read is out, and when the Mac cannot list the controls (too old, or the read failed): what shows them
 * greys out, and the chat says nothing of a read the person did not ask for. A read that answers after the chat
 * changed is dropped; `reload` reads again (after a pick).
 */
/** How many notes the chat's saved rows hold: a settled switch of agent adds one, so the controls are read again when it does. */
export const notesIn = (thread: { history: { role?: unknown }[] } | null | undefined) =>
  thread?.history.filter((row) => row.role === 'note').length ?? 0;
/** What the followed session says of a move: held for the next message, being carried out (an older Mac never says so), or none. */
export type Move = 'none' | 'held' | 'settling';
export const moveIn = (thread: { session?: { pendingSwitch?: unknown; switching?: unknown } } | null | undefined): Move =>
  thread?.session?.switching ? 'settling' : thread?.session?.pendingSwitch ? 'held' : 'none';
/** Whether a turn of the followed chat is under way. */
export const runningIn = (thread: { session?: { turnStatus?: unknown } } | null | undefined) =>
  ['running', 'inProgress', 'awaitingUser'].includes(String(thread?.session?.turnStatus));
/** The waits before the read that follows a carrying message is tried again. */
const SETTLE_RETRY_MS = [300, 900];

export function useChatControls(request: Owned, chatId: string, enabled = true, notes = 0, move: Move = 'none', running = false) {
  const [state, setState] = useState<{
    chatId: string;
    controls: ChatControls;
  } | null>(null);
  // the words of a chat the phone has no controls for (a machine's own chat): the menu says so instead of asking for an update
  const [refused, setRefused] = useState<{
    chatId: string;
    words: string;
  } | null>(null);
  const [reads, setReads] = useState(0);
  const count = useRef(0);
  // what the session says now, for a read that lands later; the failed tries of a settling read, and the next one's timer
  const moving = useRef(move);
  moving.current = move;
  const tries = useRef(0);
  // the chat whose read after a change of its move has not answered yet: a failure of it is tried again
  const due = useRef<string | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // this Mac's agents as the last read got them, and when it asked (a reuse keeps the time it was asked)
  const agents = useRef<{ chatId: string; harnesses: ChatControls['harnesses']; at: number } | null>(null);
  const pick = useSyncExternalStore(watch, () => picks.get(chatId));
  const pendingAgent = useSyncExternalStore(watchAgentSwitch, () => pendingAgentSwitch(request, chatId));
  const carriedEntry = useSyncExternalStore(watch, () => served.get(chatId));
  const queued = useSyncExternalStore(watchAgentSwitch, () => queuedSwitch(request, chatId));
  const carried = carriedEntry?.controls;
  // what the last run of the read effect saw, so a move starting or ending can be told from a reload or a new chat
  const seen = useRef<unknown[] | null>(null);
  const alive = useRef(true);
  // the controls a switch's answer carried are the Mac's read-back: they show without a read of their own
  useEffect(() => {
    if (!carried) return;
    if (carried.harnesses.length && !carried.machine) agents.current = { chatId, harnesses: carried.harnesses, at: Date.now() };
    if (!carried.switching) carrying.delete(chatId);
    setState({ chatId, controls: carried });
    setRefused(null);
  }, [carried, chatId]);
  // the chat a move was in play for, until a turn's end has checked it
  const touched = useRef<string | null>(null);
  const switchingShown = useRef(false);
  const reload = useCallback(() => {
    // asked for by a sheet whose screen has gone: the chat's screen now open reads it, and with none nothing is left showing
    if (!alive.current) {
      const open = screens.get(chatId);
      return open ? open() : optimistic.drop(chatId);
    }
    count.current += 1;
    optimistic.after(chatId, count.current);
    setReads(count.current);
  }, [chatId]);
  // leaving the chat drops a pick still waiting: the next visit reads what the Mac has
  useEffect(() => {
    alive.current = true;
    screens.set(chatId, reload);
    return () => {
      alive.current = false;
      if (screens.get(chatId) === reload) screens.delete(chatId);
      clearTimeout(retry.current);
      optimistic.drop(chatId);
    };
  }, [chatId, reload]);
  useEffect(() => {
    void reads; // read again after a change
    void notes; // or after the chat's agent moved
    if (!enabled) return;
    const same = !!seen.current && [request, chatId, reads, enabled, notes].every((v, i) => v === seen.current?.[i]);
    seen.current = [request, chatId, reads, enabled, notes];
    // a move starting is no reason to read; one ending is, once its own answer (which may carry the chat's controls) has been taken in
    if (same && pendingAgent) return;
    let live = true;
    let stop: (() => void) | undefined;
    const run = () => {
      const own = served.get(chatId);
      if (same && own && own.epoch === switchEpoch(request, chatId)) return;
      // A read that began before a move of the chat started or ended, or lands while one is out, shows the chat as it was: it is dropped,
      // and the move's own answer (or the read after it) is what shows
      const began = switchEpoch(request, chatId);
      const known = agents.current?.chatId === chatId ? agents.current : null;
      loadChatControls(request, chatId, known).then(
        (controls) => {
          if (!live || pendingAgentSwitch(request, chatId) !== undefined || switchEpoch(request, chatId) !== began) return;
          // while the Mac carries the move out its menus still name the agent being left: the read at the end of it shows the chat
          // (only while the pill shows that move: a chat opened mid-way has nothing better to show)
          if (moving.current === 'settling' && switchingShown.current && !controls.switching) return;
          due.current = null;
          tries.current = 0;
          if (controls.harnesses.length && !controls.machine)
            agents.current = { chatId, harnesses: controls.harnesses, at: controls.harnesses === known?.harnesses ? known.at : Date.now() };
          // the read after the carrying message left ends "moving" whatever it says: a cancelled message leaves the move held
          const settled = settling.delete(chatId);
          if ((settled || !controls.switching) && carrying.delete(chatId)) changed();
          setState({ chatId, controls });
          setRefused(null);
          optimistic.landed(chatId, reads);
        },
        (e: unknown) => {
          // the request keeps the original refusal as the cause of its own error (ownedRequest)
          const code = (e as { cause?: { code?: string } } | null)?.cause?.code;
          if (live && code === 'unsupported') setRefused({ chatId, words: (e as Error).message });
          if (!live || !(settling.has(chatId) || due.current === chatId)) return;
          const wait = SETTLE_RETRY_MS[tries.current++];
          if (wait !== undefined) {
            retry.current = setTimeout(reload, wait);
            return;
          }
          due.current = null;
          // "moving" ends with the reads only once its message has left; one still on its way keeps it
          if (settling.delete(chatId) && carrying.delete(chatId)) changed();
        },
      );
    };
    if (same) {
      // the answer of the move that just ended is taken in right after it: look a tick later
      const timer = setTimeout(run, 0);
      stop = () => clearTimeout(timer);
    } else stop = afterTransition(run); // the first read waits for the screen to have slid in
    return () => {
      live = false;
      stop?.();
    };
  }, [request, chatId, reads, enabled, notes, pendingAgent, reload]);
  const sending = useSyncExternalStore(watch, () => carrying.has(chatId));
  /** The chat's message that carries a held move went out. */
  const markMoving = useCallback(() => {
    settling.delete(chatId);
    carrying.add(chatId);
    changed();
  }, [chatId]);
  /** The message that carried it is no longer on its way (waiting, refused, sent or cancelled): the pill stops saying so. */
  const clearMoving = useCallback(() => {
    settling.delete(chatId);
    if (carrying.delete(chatId)) changed();
  }, [chatId]);
  /** The message that carried it left the outbox: the controls are read again, and "moving" lasts until that read answers. */
  const settleMoving = useCallback(() => {
    tries.current = 0;
    touched.current = chatId;
    settling.add(chatId);
    reload();
  }, [chatId, reload]);
  // the session's word on a move changed: read what the Mac did, unless a move of this phone's own is out and will answer
  const was = useRef({ chatId, move, running });
  useEffect(() => {
    const before = was.current;
    was.current = { chatId, move, running };
    if (before.chatId !== chatId) return;
    let need = false;
    if (before.move !== move) {
      // gone: carried out or called off. Held: read it after a failed try, or when the pill does not say so. Settling: wait
      need = move === 'none' || (move === 'held' && (before.move === 'settling' || !switchingShown.current || touched.current === chatId));
      touched.current = chatId;
    }
    if (before.running && !running && touched.current === chatId) {
      // an older Mac does not say it is carrying a move out, so a read made meanwhile is checked once the turn is over
      touched.current = null;
      need = true;
    }
    if (!need || pendingAgentSwitch(request, chatId)) return;
    tries.current = 0;
    due.current = chatId;
    reload();
  }, [request, chatId, move, running, reload]);
  const read = state?.chatId === chatId ? state.controls : null;
  switchingShown.current = read?.switching === true;
  // what the person picked shows over what was read, marked while the Mac has not answered
  const shown = useMemo(
    () =>
      read && pick
        ? {
            ...pick.apply(read),
            ...(!pick.settled && { saving: true as const }),
            asRead: { agent: read.harness?.id, held: read.switching },
          }
        : read,
    [read, pick],
  );
  // a move waiting its turn behind another pick shows from its tap, as one being confirmed
  const asked = useMemo(
    () =>
      read && shown && queued
        ? { ...queued.apply(shown), saving: true as const, asRead: shown.asRead ?? { agent: read.harness?.id, held: read.switching } }
        : shown,
    [read, shown, queued],
  );
  const withSending = useMemo(() => (asked && sending && asked.switching ? { ...asked, sending: true as const } : asked), [asked, sending]);
  return {
    controls: withSending,
    pendingAgent,
    reload,
    markMoving,
    clearMoving,
    settleMoving,
    unsupported: refused?.chatId === chatId ? refused.words : null,
  };
}
