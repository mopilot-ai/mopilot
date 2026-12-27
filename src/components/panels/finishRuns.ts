// What the finish button is doing in each folder, or how its last run there ended. Kept beside the pane, not in it: a run goes on while the person looks at another chat, and they find its end when they come back.
import { useEffect, useSyncExternalStore } from 'react';

export type FinishStep = { id: 'write' | 'branch' | 'commit' | 'push' | 'pull'; label: string; state: 'run' | 'done' | 'fail' };
export type FinishFailure =
  /** something the chat's agent can fix: what happened, its details, and the message that asks for it */
  { kind: 'fix'; title: string; output: string; message: string } | { kind: 'rejected' } | { kind: 'error'; text: string };
export type FinishRun = { id: number; busy: boolean; steps: FinishStep[]; failure: FinishFailure | null };
/** How a run ended: its work done, stopped with the person already told why, or by a failure they have yet to see. */
export type FinishEnd = 'done' | 'stopped' | FinishFailure;

const LABEL = { write: 'Writing the message', branch: 'New branch', commit: 'Commit', push: 'Push', pull: 'Pull' } as const;
export const PUSH_REJECTED = 'Push rejected: the remote has newer commits.';
/** A failure in one sentence, for a person who is looking at something else. */
export const failureText = (f: FinishFailure) => (f.kind === 'fix' ? f.title : f.kind === 'rejected' ? PUSH_REJECTED : f.text);

const IDLE: FinishRun = { id: 0, busy: false, steps: [], failure: null };
const runs = new Map<string, FinishRun>();
/** How many panes show each folder now. */
const shown = new Map<string, number>();
const listeners = new Set<() => void>();
let last = 0;
const tell = () => {
  for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const runOf = (folder: string) => runs.get(folder) ?? IDLE;

/** Starts a run in `folder`: its id, or null while another one is going on there. */
export function startRun(folder: string): number | null {
  if (runOf(folder).busy) return null;
  runs.set(folder, { id: ++last, busy: true, steps: [], failure: null });
  tell();
  return last;
}

/** Whether the run `id` is still the folder's own: the person can take over from it, and a later one can follow it. */
export const goesOn = (folder: string, id: number) => runOf(folder).id === id;

function change(folder: string, id: number, next: (run: FinishRun) => FinishRun | null) {
  if (!goesOn(folder, id)) return;
  const run = next(runOf(folder));
  if (run) runs.set(folder, run);
  else runs.delete(folder);
  tell();
}

/** Shows how far a step of the run has come. */
export const markStep = (folder: string, id: number, step: FinishStep['id'], state: FinishStep['state']) =>
  change(folder, id, (run) => ({
    ...run,
    steps: run.steps.some((s) => s.id === step)
      ? run.steps.map((s) => (s.id === step ? { ...s, state } : s))
      : [...run.steps, { id: step, label: LABEL[step], state }],
  }));

/** Ends a run: the step it stopped at and the failure stay to be read, a run that did its work leaves nothing. */
export const endRun = (folder: string, id: number, end: FinishEnd) =>
  change(folder, id, (run) => (end === 'done' ? null : { ...run, busy: false, failure: end === 'stopped' ? null : end }));

/** Forgets what the folder shows; a run still going on there is given up: it stops before its next step. */
export function clearRun(folder: string) {
  if (runs.delete(folder)) tell();
}

/** Whether a pane shows this folder's run now; without one, how it ended is told in passing. */
export const runShown = (folder: string) => shown.has(folder);

/** The folder's run as a pane shows it. How it ended is gone once the pane that showed it is. */
export function useFinishRun(folder: string): FinishRun {
  useEffect(() => {
    shown.set(folder, (shown.get(folder) ?? 0) + 1);
    return () => {
      const left = shown.get(folder)! - 1;
      if (left) return void shown.set(folder, left);
      shown.delete(folder);
      if (!runOf(folder).busy) clearRun(folder);
    };
  }, [folder]);
  return useSyncExternalStore(subscribe, () => runOf(folder));
}
