// The Mac's relay connection and the machine's power state (electron/remote/relayPower.cjs): sleep says so, wake and unlock and a returning network reopen the socket at once.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { watchRelayPower, ONLINE_POLL_MS, DARK_EVERY } = require('../electron/remote/relayPower.cjs');

function rig(withNet = true, dark?: () => Promise<boolean | null>) {
  const handlers = new Map<string, () => void>();
  const log: string[] = [];
  let online = true;
  let idle = 'active';
  let relay: any = { setPresence: (s: string) => log.push(`presence:${s}`), reconnect: (now?: boolean) => log.push(`reconnect:${now}`) };
  const powerMonitor = {
    getSystemIdleState: () => idle,
    on: (e: string, cb: () => void) => void handlers.set(e, cb),
    removeListener: (e: string, cb: () => void) => void (handlers.get(e) === cb && handlers.delete(e)),
  };
  const watch = watchRelayPower({ powerMonitor, relay: () => relay, isOnline: withNet ? () => online : undefined, dark });
  return {
    handlers,
    log,
    watch,
    setOnline: (v: boolean) => (online = v),
    setIdle: (v: string) => (idle = v),
    dropRelay: () => (relay = null),
  };
}

test('suspend marks the Mac sleeping; resume and unlock-screen put it online on a fresh socket', () => {
  const { handlers, log, watch } = rig(false);
  handlers.get('suspend')!();
  handlers.get('resume')!(); // input is there: a full wake
  handlers.get('unlock-screen')!();
  assert.deepEqual(log, ['presence:sleeping', 'presence:online', 'reconnect:true', 'presence:online', 'reconnect:true']);
  watch.stop();
  assert.equal(handlers.size, 0);
});

test('with Mobile Remote off the events do nothing, and without a power monitor nothing is wired', () => {
  const { handlers, dropRelay, log, watch } = rig(false);
  dropRelay();
  handlers.get('suspend')!();
  handlers.get('resume')!();
  assert.deepEqual(log, []);
  watch.stop();
  watchRelayPower({ powerMonitor: null, relay: () => null }).stop();
});

test('the network coming back reopens the socket once; staying online or going offline does not', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    const { log, watch, setOnline } = rig();
    mock.timers.tick(ONLINE_POLL_MS);
    assert.deepEqual(log, []);
    setOnline(false);
    mock.timers.tick(ONLINE_POLL_MS);
    assert.deepEqual(log, []);
    setOnline(true);
    mock.timers.tick(ONLINE_POLL_MS);
    assert.deepEqual(log, ['presence:online', 'reconnect:true']);
    watch.stop();
    mock.timers.tick(ONLINE_POLL_MS * 3);
    assert.equal(log.length, 2);
  } finally {
    mock.timers.reset();
  }
});

test('a dark wake keeps the Mac sleeping: a network return, or a resume with nobody there, reconnects but never says online', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    const { handlers, log, watch, setOnline, setIdle } = rig();
    handlers.get('suspend')!();
    setIdle('idle');
    // the network blinks during the dark wake
    setOnline(false);
    mock.timers.tick(ONLINE_POLL_MS);
    setOnline(true);
    mock.timers.tick(ONLINE_POLL_MS);
    // a resume that arrives with nobody there (some models)
    handlers.get('resume')!();
    mock.timers.tick(ONLINE_POLL_MS);
    // it goes back to sleep: another suspend, and the same state
    handlers.get('suspend')!();
    assert.deepEqual(log, ['presence:sleeping', 'reconnect:true', 'reconnect:true', 'presence:sleeping']);
    watch.stop();
  } finally {
    mock.timers.reset();
  }
});

test('after a dark wake a person arriving turns the Mac online: input on the next poll, or an unlock, in either order', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    const first = rig();
    first.handlers.get('suspend')!();
    first.setIdle('idle');
    first.handlers.get('resume')!(); // lid opened, nobody typing yet
    first.setIdle('active');
    mock.timers.tick(ONLINE_POLL_MS);
    mock.timers.tick(ONLINE_POLL_MS); // already online: not announced again
    assert.deepEqual(first.log, ['presence:sleeping', 'reconnect:true', 'presence:online', 'reconnect:true']);
    first.watch.stop();
    const second = rig();
    second.handlers.get('suspend')!();
    second.setIdle('idle');
    second.handlers.get('unlock-screen')!();
    assert.deepEqual(second.log, ['presence:sleeping', 'presence:online', 'reconnect:true']);
    second.watch.stop();
  } finally {
    mock.timers.reset();
  }
});

