// Whether the Add a machine sheet is open: one place every entry (the host chip's Add machine…, Settings › Machines) opens, so the sheet is the same wherever it starts.
import { useSyncExternalStore } from 'react';

let open = false;
/** Where the sheet opens: its list, or Any network (Add by command) for a machine with no ssh from here. */
let startOn: 'list' | 'any' = 'list';
const listeners = new Set<() => void>();
const setOpen = (next: boolean) => {
  if (next === open) return;
  open = next;
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const openAddMachine = () => setOpen(true);
/** The sheet on Any network: the one command to run on a machine there is no ssh to (a Host to install again, #5840). */
export const openAddByCommand = () => {
  startOn = 'any';
  setOpen(true);
};
/** Where the sheet starts this time it opens (read once, then back to its list). */
export const takeStartOn = () => {
  const on = startOn;
  startOn = 'list';
  return on;
};
export const closeAddMachine = () => setOpen(false);
export const useAddMachineOpen = () => useSyncExternalStore(subscribe, () => open);
