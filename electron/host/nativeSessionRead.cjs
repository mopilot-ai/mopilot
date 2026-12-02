// Reading a native session's transcript from its machine (#5576, Phase 4; flag `hosts.nativeSessions`): `host.native.read` (feature `nativeRead`) a page at a time, oldest first, and again while a window shows it. A Claude Code session is followed from the `end` its last page gave (what was written since is added, a turn going on under the same id); a Codex thread is read again from the place that gave its last page: what was held from that page on is rebuilt from the pages it gives now, and a turn a page gives again replaces the one held by `turnId`. One connection per machine serves its reads and closes when none was going on for a while; what was read of each session is held for its next read, a few sessions at most. A place the Host no longer takes (a compacted thread) is read again from the start within the same read, once.
const { clock } = require('../platform/ports/clock.cjs');
const { sayHello } = require('./helloFirst.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { NATIVE_READ_FEATURE, parseNativeChatId } = require('../../shared/host/nativeChats.mjs');

/** Items one page asks for (the Host's cap is 200), and pages one read goes through: a long transcript comes in over the reads that follow. */
const PAGE = 200;
const PAGES_PER_READ = 10;
/** Items held of one session; past it the oldest turns go and the view says some are not shown. */
const MAX_ITEMS = 5000;
/** Sessions whose reading is held, and how long a machine's connection stays open with no read. */
const MAX_HELD = 8;
const IDLE_MS = 30_000;
const CALL_MS = 30_000;

/** @param {string} message @param {string} code */
const refusal = (message, code) => Object.assign(new Error(message), { code });
/** A request with an end: the Host bounds a read itself (10 s), so one that takes longer is a machine that does not answer. @template T @param {Promise<T>} p @returns {Promise<T>} */
const within = (p) =>
  new Promise((resolve, reject) => {
    const timer = clock.setTimeout(() => reject(refusal('The machine did not answer.', 'host_unreachable')), CALL_MS);
    p.then(
      (v) => (clock.clearTimeout(timer), resolve(v)),
      (e) => (clock.clearTimeout(timer), reject(e)),
    );
  });
const turnOf = (/** @type {any} */ item) => (item?.t === 'event' ? item.event?.turnId : item?.turnId);

/**
 * @param {object} o
 * @param {(machineId: string) => Promise<{ call: (method: string, params?: object) => Promise<any>, close: () => void }>} o.session an authenticated connection to the machine
 * @param {(items: any[], chatId: string) => any[]} o.turns the chat view's turns of a session's items (nativeTranscript.cjs)
 */
function createNativeReader({ session, turns }) {
  /** @typedef {{ ready: Promise<{ call: (method: string, params?: object) => Promise<any>, close: () => void }>, timer: any, reads: number, used: boolean }} Conn `used`: a read ran on it before */
  /** @type {Map<string, Conn>} */
  const conns = new Map();
  let disposed = false;
  /** `mark`: where the items of the page `at` gave begin, for a thread read again from `at`. @typedef {{ items: any[], at: string | undefined, again: boolean, mark: number, turns: any[], older: boolean, chain: Promise<unknown> }} Held */
  /** @type {Map<string, Held>} */
  const held = new Map();

  /** Closes a connection; the machine's entry goes only while it is still this connection (a newer one stays). @param {string} machineId @param {Conn} c */
  const drop = (machineId, c) => {
    if (conns.get(machineId) === c) conns.delete(machineId);
    clock.clearTimeout(c.timer);
    // one that never opened has nothing to close (its failure was its read's)
    c.ready
      .then(
        (s) => s.close(),
        () => undefined,
      )
      .catch((error) => noteIgnored('close a connection that read sessions on a machine', error));
  };

  /** The machine's connection, said hello on, that may read native sessions, held open for a read: no idle timer runs under it. @param {string} machineId */
  function conn(machineId) {
    let c = conns.get(machineId);
    if (!c) {
      const ready = (async () => {
        const s = await session(machineId);
        try {
          const agreed = await sayHello(s);
          if (!agreed.features.includes(NATIVE_READ_FEATURE))
            throw refusal('That Host cannot read sessions. Update it.', 'feature_missing');
          return s;
        } catch (error) {
          s.close();
          throw error;
        }
      })();
      const opened = /** @type {Conn} */ ({ ready, timer: null, reads: 0, used: false });
      c = opened;
      conns.set(machineId, opened);
      ready.catch(() => {
        clock.clearTimeout(opened.timer);
        if (conns.get(machineId) === opened) conns.delete(machineId);
      });
    }
    clock.clearTimeout(c.timer);
    c.reads++;
    return c;
  }

  /** A read is done with the connection: the last one starts its idle time. @param {string} machineId @param {Conn} c */
  function release(machineId, c) {
    if (--c.reads || conns.get(machineId) !== c) return;
    c.timer = clock.setTimeout(() => drop(machineId, c), IDLE_MS);
  }

  /** Goes on from where the last read of the session stopped. @param {string} machineId @param {string} chatId @param {Held} h @param {boolean} [again] this is the read once more on a new connection */
  function follow(machineId, chatId, h, again = false) {
    const c = conn(machineId);
    const reused = c.used;
    c.used = true;
    return c.ready
      .then((s) => followOn(s, chatId, h))
      .then(
        (out) => (release(machineId, c), out),
        (error) => {
          // a connection that failed or did not answer is opened again by the next read
          const code = Object(error).code;
          if (!code || code === 'host_unreachable') drop(machineId, c);
          release(machineId, c);
          // one held from before that died under it (the machine restarted): this read goes on once on a new connection
          if (!code && reused && !again && !disposed) return follow(machineId, chatId, h, true);
          throw error;
        },
      );
  }

  /** The pages from where the last read stopped, through the open connection. @param {{ call: (method: string, params?: object) => Promise<any> }} s @param {string} chatId @param {Held} h */
  async function followOn(s, chatId, h) {
    const codex = parseNativeChatId(chatId)?.family === 'codex';
    // the place that gave the last page again: what was held from that page on is what it and the pages after it give now
    const again = h.again;
    let head = again ? h.mark : h.items.length;
    const tail = h.items.slice(head);
    const before = JSON.stringify(tail);
    h.items = h.items.slice(0, head);
    let more = false;
    for (let pages = 0; ; pages++) {
      if (pages >= PAGES_PER_READ) {
        more = true;
        break;
      }
      const asked = h.at;
      const page = await within(s.call('host.native.read', { chatId, ...(asked ? { cursor: asked } : {}), limit: PAGE }));
      let items = (Array.isArray(page?.items) ? page.items : []).filter((/** @type {any} */ i) => typeof turnOf(i) === 'string');
      const next = typeof page?.next === 'string' && page.next ? page.next : null;
      const end = typeof page?.end === 'string' && page.end ? page.end : null;
      // the place read again gives nothing and no page after it: nothing new, what it gave is held still
      if (again && !pages && !items.length && !next && !end) items = tail;
      if (codex && items.length) {
        // a Codex page gives whole turns as they stand now: one it gives again is held once, where it now stands
        const given = new Set(items.map(turnOf));
        // a turn held before the rebuilt place is in no page of it: the turns it gives are new to what follows it
        const kept = h.items.slice(0, head).filter((i) => !given.has(turnOf(i)));
        h.items = [...kept, ...h.items.slice(head).filter((i) => !given.has(turnOf(i)))];
        head = kept.length;
      }
      const began = h.items.length;
      h.items.push(...items);
      if (next && next === asked) throw refusal('The machine’s transcript does not move on.', 'bad_answer');
      if (end || !next) {
        // a Claude Code session goes on from its end; a Codex thread is read again from the place that gave this page
        h.at = end ?? asked;
        h.again = !end;
        h.mark = began;
        break;
      }
      h.at = next;
      h.again = false;
    }
    const changed = JSON.stringify(h.items.slice(head)) !== before;
    if (h.items.length > MAX_ITEMS) {
      // the oldest whole turns go
      const cut = h.items.length - MAX_ITEMS;
      const last = turnOf(h.items[cut - 1]);
      let from = cut;
      while (from < h.items.length && turnOf(h.items[from]) === last) from++;
      h.items = h.items.slice(from);
      h.mark = Math.max(0, h.mark - from);
      h.older = true;
    }
    if (changed) h.turns = turns(h.items, chatId);
    return { turns: h.turns, more, older: h.older };
  }

  /**
   * The session's turns as far as they are written, read on from where the last read stopped: what a window shows and polls.
   * @param {string} machineId @param {string} chatId a native row's id (`native:<family>:<id>`)
   * @returns {Promise<{ turns: any[], more: boolean, older: boolean }>} `more`: there is more already written (the next read goes on); `older`: the oldest turns are not held
   */
  function read(machineId, chatId) {
    if (typeof machineId !== 'string' || !machineId || !parseNativeChatId(chatId))
      return Promise.reject(refusal('That is not a session listed on the machine.', 'chat_unknown'));
    const key = `${machineId}\n${chatId}`;
    let h = held.get(key);
    held.delete(key);
    h ??= { items: [], at: undefined, again: false, mark: 0, turns: [], older: false, chain: Promise.resolve() };
    held.set(key, h); // the newest read last: the oldest goes first
    for (const k of [...held.keys()].slice(0, Math.max(0, held.size - MAX_HELD))) held.delete(k);
    let resumed = false;
    const run = h.chain.then(() => {
      resumed = h.at !== undefined;
      return follow(machineId, chatId, /** @type {Held} */ (h));
    });
    // the next read of the session waits for this one, however it ends (its caller hears how)
    h.chain = new Promise((done) => void run.then(done, done));
    return run.catch((/** @type {any} */ error) => {
      // a place the Host does not take starts the session over
      if (error?.code === 'bad_cursor' || error?.code === 'bad_answer') held.delete(key);
      // a place it no longer takes (a compacted Codex thread): read from the start in this read, once
      if (error?.code === 'bad_cursor' && resumed) return read(machineId, chatId);
      throw error;
    });
  }

  return {
    read,
    /** Lets every connection and held read go. */
    dispose() {
      disposed = true;
      for (const [id, c] of [...conns]) drop(id, c);
      held.clear();
    },
  };
}

module.exports = { createNativeReader, PAGE, PAGES_PER_READ, MAX_ITEMS, MAX_HELD, IDLE_MS, CALL_MS };
