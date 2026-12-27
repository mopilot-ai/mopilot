// Tells the Mac's relay connection about the machine's sleep, wake and network: a sleeping Mac says so before it goes, and every wake, screen unlock or return of the network opens a fresh connection at once instead of waiting for the silent old one to be noticed.

const { noteIgnored } = require('../ignored.cjs');

const ONLINE_POLL_MS = 3000;
/** A Mac that sleeps is asked again after so many polls whether it still does, whoever is there: macOS may have said so too early, or sent no `resume`. */
const DARK_EVERY = 5;

/**
 * @param {object} o
 * @param {{ getSystemIdleState?(threshold: number): string, on(event: string, cb: () => void): unknown, removeListener(event: string, cb: () => void): unknown } | null | undefined} o.powerMonitor Electron's, from main; nothing is wired without it
 * @param {() => { setPresence(state: 'online' | 'sleeping'): void, reconnect(now?: boolean): void } | null} o.relay the running relay client, null while Mobile Remote is off
 * @param {() => boolean} [o.isOnline] Electron's `net.isOnline`; omitted, the network is not watched
 * @param {() => Promise<boolean | null>} [o.dark] whether macOS says this is a dark wake (electron/platform/darkWake.cjs); null or omitted, it is guessed from who is there
 * @returns {{ presence(): 'online' | 'sleeping', stop(): void }} `presence`: what a relay client made now has to say first
 */
function watchRelayPower({ powerMonitor, relay, isOnline, dark }) {
  // Set by `suspend`. A dark wake (Power Nap, maintenance) runs the app and the network without a person there, and macOS gives it no
  // `resume` (NSWorkspaceDidWake is a full-wake signal; Apple DTS: dark wake is not "On") and no `suspend` when it ends. So the Mac stays
  // `sleeping` until macOS says its screen can be used again; where macOS cannot be asked, until a person is seen: the screen unlocked, or
  // input (`active`) after a `resume`. The relay then keeps it "sleeping" instead of raising machineOffline.
  let asleep = false;
  let stopped = false;
  // the last thing that happened: an answer about an earlier moment changes nothing
  let turn = 0;
  // only a clear "nobody" keeps it asleep: a platform with no `unlock-screen` (Linux) or no idle state (`unknown`, or no such method) has no
  // other way to say a person is back, and a Mac that stays "sleeping" for good is worse than one that is briefly "online" on a dark wake
  const present = () => {
    const idle = powerMonitor?.getSystemIdleState?.(5);
    return idle !== 'idle' && idle !== 'locked';
  };
  const suspend = () => {
    turn++;
    asleep = true;
    relay()?.setPresence('sleeping');
  };
  /** @param {(isDark: boolean | null) => void} then at once where macOS cannot be asked */
  const ask = (then) => {
    if (!dark) return then(null);
    const mine = ++turn;
    const answer = (/** @type {boolean | null} */ isDark) => {
      if (!stopped && mine === turn) then(isDark);
    };
    dark().then(answer, (error) => {
      noteIgnored('ask macOS whether this is a dark wake', error);
      answer(null);
    });
  };
  const online = () => {
    asleep = false;
    relay()?.setPresence('online');
  };
  /** @param {boolean | null} isDark where macOS cannot say, whoever is there does */
  const isAwake = (isDark) => isDark === false || (isDark === null && present());
  // the socket is opened at once, whatever is found: the answer is there long before its first words
  const back = () => {
    ask((isDark) => {
      if (isDark) suspend();
      else if (isAwake(isDark)) online();
    });
    relay()?.reconnect(true);
  };
  // an unlocked screen is one that is on
  const unlocked = () => {
    turn++;
    online();
    relay()?.reconnect(true);
  };
  powerMonitor?.on('suspend', suspend);
  powerMonitor?.on('resume', back);
  powerMonitor?.on('unlock-screen', unlocked);
  // an app that macOS or its own update started again in a dark wake has heard of no `suspend`
  if (dark) ask((isDark) => void (isDark && suspend()));
  let was = isOnline ? isOnline() : true;
  let polls = 0;
  const poll = isOnline
    ? setInterval(() => {
        const now = isOnline();
        polls = asleep ? polls + 1 : 0;
        if (now && !was) back();
        // awake after all: macOS says so, or there is input where it cannot (some Macs report input in a dark wake, so it is asked first)
        else if (asleep && (!dark || polls % DARK_EVERY === 0))
          ask((isDark) => {
            if (!isAwake(isDark)) return;
            online();
            relay()?.reconnect(true);
          });
        was = now;
      }, ONLINE_POLL_MS)
    : null;
  poll?.unref?.();
  return {
    presence: () => (asleep ? 'sleeping' : 'online'),
    stop() {
      stopped = true;
      powerMonitor?.removeListener('suspend', suspend);
      powerMonitor?.removeListener('resume', back);
      powerMonitor?.removeListener('unlock-screen', unlocked);
      if (poll) clearInterval(poll);
    },
  };
}

module.exports = { watchRelayPower, ONLINE_POLL_MS, DARK_EVERY };
