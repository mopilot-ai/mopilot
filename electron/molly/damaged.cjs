// What the page says when the bots store cannot be used: its code and plain words, never the database's own message or a path. No Electron imports.

/** SQLite's result codes (the low byte of an extended one) and the file system's error codes, by what a person can act on. */
/** @type {[(number | string)[], string][]} */
const CAUSES = [
  [[5, 6, 'EBUSY'], 'Another program is using the bots database.'],
  [[13, 'ENOSPC', 'EDQUOT'], 'The disk is full.'],
  [[3, 8, 14, 23, 'EACCES', 'EPERM', 'EROFS'], 'MoPilot is not allowed to open or change the bots database.'],
];

/**
 * Why the store could not be opened. Only a damaged database has a kept copy; any other failure can be tried again.
 * @param {any} error what opening the store threw
 * @returns {{ code: 'newer' | 'damaged' | 'failed', message: string }}
 */
function unusable(error) {
  if (error?.name === 'StoreNewerError')
    return { code: 'newer', message: 'These bots were made by a newer MoPilot. Update MoPilot to open them.' };
  if (error?.name === 'StoreDamagedError') return { code: 'damaged', message: 'Your bots could not be read. A copy was kept.' };
  const what = typeof error?.errcode === 'number' ? error.errcode & 0xff : error?.code;
  const cause = CAUSES.find(([codes]) => codes.includes(what))?.[1];
  return { code: 'failed', message: cause ?? 'The bots database could not be opened.' };
}

module.exports = { unusable };
