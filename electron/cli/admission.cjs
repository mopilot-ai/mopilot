// Who may use the `mopilot` command line once its token is right (electron/cli/server.cjs): the peer's process, refused outright when MoPilot started it, and otherwise the user's answer in the app for its terminal session.
const { coreCall } = require('../platform/core.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** How long the user's Allow covers its terminal session. */
const ALLOW_MS = 15 * 60_000;
/**
 * After a Deny or a withdrawn question, no new question is put to the user for this long, doubling with each one since
 * the last Allow (up to QUIET_MAX_MS): a process can't wear them down by asking again.
 */
const DENY_COOLDOWN_MS = 30_000;
const QUIET_MAX_MS = 15 * 60_000;
/** What a command line is told when it is not asked about, so the user knows a question up in MoPilot isn't theirs. */
const NOT_ASKED = {
  'another question is up':
    'MoPilot is already asking about another command line, and that question is not from this one: deny it unless you started it, then try again.',
  x11: "MoPilot can't ask you safely on an X11 desktop, where any program can press its buttons, so the command line is off here. Use a Wayland session.",
  quitting: 'MoPilot is quitting. Open it again and try again.',
};

/**
 * Who is at the far end of a unix `socket`: its pid and ancestors, nearest first, from the kernel (the core's
 * caps.peerPid) and one reading of the process table (caps.ancestry), with `why` it is refused outright, else null.
 * A process this app started (an agent's shell, a harness, the Terminal panel) is refused: agents reach the app through
 * their own tools (docs/acceptance.md A11.3). So is a peer the table no longer has (it connected, forked and exited), and
 * one the core can't name. Passing this is not enough to get in: a process can leave this app's tree (a detached child
 * is re-parented to launchd or init), so the user still allows each terminal session (CommandLineServer #admit).
 * @param {{ socket: any, appPid?: number, call?: (route: string, addon: undefined, payload: string) => Promise<unknown> }} o
 * @returns {Promise<{ why: string | null, chain: number[] }>}
 */
async function inspectPeer({ socket, appPid = process.pid, call = coreCall }) {
  const fd = socket._handle?.fd;
  if (!Number.isInteger(fd) || fd < 0) return { why: 'no socket', chain: [] };
  const pid = await call('caps.peerPid', undefined, String(fd));
  if (!Number.isInteger(pid) || /** @type {number} */ (pid) <= 1) return { why: 'peer unknown', chain: [] };
  const read = await call('caps.ancestry', undefined, String(pid));
  if (!Array.isArray(read) || !read.every((n) => Number.isInteger(n))) return { why: 'peer unknown', chain: [] };
  const chain = /** @type {number[]} */ (read);
  // a chain of one: the table has no such process any more, or none with a parent to name
  if (chain[0] !== pid || chain.length < 2) return { why: 'peer gone', chain };
  return { why: chain.includes(appPid) ? 'started by MoPilot' : null, chain };
}

/**
 * The terminal session a command line runs in, as an approval remembers it: the process that started the `mopilot`
 * process (the shell of a terminal tab, a script's shell) with when it started, so a reused pid is a new session. Null
 * when it can't be named (no parent, a parent init adopted, no start time, Windows): then every connection is asked about.
 * @param {number[]} chain @param {(pid: number) => Promise<unknown>} started
 */
async function sessionKey(chain, started) {
  const parent = chain[1];
  if (!Number.isInteger(parent) || parent <= 1) return null;
  // a parent with no parent of its own (init's child: a subreaper such as `systemd --user`, or an orphan shell) is not a
  // terminal session: allowing it would let every orphan it adopts in later
  if (chain.length < 3) return null;
  // a start time that can't be read names no session: the connection is asked about, as any unnamed one
  const at = await started(parent).catch((error) => (noteIgnored('read when a command line session started', error), null));
  return Number.isSafeInteger(at) ? `${parent}:${at}` : null;
}

/** One connection waiting on question `q` hung up: with none left, the question is withdrawn. */
function leave(/** @type {{ waiting: number, ac: AbortController }} */ q) {
  if (--q.waiting === 0) q.ac.abort();
}

/** The terminal sessions the user allowed or denied while one endpoint listens, and the one question up. */
class Admission {
  /**
   * @param {object} o
   * @param {(peer: { chain: number[], signal: AbortSignal }) => Promise<boolean>} [o.approve] asks the user (none: a no)
   * @param {(pid: number) => Promise<unknown>} o.started when a process started
   * @param {() => number} o.now
   * @param {(entry: Record<string, unknown>) => void} o.audit
   * @param {() => boolean} o.listening whether the endpoint still listens (an answer after it closed is not kept)
   * @param {() => string | null} [o.canAsk] why the user can't be asked now (an X11 desktop, a quit), else null
   */
  constructor(o) {
    this.o = o;
    /** @type {Map<string, number>} the terminal sessions the user allowed, with when each allowance ends */
    this.allowed = new Map();
    /** @type {Set<string>} the sessions the user denied: not asked about again while this endpoint listens */
    this.denied = new Set();
    /** @type {{ key: string | null, answer: Promise<boolean>, waiting: number, ac: AbortController } | null} the one question up */
    this.question = null;
    /** until when no new question is asked (after a Deny or a withdrawn question) */
    this.quietUntil = 0;
    /** Denies and withdrawn questions since the last Allow: each doubles the quiet time */
    this.strikes = 0;
  }

  /** The endpoint closed: every answer is forgotten and the question up is withdrawn. */
  reset() {
    this.allowed.clear();
    this.denied.clear();
    this.question?.ac.abort();
    this.question = null;
    this.quietUntil = 0;
    this.strikes = 0;
  }

  /**
   * Null when the user lets this peer in, else why not. A session they allowed within ALLOW_MS gets in. One they denied,
   * any peer while another question is up or in the quiet time after a Deny or a withdrawn question, and any peer while
   * the app can't ask (`canAsk`: an X11 desktop, a quit) is refused without asking; otherwise they are asked now.
   * Connections from the session already asked about share its question; when every one of them hangs up, the question
   * is withdrawn and its answer is not kept. Every answer is audited.
   * @param {number[]} chain @param {{ left: (fn: () => void) => void }} conn
   * @returns {Promise<string | null>}
   */
  async admit(chain, conn) {
    const key = await sessionKey(chain, this.o.started);
    const now = this.o.now();
    if (key && (this.allowed.get(key) ?? 0) > now) return null;
    if (key) this.allowed.delete(key);
    if (key && this.denied.has(key)) return 'not allowed';
    const up = this.question;
    if (up && up.key !== null && up.key === key) {
      up.waiting++;
      conn.left(() => leave(up));
      return (await up.answer) ? null : 'not allowed';
    }
    const cannot = this.o.canAsk?.() ?? null;
    const reason = cannot ?? (up ? 'another question is up' : now < this.quietUntil ? 'just denied' : null);
    if (reason) {
      this.o.audit({ event: 'not asked', session: key, reason });
      return reason;
    }
    const ac = new AbortController();
    const q = { key, waiting: 1, ac, answer: Promise.resolve(false) };
    this.question = q;
    conn.left(() => leave(q));
    q.answer = Promise.resolve()
      .then(() => (this.o.approve ? this.o.approve({ chain, signal: ac.signal }) : false))
      .then((answer) => {
        const yes = answer === true && !ac.signal.aborted;
        this.o.audit({ event: yes ? 'allowed' : ac.signal.aborted ? 'withdrawn' : 'declined', session: key });
        if (this.question !== q) return yes;
        if (yes) {
          if (key && this.o.listening()) this.allowed.set(key, this.o.now() + ALLOW_MS);
          this.strikes = 0;
          return true;
        }
        if (key && !ac.signal.aborted) this.denied.add(key);
        this.strikes++;
        this.quietUntil = this.o.now() + Math.min(DENY_COOLDOWN_MS * 2 ** (this.strikes - 1), QUIET_MAX_MS);
        return false;
      })
      .finally(() => {
        if (this.question === q) this.question = null;
      });
    return (await q.answer) ? null : 'not allowed';
  }
}

module.exports = { Admission, inspectPeer, sessionKey, ALLOW_MS, DENY_COOLDOWN_MS, QUIET_MAX_MS, NOT_ASKED };
