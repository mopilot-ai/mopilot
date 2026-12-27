// The files a stashed prompt owns: a pasted, sketched or annotated picture (anything in MoPilot's temp folder, pruned after a day) is copied into <userData>/prompt-stash/<entry> when the prompt is stashed, copied back to the temp folder when it is restored, and deleted with the entry; a folder an entry left behind is swept at start.
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { fs } = require('./ports/fs.cjs');
const { mkdirPrivate } = require('./privateFiles.cjs');
const { writePrivate } = require('./fsutil.cjs');
const { pastedTextName } = require('./pastedTexts.cjs');
const { ignoring, noteIgnored } = require('../ignored.cjs');

const sha = (/** @type {string | Buffer} */ data) => crypto.createHash('sha256').update(data).digest('hex');
/** A folder younger than this is never swept: its entry may be saving in a window that has not listed it yet. */
const SWEEP_MIN_AGE_MS = 10 * 60_000;

/**
 * @param {object} o
 * @param {() => string} o.root where the entry folders go (the app's data folder, prompt-stash)
 * @param {() => string} o.pasted where large pasted texts wait (<userData>/pasted-text), cleared after thirty days
 * @param {() => string} [o.tmp] the temp folder pasted pictures are in
 */
function createStashFiles({ root, pasted, tmp = () => path.join(os.tmpdir(), 'sage-codex-attachments') }) {
  const folderOf = (/** @type {string} */ id) => path.join(root(), sha(String(id)).slice(0, 32));
  /** Whether `file` is inside `dir` (a real inside: a path that climbs out or is on another drive is not). */
  const inside = (/** @type {string} */ dir, /** @type {unknown} */ file) => {
    if (typeof file !== 'string') return false;
    const rel = path.relative(dir, path.resolve(file));
    return !!rel && !/^(\.\.|[A-Za-z]:|[\\/])/.test(rel);
  };
  const kept = (/** @type {any} */ a) => (a?.kind === 'image' || a?.kind === 'file') && (inside(tmp(), a.path) || inside(pasted(), a.path));
  /** Where a restored file goes: a pasted text among the pastes (its chat's own when sent), anything else to the temp folder. */
  const backTo = (/** @type {string} */ file) => {
    const name = path.basename(file);
    if (name.startsWith('pasted-text-')) return path.join(pasted(), pastedTextName(Date.now()));
    return path.join(tmp(), `paste-${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${name}`);
  };
  /** One operation at a time: a keep, a restore's copy, a drop and a sweep never interleave. */
  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();
  const serial = (/** @type {() => Promise<any>} */ work) => {
    const run = tail.then(work);
    tail = run.then(undefined, () => undefined);
    return run;
  };
  /** Copies `a`'s file to `file` (made private, with its folder); the attachment at the new path, or the original when it can't be copied. */
  async function copyTo(/** @type {any} */ a, /** @type {string} */ file) {
    try {
      if (!(await fs.promises.lstat(a.path)).isFile()) return a;
      mkdirPrivate(path.dirname(file));
      writePrivate(file, await fs.promises.readFile(a.path));
      return { ...a, path: file };
    } catch (error) {
      noteIgnored('copy a stashed prompt file', error);
      return a;
    }
  }

  return {
    /** The attachments with the temp folder's files and pasted texts replaced by their copy in the entry's folder (the same bytes once). */
    keep: (/** @type {string} */ id, /** @type {any[]} */ attachments) =>
      serial(() =>
        Promise.all(
          attachments.map(async (a) => {
            if (!kept(a)) return a;
            const bytes = await fs.promises.readFile(a.path).catch(ignoring('read a file to keep for a stashed prompt'));
            return bytes ? copyTo(a, path.join(folderOf(id), sha(bytes), path.basename(a.path))) : a;
          }),
        ),
      ),
    /** The attachments with the entry's own files copied back to where a prompt in the box keeps them. */
    release: (/** @type {string} */ id, /** @type {any[]} */ attachments) =>
      serial(() => Promise.all(attachments.map((a) => (inside(folderOf(id), a?.path) ? copyTo(a, backTo(a.path)) : a)))),
    /** The entry is gone: its folder goes. */
    drop: (/** @type {string} */ id) => serial(() => fs.promises.rm(folderOf(id), { recursive: true, force: true })),
    /** Folders no entry of `ids` owns go, unless made a moment ago. */
    sweep: (/** @type {string[]} */ ids, now = Date.now()) =>
      serial(async () => {
        const live = new Set(ids.map((id) => sha(String(id)).slice(0, 32)));
        let names = [];
        try {
          names = await fs.promises.readdir(root());
        } catch (error) {
          if (/** @type {any} */ (error).code === 'ENOENT') return;
          throw error;
        }
        for (const name of names) {
          if (live.has(name)) continue;
          const dir = path.join(root(), name);
          const { mtimeMs } = await fs.promises.stat(dir);
          if (now - mtimeMs >= SWEEP_MIN_AGE_MS) await fs.promises.rm(dir, { recursive: true, force: true });
        }
      }),
  };
}

module.exports = { createStashFiles };
