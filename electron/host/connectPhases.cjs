// What a machine's row says while this Mac is asking it (Settings › Connections, #5576 row 9): how far the ask got (connecting, then waiting for the device, then confirming the connection) and whether the last ask reached the machine and then failed. Only the first ask of this run and one the person started show a step; the 30 s heartbeat of a machine that stays away never replaces its reason.
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** A tunnel not up after this long is waiting for the machine itself, not for this Mac. */
const WAITING_MS = 4000;
/** A step is never shown longer than one heartbeat: an ask that never settles stops being "connecting". */
const GIVE_UP_MS = 30_000;

/** @typedef {'connecting' | 'waiting' | 'confirming'} ConnectStep */
/** @typedef {{ step: ConnectStep, shown: boolean, reached: boolean, timers: any[] }} Ask */

/** @param {{ onChange: () => void }} o told when what a row says changed */
function createConnectPhases({ onChange }) {
  /** The asks under way, by machine; a newer ask replaces the entry. @type {Map<string, Ask>} */
  const asks = new Map();
  /** The machines asked at least once since this process started. @type {Set<string>} */
  const asked = new Set();
  /** The machines the person asked to check, whose next ask shows its steps. @type {Set<string>} */
  const wanted = new Set();
  /** The machines whose last ask reached them and then failed. @type {Set<string>} */
  const failed = new Set();

  /** The machines the last list showed as counted online: nothing an ask of theirs does shows. @type {Set<string>} */
  let online = new Set();
  let queued = false;
  // whether anyone has read the list: before that a read says the step itself, and telling would only build the list early (it hashes the Host the app carries, ahead of the machine's own answer)
  let listed = false;
  /** Tells that rows changed, after the caller is done: the first ask starts while the machines service is still being made, and a listener may ask for that service. Several changes at once are told once. @param {string} id */
  const tell = (id) => {
    if (!listed || queued || online.has(id)) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      try {
        onChange();
      } catch (e) {
        noteIgnored('tell the windows of a machine being asked', e);
      }
    });
  };
  /** @param {Ask} a */
  const stop = (a) => a.timers.forEach((t) => clock.clearTimeout(t));
  /** A step's timer never keeps the app (or a test) running. @param {() => void} fn @param {number} ms */
  const later = (fn, ms) => {
    const t = /** @type {any} */ (clock.setTimeout(fn, ms));
    t?.unref?.();
    return t;
  };
  /** @param {string} id */
  const forget = (id) => {
    const a = asks.get(id);
    if (a) stop(a);
    asks.delete(id);
    asked.delete(id);
    wanted.delete(id);
    failed.delete(id);
  };

  return {
    /**
     * Runs one ask of a machine, following it. `run` is given what to call once the machine's tunnel is up.
     * @template T @param {string} id @param {(reached: () => void) => Promise<T>} run @returns {Promise<T>}
     */
    async ask(id, run) {
      const old = asks.get(id);
      if (old) stop(old);
      /** @type {Ask} */
      const mine = { step: 'connecting', shown: !asked.has(id) || wanted.has(id) || old?.shown === true, reached: false, timers: [] };
      asked.add(id);
      wanted.delete(id);
      asks.set(id, mine);
      const live = () => asks.get(id) === mine;
      const say = () => mine.shown && tell(id);
      const end = () => {
        if (!live()) return false;
        stop(mine);
        asks.delete(id);
        return true;
      };
      mine.timers.push(
        later(() => {
          if (!live() || mine.reached) return;
          mine.step = 'waiting';
          say();
        }, WAITING_MS),
        later(() => end() && say(), GIVE_UP_MS),
      );
      say();
      const reached = () => {
        if (!live()) return;
        mine.reached = true;
        mine.step = 'confirming';
        say();
      };
      try {
        const out = await run(reached);
        if (end()) {
          const changed = failed.delete(id);
          if (changed || mine.shown) tell(id);
        }
        return out;
      } catch (e) {
        if (end()) {
          const was = failed.has(id);
          if (mine.reached) failed.add(id);
          else failed.delete(id);
          if (was !== mine.reached || mine.shown) tell(id);
        }
        throw e;
      }
    },
    /** The person asked to check these machines: their asks, under way or next, show their steps. A machine the list counts online has none to show, and must not show one later when it drops. @param {Iterable<string>} ids */
    show(ids) {
      for (const id of ids) {
        if (online.has(id)) continue;
        const a = asks.get(id);
        if (!a) wanted.add(id);
        else if (!a.shown) (a.shown = true), tell(id);
      }
    },
    /**
     * The machine list's rows with what the asks add to them: only a machine that is not counted online says a step or a failed connection. The list is the whole one, so a machine that left it is forgotten.
     * @template {{ id: string, status: string }} R @param {R[]} list @returns {(R & { connecting?: ConnectStep, connectFailed?: true })[]}
     */
    rows(list) {
      const here = new Set(list.map((r) => r.id));
      for (const id of [...asked, ...wanted]) if (!here.has(id)) forget(id);
      listed = true;
      online = new Set(list.filter((r) => r.status !== 'offline').map((r) => r.id));
      return list.map((row) => {
        if (row.status !== 'offline') return row;
        const a = asks.get(row.id);
        if (a?.shown) return { ...row, connecting: a.step };
        return failed.has(row.id) ? { ...row, connectFailed: true } : row;
      });
    },
  };
}

module.exports = { createConnectPhases, WAITING_MS, GIVE_UP_MS };