test('a monitor that cannot say the idle state turns the Mac online on a resume or the next poll: no unlock event is needed', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    for (const monitor of [{}, { getSystemIdleState: () => 'unknown' }]) {
      const log: string[] = [];
      const handlers = new Map<string, () => void>();
      const w = watchRelayPower({
        powerMonitor: { ...monitor, on: (e: string, cb: () => void) => void handlers.set(e, cb), removeListener: () => {} } as any,
        relay: () => ({ setPresence: (s: string) => log.push(s), reconnect: () => {} }),
        isOnline: () => true,
      });
      handlers.get('suspend')!();
      handlers.get('resume')!(); // a platform that never says "locked" or "idle": the wake is a person
      mock.timers.tick(ONLINE_POLL_MS);
      assert.deepEqual(log, ['sleeping', 'online'], JSON.stringify(monitor));
      w.stop();
    }
    const locked = rig();
    locked.handlers.get('suspend')!();
    locked.setIdle('locked');
    locked.handlers.get('resume')!(); // a locked screen is nobody
    assert.deepEqual(locked.log, ['presence:sleeping', 'reconnect:true']);
    locked.watch.stop();
  } finally {
    mock.timers.reset();
  }
});

test('a monitor that cannot say the idle state still turns the Mac online on an unlock', () => {
  const log: string[] = [];
  const handlers = new Map<string, () => void>();
  const w = watchRelayPower({
    powerMonitor: { on: (e: string, cb: () => void) => void handlers.set(e, cb), removeListener: () => {} },
    relay: () => ({ setPresence: (s: string) => log.push(s), reconnect: () => {} }),
  });
  handlers.get('suspend')!();
  handlers.get('unlock-screen')!();
  assert.deepEqual(log, ['sleeping', 'online']);
  w.stop();
});

/** The answers of macOS are promises: they have all come after this. */
const answered = () => new Promise((resolve) => setImmediate(resolve));

test('asked, macOS says what the Mac is: an app started again in a dark wake is asleep, whoever seems to be there', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let isDark: boolean | null = true;
    let asked = 0;
    const { handlers, log, watch, setOnline, setIdle } = rig(true, async () => (asked++, isDark));
    const polls = async (n: number) => {
      for (let i = 0; i < n; i++) {
        mock.timers.tick(ONLINE_POLL_MS);
        await answered();
      }
    };
    assert.equal(watch.presence(), 'online');
    await answered();
    assert.deepEqual(log.splice(0), ['presence:sleeping'], 'it has heard of no suspend');
    assert.equal(watch.presence(), 'sleeping', 'what a connection made now says first');
    // some Macs report input in a dark wake
    asked = 0;
    await polls(2 * DARK_EVERY);
    assert.deepEqual([asked, log], [2, []], 'asked now and then, and still asleep');
    // awake with nobody at the keys: online all the same; the socket is not kept waiting for the answer
    isDark = false;
    setIdle('idle');
    handlers.get('resume')!();
    assert.deepEqual(log.splice(0), ['reconnect:true']);
    await answered();
    assert.deepEqual(log.splice(0), ['presence:online']);
    asked = 0;
    await polls(2 * DARK_EVERY);
    assert.deepEqual([asked, log], [0, []], 'an awake Mac is not asked');
    // the next dark wake came without a suspend: the network that comes back tells
    isDark = true;
    setOnline(false);
    await polls(1);
    setOnline(true);
    await polls(1);
    assert.deepEqual(log.splice(0), ['reconnect:true', 'presence:sleeping']);
    // the wake that follows has a `resume` that macOS answers too early, and nobody is there: found out all the same
    handlers.get('resume')!();
    await answered();
    assert.deepEqual(log.splice(0), ['reconnect:true', 'presence:sleeping']);
    isDark = false;
    await polls(DARK_EVERY);
    assert.deepEqual(log, ['presence:online', 'reconnect:true']);
    watch.stop();
  } finally {
    mock.timers.reset();
  }
});

test('an answer about an earlier moment changes nothing, one that fails is a guess, and an unlocked screen asks nothing', async () => {
  const answers: ((isDark: boolean | null) => void)[] = [];
  let fails = false;
  const { handlers, log, watch, setIdle } = rig(false, () =>
    fails ? Promise.reject(new Error('no pmset')) : new Promise((resolve) => answers.push(resolve)),
  );
  handlers.get('resume')!();
  handlers.get('suspend')!();
  answers.forEach((answer) => answer(false));
  await answered();
  assert.deepEqual(log.splice(0), ['reconnect:true', 'presence:sleeping'], 'it went to sleep before macOS had answered');
  fails = true;
  setIdle('idle');
  handlers.get('resume')!();
  await answered();
  assert.deepEqual(log.splice(0), ['reconnect:true'], 'nobody there: still asleep');
  setIdle('active');
  handlers.get('resume')!();
  await answered();
  assert.deepEqual(log.splice(0), ['reconnect:true', 'presence:online']);
  fails = false;
  handlers.get('suspend')!();
  handlers.get('unlock-screen')!();
  assert.deepEqual(log.splice(0), ['presence:sleeping', 'presence:online', 'reconnect:true']);
  handlers.get('resume')!();
  watch.stop();
  answers.at(-1)!(true);
  await answered();
  assert.deepEqual(log, ['reconnect:true'], 'and a watch that has stopped says nothing');
});
