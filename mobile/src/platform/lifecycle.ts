// Observe the phone leaving and returning to the foreground (and for how long it was away) and the network it is on, so the connection can be tried, checked or let go when the system knows more than the socket does.
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { startCatchUp } from '../catchUp';
import type { NetType } from '../linkTypes';

// only the network's own changes are wanted: without this the library asks a Google server every minute whether the internet is reachable
NetInfo.configure({ reachabilityShouldRun: () => false });

/** Whether the app is in front now. */
export const isActive = () => AppState.currentState === 'active';

/** The network as the system names it now. */
export function netTypeOf({ type, isConnected }: Pick<NetInfoState, 'type' | 'isConnected'>): NetType {
  if (type === 'none' || isConnected === false) return 'none';
  return type === 'wifi' || type === 'cellular' || type === 'unknown' ? type : 'other';
}

/**
 * `laterMs` holds the listener back that long; leaving again, or unsubscribing, drops it. `onNetwork` is told the network the phone is on
 * and again at every change of it; `onBackground` is told when the app is behind (a control centre pulled over it is not that).
 */
export function onForeground(
  listener: (awayMs: number) => void,
  laterMs = 0,
  onNetwork?: (net: NetType) => void,
  onBackground?: () => void,
) {
  let leftAt: number | null = null;
  let pending: ReturnType<typeof setTimeout> | null = null;
  const drop = () => {
    if (pending) clearTimeout(pending);
    pending = null;
  };
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      drop();
      leftAt ??= Date.now();
      if (state === 'background') onBackground?.();
      return;
    }
    const away = leftAt === null ? 0 : Date.now() - leftAt;
    leftAt = null;
    // back in front: the backlog of what happened meanwhile is taken in without pacing (see catchUp.ts)
    startCatchUp();
    if (!laterMs) return listener(away);
    drop();
    pending = setTimeout(() => listener(away), laterMs);
  });
  // started behind the lock screen (an answer given from a notification): nothing will say so later
  if (AppState.currentState === 'background') onBackground?.();
  // NetInfo reports the current state when a listener is added, and every change after that
  const unsubscribeNetwork = onNetwork ? NetInfo.addEventListener((state) => onNetwork(netTypeOf(state))) : null;
  return () => {
    drop();
    subscription.remove();
    unsubscribeNetwork?.();
  };
}

/** Calls back as the app leaves the screen, once per leaving: the first moment it is no longer active. */
export function onLeaving(listener: () => void) {
  let away = false;
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') away = false;
    else if (!away) {
      away = true;
      listener();
    }
  });
  return () => subscription.remove();
}

/** Resolves as the app next comes to the front. */
export const nextActive = () =>
  new Promise<void>((resolve) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      subscription.remove();
      resolve();
    });
  });
