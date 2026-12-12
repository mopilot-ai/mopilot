// Mobile Remote and Host are open to all accounts. MoMo can use the account service's invite without asking a paired desktop.
import { useEffect, useState } from 'react';
import type { MobileRuntime } from './contracts';
import { FOREGROUND_LATER } from './foregroundLater';
import { onForeground } from './platform/lifecycle';

export type PhoneInvite = 'loading' | 'invited' | 'uninvited' | 'unknown';

export function usePhoneInvite(runtime: MobileRuntime, userId: string | undefined) {
  const [invite, setInvite] = useState<PhoneInvite>('loading');
  const [momo, setMomo] = useState<{ user: string; allowed: boolean } | null>(null);
  // whether Add a computer offers Host's tab: for every signed-in account
  const [host, setHost] = useState(false);
  useEffect(() => {
    // Host's tab is every signed-in account's, whatever the service answers (or fails to)
    setHost(!!userId);
    if (!userId) {
      setMomo(null);
      return setInvite('loading');
    }
    let live = true;
    let version = 0;
    const read = () => {
      const current = ++version;
      void Promise.resolve()
        .then(() => runtime.features())
        .then(
          (features) => {
            if (!live || current !== version) return;
            if (features) {
              // open to every signed-in account: the list no longer decides (a Mac of before the opening still enforces its invite)
              setInvite('invited');
              setMomo({ user: userId, allowed: features.includes('momo') });
            } else setInvite((was) => (was === 'loading' ? 'unknown' : was));
          },
          () => {
            if (live && current === version) setInvite((was) => (was === 'loading' ? 'unknown' : was));
          },
        );
    };
    read();
    const off = onForeground(read, FOREGROUND_LATER.invite);
    return () => {
      live = false;
      off();
    };
  }, [runtime, userId]);
  return { invite, host, momo: momo && momo.user === userId ? momo.allowed : null };
}
