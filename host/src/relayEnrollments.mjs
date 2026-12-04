// The Host's relay enrollments on disk (`<config dir>/relay.json`, 0600): reading and writing them whole, and making a removed controller's links tombstones, all of them or none.
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {{ relayUrl: string, hostId: string, secret: string, pairId: string, root: string, client?: string, kind?: 'controller', retiredAt?: number, pending?: true }} Enrollment `client`: the fingerprint of the phone this enrollment belongs to (P2); absent for the Mac app's own. `kind`: 'controller' for a link a Mac paired by code brought. `retiredAt`: when its controller was removed (a tombstone). `pending`: a reset that has not finished made it one, so a serving Host does not act on it yet */

/** Whether a link is a controller's (made by pairing by code), so removing a controller may retire it: never the Mac app's own or a phone's. @param {Enrollment} e */
export const controllerOwned = (e) => e.kind === 'controller' && e.client === undefined;

/** @param {string} configDir */
export const fileOf = (configDir) => path.join(configDir, 'relay.json');
/** The enrollments kept on this machine; an unreadable file is reported and read as none. @param {string} configDir @param {(m: string) => void} [report] @returns {Enrollment[]} */
export function readEnrollments(configDir, report = () => undefined) {
  try {
    const all = JSON.parse(fs.readFileSync(fileOf(configDir), 'utf8'));
    return Array.isArray(all?.links) ? all.links : [];
  } catch (e) {
    if (/** @type {any} */ (e).code !== 'ENOENT') report(`relay: the enrollments in ${fileOf(configDir)} cannot be read`);
    return [];
  }
}

/** Whether the enrollments file can be told apart from a Host that has none: absent, or a readable file of the known shape. An unreadable one hides what is enrolled, so a check that an id is not taken cannot pass on it. @param {string} configDir */
export function enrollmentsKnown(configDir) {
  try {
    return Array.isArray(JSON.parse(fs.readFileSync(fileOf(configDir), 'utf8'))?.links);
  } catch (e) {
    return /** @type {any} */ (e).code === 'ENOENT';
  }
}

/** Writes the enrollments whole (0600). @param {string} configDir @param {Enrollment[]} all */
export function writeEnrollments(configDir, all) {
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const tmp = `${fileOf(configDir)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, links: all }), { mode: 0o600 });
  fs.renameSync(tmp, fileOf(configDir));
}

/** Keeps one enrollment (replacing one of the same Host id), for a running Host's links to open on their next start. @param {string} configDir @param {Enrollment} e */
export function keepEnrollment(configDir, e) {
  writeEnrollments(configDir, [...readEnrollments(configDir).filter((x) => x.hostId !== e.hostId), e]);
}

/** How often a Host whose watch cannot be kept looks at the file instead. */
export const POLL_MS = 2000;

/**
 * Tells `changed` when the enrollments file is replaced, by this process or another (`mopilot-host reset-approval` beside a serving Host); returns the way to stop. A watch that cannot be made or is lost is reported, and `changed` is then told every POLL_MS.
 * @param {string} configDir @param {() => void} changed @param {(m: string) => void} [report] @param {Pick<typeof fs, 'watch'>} [io] @returns {() => void}
 */
export function watchEnrollments(configDir, changed, report = () => undefined, io = fs) {
  /** @type {() => void} */
  let stop = () => undefined;
  const poll = (/** @type {unknown} */ error) => {
    report(`relay: ${fileOf(configDir)} cannot be watched: ${error}`);
    stop();
    const timer = setInterval(changed, POLL_MS);
    timer.unref();
    stop = () => clearInterval(timer);
  };
  try {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    const watcher = io.watch(configDir, { persistent: false }, (_event, name) => {
      if (name === null || String(name) === 'relay.json') changed();
    });
    stop = () => watcher.close();
    watcher.on('error', poll);
  } catch (error) {
    poll(error);
  }
  return () => stop();
}

/**
 * Makes controllers' enrollments tombstones by Host id (a removed controller's link answers only that it was removed), all of them or none. They are written `pending` first, which a serving Host does not act on; `commit` then removes their records, and the mark goes. When `commit` throws, the links of the records that are still there (`stillNamed`) go back as they were, so what each Mac hears matches what the person was told (#5752). A Host that starts while they are pending, and one whose command died there, keeps them refused. An unreadable file is left alone and reported by the throw, before `commit` runs. Used by a command on this machine and by the running Host's links.
 * @template T @param {string} configDir @param {string[]} hostIds @param {number} now @param {(retired: number) => T} commit @param {() => string[]} stillNamed @param {(m: string) => void} [report] @returns {T}
 */
export function retireTogether(configDir, hostIds, now, commit, stillNamed, report = () => undefined) {
  if (!hostIds.length) return commit(0);
  if (!enrollmentsKnown(configDir)) throw new Error(`The relay links in ${fileOf(configDir)} cannot be read.`);
  const all = readEnrollments(configDir);
  // one a reset left pending (its command died) is taken up again by the next
  const hit = all
    .filter((e) => hostIds.includes(e.hostId) && (e.retiredAt === undefined || e.pending) && controllerOwned(e))
    .map((e) => e.hostId);
  /** Ends the pending state: those in `back` are served again, the rest are tombstones. @param {string[]} back */
  const settle = (back) => {
    if (!hit.length) return;
    try {
      writeEnrollments(
        configDir,
        readEnrollments(configDir).map((e) => {
          if (!hit.includes(e.hostId)) return e;
          const { pending: _done, retiredAt, ...live } = e;
          return back.includes(e.hostId) ? live : { ...live, retiredAt };
        }),
      );
    } catch (error) {
      // they stay pending: each Mac whose record is there is refused after a restart, and resetting again finishes it
      report(`relay: the links of a reset could not be settled: ${error}`);
    }
  };
  if (hit.length)
    writeEnrollments(
      configDir,
      all.map((e) => (hit.includes(e.hostId) ? { ...e, retiredAt: e.retiredAt ?? now, pending: /** @type {const} */ (true) } : e)),
    );
  let done;
  try {
    done = commit(hit.length);
  } catch (error) {
    settle(stillNamed());
    throw error;
  }
  settle([]);
  return done;
}
