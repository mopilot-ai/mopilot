// Whether MoMo exists for this account, for the app's components and shortcuts: main's answer as src/lib/momoAccess.ts follows it, false until there is one, so nothing of MoMo renders for an account that wasn't invited.
import { useEffect, useSyncExternalStore } from 'react';
import { followMomoAccess, momoAccess, onMomoAccess, type MomoAccess } from './momoAccess';

/** Main's answer and whether it has given one yet; the first call starts following it. */
export function useMomoAccess(): MomoAccess {
  useEffect(() => void followMomoAccess(), []);
  return useSyncExternalStore(onMomoAccess, momoAccess);
}

/** Whether MoMo is allowed right now, for code outside React (false until main has answered). */
export function momoAllowedNow(): boolean {
  void followMomoAccess();
  return momoAccess().allowed;
}

/** Whether MoMo exists now (false until main has answered). */
export function useMomoAllowed(): boolean {
  return useMomoAccess().allowed;
}
