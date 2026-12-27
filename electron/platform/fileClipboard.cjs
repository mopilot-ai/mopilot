// Puts a file or folder itself on the clipboard, as Finder, Explorer and the Linux file managers do, so it pastes into them, a mail or a chat.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { fs } = require('./ports/fs.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** A clipboard type by the name the system itself gives it. @param {string} name */
const system = (name) => `electron application/osclipboard;format="${name}"`;

/** Explorer reads a file from a binary list of its own that Electron cannot write: PowerShell writes it, the path given apart from its code. */
const WINDOWS_COPY = 'Set-Clipboard -LiteralPath $env:MOPILOT_COPY_PATH -ErrorAction Stop';

/**
 * @param {string} file a full path
 * @param {{
 *   clipboard: Pick<Electron.Clipboard, 'write'>,
 *   ClipboardItem: typeof import('electron').ClipboardItem,
 *   run: (cmd: string, args: string[], opts?: object) => Promise<{ ok: boolean, stderr: string }>,
 *   platform?: string,
 * }} deps
 * @returns {Promise<boolean>} false when nothing is at that path
 */
async function copyFile(file, { clipboard, ClipboardItem, run, platform = process.platform }) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('Not a full path');
  if (!fs.existsSync(file)) return false;
  if (platform === 'win32') {
    const env = { ...process.env, MOPILOT_COPY_PATH: file };
    const { ok, stderr } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_COPY], { env });
    if (ok) return true;
    // PowerShell's own line is for the log: another program may hold the clipboard
    noteIgnored('copy a file to the Windows clipboard', new Error(stderr.trim().split('\n')[0]));
    throw new Error('Windows did not take the file. Try again.');
  }
  const url = pathToFileURL(file).href;
  /** @type {Record<string, string>} */
  const types =
    platform === 'darwin'
      ? { [system('public.file-url')]: url }
      : { [system('text/uri-list')]: `${url}\r\n`, [system('x-special/gnome-copied-files')]: `copy\n${url}` };
  // a text box takes the name, as it does for a file copied in the file manager
  await clipboard.write([new ClipboardItem({ ...types, 'text/plain': path.basename(file) })]);
  return true;
}

module.exports = { copyFile };
