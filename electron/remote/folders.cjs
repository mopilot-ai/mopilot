// The folders of this Mac a paired phone may browse and start a chat in (flag `remote.folderPicker`): under the home folder only, never a hidden one, the Library, one named like a place for secrets or MoPilot's own data, with links followed before the check so none leads there. Home itself is browsed but no chat starts in it: what is refused here would be in the chat's reach.
const os = require('node:os');
const path = require('node:path');
const { isEnabled } = require('../platform/flags.cjs');
const { fs } = require('../platform/ports/fs.cjs');
const { paths } = require('../platform/ports/paths.cjs');
const { RemoteError } = require('./serviceErrors.cjs');

/** The most folders one listing holds, so it fits one frame; `more` says some were left out, and a narrower query reaches them. */
const MAX_FOLDERS = 200;
const OUTSIDE = 'Pick a folder inside your home folder.';
const MISSING = "That folder isn't on your Mac.";
const PRIVATE = "That folder can't be opened from your phone.";
/** A folder with one of these names, the whole name, at any depth, may hold keys or passwords: it is refused whatever it holds. */
const SECRETIVE = /^\.?(?:mopilot-secrets|secrets?|credentials?|keychains?|gnupg|aws|kube|ssh|keys|tokens?|vault|passwords?|private)$/i;
/** The folders at the top of a home that hold apps' own data (macOS; Windows, whose name no dot hides). */
const APP_DATA = new Set(['library', 'appdata']);

/** Whether a path relative to home names something a phone may open. */
const openable = (/** @type {string} */ relative) => {
  if (relative === '') return true;
  const parts = relative.split(path.sep);
  // '..' is a hidden-looking part too: a path outside home starts with it
  if (path.isAbsolute(relative) || APP_DATA.has(parts[0].toLowerCase())) return false;
  return parts.every((part) => !part.startsWith('.') && !SECRETIVE.test(part));
};

/** The path as the file system spells it, links followed (a case-insensitive disk keeps one spelling). */
const realOf = (/** @type {string} */ p) => fs.realpathSync.native(p);

/** Whether a real path is, or is inside, one of MoPilot's own data folders (which need not be hidden or in the Library). */
const inOwn = (/** @type {string} */ real, /** @type {string[]} */ own) =>
  own.some((folder) => {
    let held;
    try {
      held = realOf(folder);
    } catch {
      // a data folder that isn't there yet holds nothing to keep
      return false;
    }
    return real === held || real.startsWith(`${held}${path.sep}`);
  });

/**
 * The real path of a folder a phone named ("~" for home), refused when it is missing, no folder, or not one it may open.
 * @param {string} home @param {string} named @param {string[]} [own] MoPilot's own data folders
 */
function folderIn(home, named, own = []) {
  const root = realOf(home);
  const wanted = named === '~' || named.startsWith('~/') ? path.join(root, named.slice(1)) : path.resolve(named);
  let real;
  try {
    real = realOf(wanted);
    if (!fs.statSync(real).isDirectory()) throw new RemoteError('invalid', MISSING);
  } catch (error) {
    if (error instanceof RemoteError) throw error;
    throw new RemoteError('invalid', MISSING);
  }
  const relative = path.relative(root, real);
  if (path.isAbsolute(relative) || relative.split(path.sep)[0] === '..') throw new RemoteError('forbidden', OUTSIDE);
  if (!openable(relative) || inOwn(real, own)) throw new RemoteError('forbidden', PRIVATE);
  return real;
}

/** A folder a chat may start in: one the phone may open, other than home itself. @param {string} home @param {string} named @param {string[]} [own] */
function startFolderIn(home, named, own = []) {
  const real = folderIn(home, named, own);
  if (real === realOf(home)) throw new RemoteError('forbidden', 'Pick a folder inside your home folder, not the home folder itself.');
  return real;
}

/**
 * One folder's listing, in the shape `machines.folders` answers: its path, home as the one root, and the folders one level down
 * whose name holds `query`, in name order, with how many there are (`total`). Links are left out: what they lead to is reached
 * by its own path. Every entry is read, without holding up the app, so the first ones shown are the first by name.
 * @param {string} home @param {string | undefined} named @param {{ query?: string, own?: string[] }} [o]
 */
async function listFolders(home, named, { query = '', own = [] } = {}) {
  const at = folderIn(home, named ?? '~', own);
  const root = realOf(home);
  const wanted = query.toLowerCase();
  const folders = [];
  try {
    for await (const entry of await fs.promises.opendir(at)) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory() && entry.name.toLowerCase().includes(wanted) && openable(path.relative(root, full)) && !inOwn(full, own))
        folders.push(entry.name);
    }
  } catch {
    throw new RemoteError('failed', "Your Mac couldn't read that folder.");
  }
  folders.sort((a, b) => a.localeCompare(b));
  const entries = await Promise.all(
    folders.slice(0, MAX_FOLDERS).map(async (name) => ({
      name,
      path: path.join(at, name),
      git: await fs.promises.access(path.join(at, name, '.git')).then(
        () => true,
        () => false,
      ),
    })),
  );
  return {
    path: at,
    roots: [{ name: 'Home', path: root, git: false }],
    entries,
    more: folders.length > MAX_FOLDERS,
    total: folders.length,
  };
}

/** Where MoPilot keeps its own data now; none in a process that has no such folder (a test, a tool). */
const ownData = (from = paths) => {
  try {
    return [from.userData()];
  } catch {
    return [];
  }
};

/** What the service asks: whether the picker is offered, where home is, and which folders are MoPilot's own. */
const folderPicker = { on: () => isEnabled('remote.folderPicker'), home: () => os.homedir(), own: () => ownData() };

module.exports = { folderIn, startFolderIn, listFolders, folderPicker, ownData, MAX_FOLDERS };
