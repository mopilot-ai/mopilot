// Clones a repository into a folder of this Mac: beside its place first and moved there when whole, so one that fails or is stopped leaves nothing. It never prompts.
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { fs } = require('./ports/fs.cjs');
const shellEnv = require('./env.cjs');
const { git } = require('./gitRun.cjs');
const { spawnGroup, killTree, endGroup, whenAppLeaves } = require('./winbin.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { cloneSource, cloneFailure, askedToSignIn, noWayIn, bothAddresses, cloneReason } = require('../../shared/cloneSource.mjs');
const { repoKey } = require('../../shared/host/codeTransfer.mjs');
const { userError } = require('../../shared/userError.mjs');

/** @typedef {{ ok: true, path: string, existed: boolean } | { ok: false, error: string, stopped?: true }} Cloned */
/** @typedef {{ partial: string, child: ReturnType<typeof import('node:child_process').spawn> | null, stopped: boolean }} Job */

/** key -> the clone that runs under it. @type {Map<string, Job>} */
const running = new Map();

/** A progress line such as `Receiving objects:  45% (9/20)` as `{ phase, percent }`, or null. @param {string} line */
function progressOf(line) {
  const m = /^(?:remote: )?([A-Za-z ]+):\s+(\d{1,3})%/.exec(line);
  return m ? { phase: m[1].trim(), percent: Number(m[2]) } : null;
}

/**
 * The options that let `gh` answer for github.com and nobody else: git tells every helper on its list to keep what worked,
 * so gh's token would end up in the keychain with the user's own helpers still listed.
 * @param {string} gh
 */
function ghSignIn(gh) {
  const key = 'credential.https://github.com.helper=';
  return ['-c', key, '-c', `${key}!'${gh.replaceAll("'", "'\\''")}' auth git-credential`];
}

/**
 * The other ways to a repository whose address asked for a sign-in: the web when ssh was typed, `gh`'s sign-in for GitHub, ssh when the web was typed.
 * @param {string} url
 * @returns {{ url: string, options: string[] }[]}
 */
function otherWays(url) {
  const both = bothAddresses(url);
  if (!both) return [];
  const typedWeb = url.startsWith('https:');
  const gh = both.web.startsWith('https://github.com/') ? shellEnv.which('gh') : null;
  return [
    ...(typedWeb ? [] : [{ url: both.web, options: [] }]),
    ...(gh ? [{ url: both.web, options: ghSignIn(gh) }] : []),
    ...(typedWeb ? [{ url: both.ssh, options: [] }] : []),
  ];
}

/**
 * One `git clone`, without a terminal: nothing can ask, so a repository that needs a sign-in fails at once. None is started for a job that was stopped.
 * @param {Job} job @param {{ url: string, options: string[] }} way @param {(p: { phase: string, percent: number }) => void} onProgress
 * @returns {Promise<{ ok: boolean, said: string }>}
 */
function run(job, { url, options }, onProgress) {
  return new Promise((resolve) => {
    if (job.stopped) return resolve({ ok: false, said: '' });
    // LANGUAGE: git's messages are read for the reason
    const env = { ...shellEnv.gitEnv(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', LANGUAGE: 'en' };
    const args = [...options, 'clone', '--progress', '--', url, job.partial];
    // a group of its own, ended with the app: git and what it starts (its transport, ssh)
    const child = spawnGroup(childProcess.spawn, 'git', args, {
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      endsWithApp: true,
    });
    job.child = child;
    let said = '';
    let shown = '';
    const errors = /** @type {import('node:stream').Readable} */ (child.stderr);
    errors.setEncoding('utf8').on('data', (text) => {
      said = (said + text).slice(-8000);
      for (const line of text.split(/[\r\n]+/)) {
        const p = progressOf(line);
        const next = p ? `${p.phase} ${p.percent}` : shown;
        // git redraws a line many times a second: only what reads differently is passed on
        if (p && next !== shown) onProgress(p);
        shown = next;
      }
    });
    // what it leaves running holds its output open, and the clone would never be over
    child.on('exit', () => void endGroup(child));
    child.on('error', () => resolve({ ok: false, said: 'This Mac has no Git. Install it, then try again.' }));
    child.on('close', (code) => resolve({ ok: code === 0, said }));
  });
}

/**
 * Whether `folder` is a checkout of the repository `url` names, whichever way its address is written: by its `origin`, or by any remote when it has
 * none of that name (clone.defaultRemoteName). Each counts as it was written down and as git reads it (url.<base>.insteadOf).
 * @param {string} folder @param {string} url
 */
async function holds(folder, url) {
  if (!fs.existsSync(path.join(folder, '.git'))) return false;
  const written = await git(['config', '--get-regexp', '^remote\\..*\\.url$'], folder, 15_000);
  const read = await git(['remote', '-v'], folder, 15_000);
  const remotes = [...written.stdout.matchAll(/^remote\.(\S+)\.url (.+)$/gm), ...read.stdout.matchAll(/^(\S+)\t(.+) \(fetch\)$/gm)].map(
    ([, name, address]) => ({ name, key: repoKey(address)?.toLowerCase() }),
  );
  const own = remotes.filter((remote) => remote.name === 'origin');
  const key = repoKey(url)?.toLowerCase();
  return (own.length ? own : remotes).some((remote) => remote.key === key);
}

/** @param {unknown} dir @returns {dir is string} */
const isFolder = (dir) => typeof dir === 'string' && path.isAbsolute(dir) && !!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory();

/**
 * The clone itself: each way to sign in until one works, then the whole folder is moved into its place.
 * @param {Job} job @param {{ url: string, name: string }} from @param {string} target @param {(p: { phase: string, percent: number }) => void} onProgress
 * @returns {Promise<Cloned>}
 */
async function cloneInto(job, from, target, onProgress) {
  /** @returns {Promise<Cloned>} */
  const taken = async () =>
    (await holds(target, from.url))
      ? { ok: true, path: target, existed: true }
      : { ok: false, error: `Another \u201c${from.name}\u201d is already in that folder.` };
  if (fs.existsSync(target)) return taken();
  let r = await run(job, { url: from.url, options: [] }, onProgress);
  if (!r.ok && askedToSignIn(r.said))
    for (const way of otherWays(from.url)) {
      const next = await run(job, way, onProgress);
      // the address as it was typed keeps the word on why, unless another way got in
      if (!next.ok && noWayIn(next.said)) continue;
      r = next;
      break;
    }
  if (job.stopped) return { ok: false, error: '', stopped: true };
  if (!r.ok) {
    noteIgnored('clone a repository', new Error(cloneReason(r.said)));
    return { ok: false, error: cloneFailure(r.said, 'This Mac') };
  }
  // made by someone else meanwhile: never written over
  if (fs.existsSync(target)) return taken();
  fs.renameSync(job.partial, target);
  return { ok: true, path: target, existed: false };
}

/**
 * Clones `source` (what the user typed) into a new folder of `parent`. A checkout of the same repository that is there already is the answer too.
 * @param {{ key: string, source: unknown, parent: unknown }} o key: names this clone for its progress and its stop
 * @param {(p: { phase: string, percent: number }) => void} onProgress
 * @returns {Promise<Cloned>}
 */
async function cloneRepository({ key, source, parent }, onProgress) {
  const from = cloneSource(source);
  if ('error' in from) return { ok: false, error: from.error };
  if (running.has(key)) return { ok: false, error: 'That clone is already running.' };
  if (!isFolder(parent)) return { ok: false, error: 'That folder is not there any more.' };
  /** @type {Job} */
  const job = { partial: path.join(parent, `.${from.name}.clone-${crypto.randomUUID()}`), child: null, stopped: false };
  running.set(key, job);
  // a git told to stop while it writes out the files leaves them, and nobody is there to remove them once the app is gone
  const stay = whenAppLeaves(() => {
    job.stopped = true;
    job.child?.kill('SIGKILL');
    fs.rmSync(job.partial, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const done = await cloneInto(job, from, path.join(parent, from.name), onProgress).catch((error) => ({
    ok: /** @type {const} */ (false),
    error: userError(error),
  }));
  running.delete(key);
  stay();
  // ours alone, by its own name: gone already when it was moved into place
  await fs.promises
    .rm(job.partial, { recursive: true, force: true })
    .catch((error) => noteIgnored("remove a failed clone's folder", error));
  return done;
}

/** Stops a clone; false when none runs under `key`. @param {string} key */
function stopClone(key) {
  const job = running.get(key);
  if (!job) return false;
  job.stopped = true;
  killTree(job.child);
  return true;
}

module.exports = { cloneRepository, stopClone, progressOf };
