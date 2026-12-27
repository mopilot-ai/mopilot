// The entries that lead to Connect your phone: whether this account has Mobile Remote and how many phones it has paired, whether the sidebar banner and the first-run card were put away, and which form of the one dialog is open.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ignoring } from './ignored';
import { native } from './native';
import type { RemoteSettingsState } from './native/remoteSettings';

const DISMISSED = 'phone-banner-dismissed';
const INTRO_SEEN = 'connect-intro-seen';

/** The one pairing dialog: closed, asked for a phone, or Add a device (the phone and computer switch of Control this Mac). */
export type PairingDialog = 'closed' | 'phone' | 'device';
let dialog: PairingDialog = 'closed';
const listeners = new Set<() => void>();
const setDialog = (next: PairingDialog) => {
  if (next === dialog) return;
  dialog = next;
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const openConnectPhone = () => setDialog('phone');
export const openAddDevice = () => setDialog('device');
export const closeConnectPhone = () => setDialog('closed');
export const pairingDialog = () => dialog;
export const isConnectPhoneOpen = () => dialog !== 'closed';
export const usePairingDialog = () => useSyncExternalStore(subscribe, pairingDialog);

/** Who sees an entry: what main answers with. Signed out still has one (its dialog signs in, then shows the code); switched off has none. */
export const entryOf = (state: RemoteSettingsState | null) =>
  state?.visible
    ? {
        available: true,
        signedIn: state.signedIn,
        paired: state.devices.filter((device) => !device.retired).length,
      }
    : { available: false, signedIn: false, paired: 0 };

/** Read when it mounts, when the window comes back and when the dialog opens or closes: an invite that changes meanwhile shows the next time someone looks. */
export function usePhoneEntry() {
  const [state, setState] = useState<RemoteSettingsState | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void Promise.resolve()
        .then(() => native.remoteSettings.state())
        .then((next) => {
          if (live) setState(next);
        }, ignoring('read whether this account has Mobile Remote'));
    read();
    window.addEventListener('focus', read);
    const off = subscribe(read);
    return () => {
      live = false;
      window.removeEventListener('focus', read);
      off();
    };
  }, []);
  // `off`: main has said there are no phones here at all, which is not the same as no answer yet
  return {
    ...entryOf(state),
    answered: state !== null,
    off: state?.visible === false,
  };
}

export function phoneBannerDismissed() {
  try {
    return localStorage.getItem(DISMISSED) === '1';
  } catch {
    return false;
  }
}

export function dismissPhoneBanner() {
  try {
    localStorage.setItem(DISMISSED, '1');
  } catch (error) {
    // only a convenience: the banner comes back next time
    ignoring('remember the phone banner was dismissed')(error);
  }
}

// put away in this window even where the browser's store refuses to keep it
let introPutAway = false;
/** Whether the first-run card of Control this Mac has been answered (Get started, Later, or a first Allow connections). */
export function connectIntroSeen() {
  try {
    return localStorage.getItem(INTRO_SEEN) === '1' || introPutAway;
  } catch {
    return introPutAway;
  }
}
export function putConnectIntroAway() {
  try {
    localStorage.setItem(INTRO_SEEN, '1');
  } catch (error) {
    // only a convenience: the card comes back next time
    introPutAway = true;
    ignoring('remember the connect intro was put away')(error);
  }
  for (const fn of [...listeners]) fn();
}
export const useConnectIntroSeen = () => useSyncExternalStore(subscribe, connectIntroSeen);
