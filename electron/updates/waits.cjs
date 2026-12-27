// When an update's download waits: a Mac on a metered network or low on battery, read from the system's own commands.
const { proc } = require('../platform/ports/proc.cjs');
const { ignoring, noteIgnored } = require('../ignored.cjs');

const LOW_BATTERY = 40;
const RECHECK_MS = 60_000;

/** What the command printed, or '' when it cannot be run: then nothing is known. */
const read = (command, args) =>
  new Promise((resolve) => proc.execFile(command, args, { timeout: 5_000 }, (error, out) => resolve(error ? '' : String(out))));

/** 'power' or 'wifi' when a download should wait, else null: also whenever the system cannot tell. */
async function machineWaits({ platform = process.platform, run = read } = {}) {
  if (platform !== 'darwin') return null;
  const battery = await run('/usr/bin/pmset', ['-g', 'batt']);
  if (battery.includes("'Battery Power'") && Number(/(\d+)%/.exec(battery)?.[1]) < LOW_BATTERY) return 'power';
  const names = /^Network interfaces: (.+)$/m.exec(await run('/usr/sbin/scutil', ['--nwi']))?.[1] ?? '';
  // a VPN is listed before the network it runs over: any one of them being metered counts
  for (const name of names.split(/[\s,]+/).filter(Boolean)) {
    if (/Is(Expensive|Constrained) : TRUE/.test(await run('/usr/sbin/ipconfig', ['getsummary', name]))) return 'wifi';
  }
  return null;
}

/**
 * True when the update found must not be downloaded now: the state says what it waits for, and the download goes on by
 * itself once that is over. A rollback never waits, and neither does "Download now" (`now`).
 */
async function holdDownload(updater, context, update, now) {
  clearTimeout(updater.holdTimer);
  const waiting = now || update.rollback ? null : await updater.o.waits?.();
  if (!updater.current(context)) return true;
  if (!waiting) return false;
  // automatic updates were turned off while a scheduled check was reading: nobody asked, so nothing waits
  if (!updater.asked && context.auto && !updater.auto) return updater.set(updater.stagedState()), true;
  updater.set({
    status: 'waiting',
    waiting,
    available: { version: update.name, notes: update.notes || '' },
    error: updater.stageError(null),
    checkedAt: Date.now(),
  });
  lookAgain(updater);
  return true;
}

/** Automatic updates were turned off: a download a scheduled check left waiting is dropped. One the person asked for goes on. */
function dropUnasked(updater) {
  if (updater.state.status !== 'waiting' || updater.asked) return;
  clearTimeout(updater.holdTimer);
  updater.set(updater.stagedState());
}

/** The feed could not be read for a download that waits: it goes on waiting and is read again later. */
function stillWaiting(updater, error) {
  noteIgnored('read the feed for a waiting update', error);
  lookAgain(updater);
}

/** Only the machine is read again, not the feed, so this also works with automatic checks off. */
function lookAgain(updater) {
  clearTimeout(updater.holdTimer);
  updater.holdTimer = setTimeout(async () => {
    if (updater.disposed || updater.state.status !== 'waiting') return;
    const waiting = await updater.o.waits();
    // automatic updates may have been turned off while the machine was read: then nothing waits any more
    if (updater.state.status !== 'waiting') return;
    if (waiting) return lookAgain(updater);
    await updater.check().catch(ignoring('download a waiting update'));
  }, updater.o.recheckMs ?? RECHECK_MS);
  updater.holdTimer.unref?.();
}

module.exports = { machineWaits, holdDownload, dropUnasked, stillWaiting };
