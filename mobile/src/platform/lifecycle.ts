// Observe the phone returning to the foreground (and for how long it was away) and its network changing (Wi-Fi to cellular, a lost or regained signal), so a disconnected relay can be retried and a socket the OS left half open is replaced.
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { startCatchUp } from '../catchUp';

// only the network's own changes are wanted: without this the library asks a Google server every minute whether the internet is reachable
NetInfo.configure({ reachabilityShouldRun: () => false });

/** Whether the app is in front now. */
export const isActive = () => AppState.currentState === 'active';

/**
 * `laterMs` holds the listener back that long; leaving again, or unsubscribing, drops it.
 * `onNetwork` is told whenever the kind of network or its reachability changes (not of the state it starts in).
 */
export function onForeground(listener: (awayMs: number) => void, laterMs = 0, onNetwork?: () => void) {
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
  // NetInfo reports the current state when a listener is added; only a change after that matters
  let first = true;
  const unsubscribeNetwork = onNetwork
    ? NetInfo.addEventListener(() => {
        if (first) first = false;
        else onNetwork();
      })
    : null;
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
