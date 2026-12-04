// A folder of the Mac as a phone names it, for browsing (`folders.list`) and for starting a chat in it: absolute, or under home written "~". The Mac decides what it may open (electron/remote/folders.cjs).
const LOCAL_FOLDER = /^(?:\/|~(?:\/|$))/;
const MAX_PATH = 4096;
/** The longest text a listing is narrowed by. */
const MAX_QUERY = 100;

/** @param {(message: string) => Error} bad */
export function folderParsers(bad) {
  const pathOf = (/** @type {unknown} */ v) => {
    if (typeof v !== 'string' || !LOCAL_FOLDER.test(v) || v.length > MAX_PATH || v.includes('\0')) throw bad('Pick a folder on your Mac.');
    return v;
  };
  const queryOf = (/** @type {unknown} */ v) => {
    if (typeof v !== 'string' || v.length > MAX_QUERY || v.includes('\0')) throw bad('Type a shorter name to look for.');
    return v;
  };
  return {
    parsers: {
      'folders.list': (/** @type {any} */ p) => ({
        ...(p.path == null ? {} : { path: pathOf(p.path) }),
        ...(p.query == null || p.query === '' ? {} : { query: queryOf(p.query) }),
      }),
    },
    /** What a start on this Mac keeps of a picked folder: nothing when none was picked. @param {any} p */
    localStart: (p) => (p.folder == null ? {} : { folder: pathOf(p.folder) }),
  };
}
