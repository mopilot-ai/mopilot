// The machines a paired Mac listed, for the time it is away and sends none: what a Host chat's machine is called, and the rows and pages of the machines themselves, which stay where they are and say Offline.
import { useMemo } from 'react';
import { useMacLink, useMachines, useMachinesState } from '../macLink';
import { awayMachines, type Machine } from './machines';

/** The last list each paired Mac sent, by pair: kept in memory only, and forgotten with the account. */
const kept = new Map<string, Machine[]>();
/** The pairs whose Mac answered since that it has none (its access to machines was closed): their names still name old chats, but no row and no page comes back. */
const closed = new Set<string>();

const NONE: Machine[] = [];
/** The live machines, and those of the Mac's last list that are not among them (the phone's own paths alone are live while the Mac is away). */
function useLast() {
  const live = useMachines();
  const { listed } = useMachinesState();
  const { pairId, online } = useMacLink();
  // the Mac's own list and not the live one: a machine that only this phone has goes with the phone's path to it
  if (pairId && listed) {
    kept.set(pairId, listed);
    closed.delete(pairId);
  } else if (pairId && listed === null) closed.add(pairId);
  const last = (pairId && kept.get(pairId)) || NONE;
  const missing = useMemo(() => last.filter((m) => !live?.some((now) => now.id === m.id)), [last, live]);
  return { live, missing, online, said: listed !== undefined || closed.has(pairId ?? '') };
}
const joined = (live: Machine[] | null, more: Machine[]) => (more.length ? [...(live ?? []), ...more] : live);

/** What a machine is called: the live ones and those this pair's Mac listed last (null when it never listed one, or for another pair). */
export function useKnownMachines(): Machine[] | null {
  const { live, missing } = useLast();
  return useMemo(() => joined(live, missing), [live, missing]);
}

/**
 * What a list of computers and a machine's open page show: the live machines and, until the Mac has said over this connection what it has, those it listed last.
 * While the Mac is away they are offline, so neither a row nor a page someone reads goes away with the connection. One the Mac answers without is gone.
 */
export function useListedMachines(): Machine[] | null {
  const { live, missing, online, said } = useLast();
  return useMemo(() => (said ? live : joined(live, online ? missing : awayMachines(missing))), [live, missing, online, said]);
}

/** Forgets every pair's list: an account leaving the phone takes its machines with it. */
export const forgetMachines = () => {
  kept.clear();
  closed.clear();
};
