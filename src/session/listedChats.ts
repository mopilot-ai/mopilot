// Which chats the sidebar's lists leave out: a snoozed chat with the sessions it started (they are in the Snoozed row, sidebar/SnoozedSection.tsx), and the chats of machines the person hid (never the ones on screen), which counts only while the Show machines menu can be shown.
import { createContext, useCallback, useMemo } from 'react';
import type { OrchestrationView } from '../../shared/orchestration';
import { isSnoozed, type Snooze } from '../../shared/snooze.mjs';
import { useStore } from '../store/core';
import { visibleChats } from '../store/split';
import type { AppState } from '../store/state';
import { segmentNatives } from '../store/chats';
import { isOwnChat } from '../lib/botChats';
import { useHostAccess } from '../lib/host';
import { machineOfChat, useHostChats } from '../lib/hostChats';
import { useHostMachines } from '../lib/hostMachines';
import { machineEntry, machineHidden } from '../lib/machineFilter';
import { parentIn } from '../lib/sidebarFamilies';

const NONE: ReadonlySet<string> = new Set();
const NO_MACHINES: readonly string[] = [];

/** The chats left out of the lists, for the rows below the sidebar that nest and unfold them. */
export const AbsentChats = createContext<ReadonlySet<string>>(NONE);

/** The Show machines menu is offered: Host is available and there is a machine besides this Mac. */
export function useMachineMenu(): boolean {
  const allowed = useHostAccess();
  const { machines } = useHostMachines();
  return allowed && machines.length > 0;
}

/** The hidden machines that apply now: none while there is no menu to bring them back with, or when they are all there is. */
export function useHiddenMachines(): readonly string[] {
  const allowed = useHostAccess();
  const { machines } = useHostMachines();
  const hidden = useStore((s) => s.prefs.hiddenMachines ?? NO_MACHINES);
  if (!allowed || !machines.length) return NO_MACHINES;
  return ['', ...machines.map((m) => m.id)].every((id) => hidden.includes(machineEntry(id))) ? NO_MACHINES : hidden;
}

type Window = {
  chatSnooze?: Record<string, Snooze>;
  threads: Record<string, unknown>;
  momoChats?: Readonly<Record<string, string>>;
  botChats?: Readonly<Record<string, string>>;
};

/** A selector's answer kept while its inputs are the same, and the same set while what is in it is. */
function held<A extends unknown[]>(read: (...inputs: A) => ReadonlySet<string>) {
  let inputs: unknown[] = [];
  let value = NONE;
  return (...next: A) => {
    if (next.length === inputs.length && next.every((x, i) => x === inputs[i])) return value;
    inputs = next;
    const found = read(...next);
    if (found.size !== value.size || [...found].some((id) => !value.has(id))) value = found;
    return value;
  };
}

/** Each snoozed chat this window lists, and every chat that one of them started, at any depth. */
export const snoozedAway = held(
  (
    view: OrchestrationView,
    snoozes: Window['chatSnooze'],
    threads: Window['threads'],
    momoChats: Window['momoChats'],
    botChats: Window['botChats'],
  ) => {
    const listed = (id: string) => !!threads[id] && !isOwnChat(momoChats, botChats, id);
    const snoozed = (id: string) => isSnoozed(snoozes?.[id]) && listed(id);
    const away = new Set(Object.keys(snoozes ?? {}).filter(snoozed));
    if (!away.size) return away;
    for (const id of Object.keys(view.children).filter(listed)) {
      const seen = new Set([id]);
      // links that loop end the walk
      for (let up = parentIn(view, id); up && !seen.has(up) && listed(up); up = parentIn(view, up)) {
        if (snoozed(up)) {
          away.add(id);
          break;
        }
        seen.add(up);
      }
    }
    return away;
  },
);

/** The chats of hidden machines, except those on screen and the chats they nest under: the open chat never vanishes. */
const leftOut = held(
  (
    view: OrchestrationView,
    threads: Window['threads'],
    hidden: readonly string[],
    owners: ReturnType<typeof useHostChats>['owners'],
    status: ReturnType<typeof useHostChats>['status'],
    answered: boolean,
    onScreen: string,
  ) => {
    if (!hidden.length) return NONE;
    const kept = new Set<string>();
    for (const open of JSON.parse(onScreen) as string[])
      for (let id: string | null = open; id && !kept.has(id); id = parentIn(view, id)) kept.add(id);
    // nothing is known to be on a machine, or hidden with it, until main has said where chats run
    const out = (id: string) => !kept.has(id) && machineHidden(hidden, machineOfChat({ owners, status, answered }, id));
    return new Set(Object.keys(threads).filter(out));
  },
);

/** The chats the machine filter leaves out now. */
export function useMachineLeftOut(view: OrchestrationView): ReadonlySet<string> {
  const hidden = useHiddenMachines();
  const { owners, status, answered } = useHostChats();
  const read = useCallback(
    // the threads are read only while a machine is hidden
    (s: AppState) => leftOut(view, s.threads, hidden, owners, status, answered, hidden.length ? JSON.stringify(visibleChats(s)) : '[]'),
    [view, hidden, owners, status, answered],
  );
  return useStore(read);
}

/** The chats the sidebar's lists leave out now. */
export function useAbsentChats(view: OrchestrationView): ReadonlySet<string> {
  const out = useMachineLeftOut(view);
  const away = useStore((s) => snoozedAway(view, s.chatSnooze, s.threads, s.momoChats, s.botChats));
  return useMemo(() => (out.size ? new Set([...away, ...out]) : away), [away, out]);
}

/** Of the chats left out, those a list would otherwise hold; one answer that every list shares. */
const listedOut = held(
  (
    out: ReadonlySet<string>,
    away: ReadonlySet<string>,
    segments: AppState['segments'],
    momoChats: Window['momoChats'],
    botChats: Window['botChats'],
    threads: AppState['threads'],
    threadOrder: AppState['threadOrder'],
  ) => {
    const inside = segmentNatives(segments);
    return new Set(
      threadOrder.filter((id) => {
        const t = out.has(id) && !away.has(id) && !inside.has(id) && !isOwnChat(momoChats, botChats, id) && threads[id];
        return !!t && !t.parentThreadId && !t.ephemeral;
      }),
    );
  },
);

/** Of the chats the machine filter leaves out, those a list would otherwise hold: not archived, snoozed, a sub-agent's or a bot's. Only an empty list asks. */
export function useLeftOutListed(view: OrchestrationView, ask: boolean): ReadonlySet<string> {
  const out = useMachineLeftOut(view);
  return useStore((s) => {
    if (!ask || !out.size) return NONE;
    const away = snoozedAway(view, s.chatSnooze, s.threads, s.momoChats, s.botChats);
    return listedOut(out, away, s.segments, s.momoChats, s.botChats, s.threads, s.threadOrder);
  });
}
