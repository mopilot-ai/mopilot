// Tells the Mac's relay connection about the machine's sleep, wake and network: a sleeping Mac says so before it goes, and every wake, screen unlock or return of the network opens a fresh connection at once instead of waiting for the silent old one to be noticed.

const ONLINE_POLL_MS = 3000;

/**
 * @param {object} o
 * @param {{ getSystemIdleState?(threshold: number): string, on(event: string, cb: () => void): unknown, removeListener(event: string, cb: () => void): unknown } | null | undefined} o.powerMonitor Electron's
 * @param {() => { setPresence(state: 'online' | 'sleeping'): void, reconnect(now?: boolean): void } | null} o.relay the running relay client, null while Mobile Remote is off
 * @param {() => boolean} [o.isOnline] Electron's `net.isOnline`; omitted, the network is not watched
 * @returns {{ stop(): void }}
 */
function watchRelayPower({ powerMonitor, relay, isOnline }) {
  // Set by `suspend`. A dark wake (Power Nap, maintenance) runs the app and the network without a person there, and macOS gives it no
  // `resume` (NSWorkspaceDidWake is a full-wake signal; Apple DTS: dark wake is not "On"), so the Mac stays `sleeping` until a person is
  // seen: the screen unlocked, or input (`active`) after a `resume`. The relay then keeps it "sleeping" instead of raising machineOffline.
  let asleep = false;
  // only a clear "nobody" keeps it asleep: a platform with no `unlock-screen` (Linux) or no idle state (`unknown`, or no such method) has no
  // other way to say a person is back, and a Mac that stays "sleeping" for good is worse than one that is briefly "online" on a dark wake
  const present = () => {
    const idle = powerMonitor?.getSystemIdleState?.(5);
    return idle !== 'idle' && idle !== 'locked';
  };
  const suspend = () => {
    asleep = true;
    relay()?.setPresence('sleeping');
  };
  /** @param {boolean} person whether a person is known to be there */
  const wake = (person) => {
    const r = relay();
    if (person || present()) asleep = false;
    if (!asleep) r?.setPresence('online');
    r?.reconnect(true);
  };
  const back = () => wake(false);
  const unlocked = () => wake(true);
  powerMonitor?.on('suspend', suspend);
  powerMonitor?.on('resume', back);
  powerMonitor?.on('unlock-screen', unlocked);
  let was = isOnline ? isOnline() : true;
  const poll = isOnline
    ? setInterval(() => {
        const now = isOnline();
        if (now && !was) back();
        // input after a dark wake: the person is there now
        else if (asleep && present()) wake(true);
        was = now;
      }, ONLINE_POLL_MS)
    : null;
  poll?.unref?.();
  return {
    stop() {
      powerMonitor?.removeListener('suspend', suspend);
      powerMonitor?.removeListener('resume', back);
      powerMonitor?.removeListener('unlock-screen', unlocked);
      if (poll) clearInterval(poll);
    },
  };
}

module.exports = { watchRelayPower, ONLINE_POLL_MS };
