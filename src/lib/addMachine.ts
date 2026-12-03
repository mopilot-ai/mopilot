// Whether the Add a machine sheet is open: one place every entry (the host chip's Add machine…, Settings › Machines) opens, so the sheet is the same wherever it starts.
import { useEffect, useSyncExternalStore } from 'react';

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

let holders = 0;
/** Marks an add as working though no dialog may show it (an install behind a closed sheet, a linked folder being checked), until the returned release. */
export function holdAdd(): () => void {
  holders++;
  return () => void holders--;
}
/** Whether any add is working: with any dialog on screen, what makes a connections link change nothing (ConnectionLinks.tsx). */
export const addHeld = () => holders > 0;
/** `holdAdd` for as long as `held` is true and the component is mounted. */
export const useHoldAdd = (held: boolean) => useEffect(() => (held ? holdAdd() : undefined), [held]);

/** What a connections link asks the sheet to fill in (shared/connectionLink.mjs): '' for no machine or no folder. */
export type LinkedAdd = { destination: string; folder: string; activate: boolean };
let linked: LinkedAdd | null = null;
const tell = () => {
  for (const fn of [...listeners]) fn();
};
/** The sheet opens with a link's fields filled in; nothing is added until the person clicks Add. */
export const openLinkedAdd = (next: LinkedAdd) => {
  linked = next;
  setOpen(true);
  tell();
};
/** The sheet has read the link. */
export const takeLinkedAdd = () => {
  linked = null;
  tell();
};
export const useLinkedAdd = () => useSyncExternalStore(subscribe, () => linked);
export const useAddMachineOpen = () => useSyncExternalStore(subscribe, () => open);
