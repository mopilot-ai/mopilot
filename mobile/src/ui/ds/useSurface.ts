// Which surface the glass and cards must take: solid (Reduce Transparency or Increase Contrast) and strong (Increase Contrast); one subscription for the whole app, read once at start and followed while it runs.
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

export type Surface = { solid: boolean; strong: boolean };

let reduceTransparency = false;
let increaseContrast = false;
// One object per state: useSyncExternalStore compares snapshots by identity, so a read with no change must return the same object.
let snapshot: Surface = { solid: false, strong: false };
const listeners = new Set<() => void>();
let started = false;

/** The surface for the two system settings: either one makes glass solid, only Increase Contrast also strengthens lines and text. */
export const surfaceOf = (transparencyReduced: boolean, contrastIncreased: boolean): Surface => ({
  solid: transparencyReduced || contrastIncreased,
  strong: contrastIncreased,
});

const publish = () => {
  const next = surfaceOf(reduceTransparency, increaseContrast);
  if (next.solid === snapshot.solid && next.strong === snapshot.strong) return;
  snapshot = next;
  for (const listener of listeners) listener();
};

const start = () => {
  if (started) return;
  started = true;
  void AccessibilityInfo.isReduceTransparencyEnabled().then((on) => {
    reduceTransparency = on;
    publish();
  });
  void AccessibilityInfo.isDarkerSystemColorsEnabled().then((on) => {
    increaseContrast = on;
    publish();
  });
  // The subscriptions live as long as the app: removing them with the last component would drop a change made while no screen shows.
  AccessibilityInfo.addEventListener('reduceTransparencyChanged', (on) => {
    reduceTransparency = on;
    publish();
  });
  AccessibilityInfo.addEventListener('darkerSystemColorsChanged', (on) => {
    increaseContrast = on;
    publish();
  });
};

const subscribe = (listener: () => void) => {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const read = () => snapshot;

/** Whether glass must be solid and whether lines and text must be stronger; every caller shares the one subscription. */
export function useSurface(): Surface {
  return useSyncExternalStore(subscribe, read, read);
}
