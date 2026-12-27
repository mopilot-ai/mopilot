// The Bots page's data: main's whole view of the bots, reloaded when main says something changed, plus the small calls the page makes. One snapshot is shared by the sidebar and the page.
import { useSyncExternalStore } from 'react';
import { useFlag } from '../../lib/flags';
import { native } from '../../lib/native';
import { errorText, ignoring } from '../../lib/ignored';
import { toast } from '../../store/core';
import { rememberMolly } from '../../lib/mollyNow';
import type { MollyBot, MollyItem, MollyState } from '../../../shared/model/molly';

export interface MollySnapshot {
  state: MollyState | null;
  loading: boolean;
}

let snapshot: MollySnapshot = { state: null, loading: false };
const listeners = new Set<() => void>();
let started = false;

function publish(next: MollySnapshot) {
  snapshot = next;
  rememberMolly(next.state);
  for (const listener of listeners) listener();
}

/** Reloads the whole page; failures leave the last good view and are shown when the page is open. */
export async function refreshMolly(): Promise<void> {
  if (!native.molly) return;
  publish({ ...snapshot, loading: true });
  try {
    publish({ state: await native.molly.state(), loading: false });
  } catch (error) {
    publish({ state: { ok: false, error: { code: 'failed', message: errorText(error) } }, loading: false });
  }
}

function start() {
  if (started) return;
  started = true;
  if (!native.molly) return;
  native.molly.onChanged(() => void refreshMolly());
  // a request one bot holds for another lives in the peer message journal
  native.peer?.onChanged(() => void refreshMolly());
  // main answers "off" while the flag is off and never says when it turns on: a flag switched on (or off) while the app
  // runs reloads the view, so the sidebar shows the bots without a restart
  let on = native.flags?.isEnabled?.('molly') === true;
  native.flags?.onChanged?.(() => {
    const now = native.flags.isEnabled('molly') === true;
    if (now === on) return;
    on = now;
    void refreshMolly();
  });
  void refreshMolly();
}

/** The page's snapshot; the first call starts following main's changes. */
export function useMollyState(): MollySnapshot {
  start();
  return useSyncExternalStore(
    (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    () => snapshot,
  );
}

/** Whether the feature flag shows any of it. */
export const useMollyEnabled = () => useFlag('molly');

/** One call to main, with a failed one shown as a toast; the error still reaches the caller's catch when it has one. */
export async function mollyCall<T>(run: () => Promise<T>, what = 'That did not work'): Promise<T> {
  try {
    return await run();
  } catch (error) {
    toast(`${what}: ${errorText(error)}`, 'error');
    throw error;
  }
}

/** The selected bot from the route, or the first one main lists. */
export function selectedBot(state: MollyState | null, id: string | undefined): MollyBot | null {
  if (!state?.ok || !state.bots.length) return null;
  return state.bots.find((b) => b.id === id) ?? state.bots[0];
}

/** The item an item event belongs to, for an Activity row's title. */
export const itemOfEvent = (bot: MollyBot, item: number | undefined): MollyItem | null =>
  item === undefined ? null : (bot.items.find((i) => i.number === item) ?? bot.closed.find((i) => i.number === item) ?? null);

/** The page's first load, for a test or a caller outside React. */
export const loadBots = () => {
  start();
  return refreshMolly().catch(ignoring('load the bots'));
};
