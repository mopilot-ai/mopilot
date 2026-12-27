// Copying a file itself (electron/platform/fileClipboard.cjs): what each system's file manager reads, one that is gone, and a refusal in words.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const { copyFile } = createRequire(import.meta.url)('../electron/platform/fileClipboard.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copy-file-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
// a name a shell, a URL and a script would each read as something else
const file = path.join(dir, "a b'$x é.txt");
fs.writeFileSync(file, 'hello');
const url = pathToFileURL(file).href;

function rig(platform?: string, answer = { ok: true, stderr: '' }) {
  const written: Record<string, string>[] = [];
  const ran: any[][] = [];
  const deps = {
    platform,
    clipboard: { write: async (items: { data: Record<string, string> }[]) => void written.push(...items.map((i) => i.data)) },
    ClipboardItem: class {
      data: Record<string, string>;
      constructor(data: Record<string, string>) {
        this.data = data;
      }
    },
    run: async (...args: any[]) => (ran.push(args), answer),
  };
  return { written, ran, copy: (p: unknown) => copyFile(p, deps) };
}
const type = (name: string) => `electron application/osclipboard;format="${name}"`;

test('macOS gets the file by its URL, Linux as its file managers list it, and a text box the name', async () => {
  const mac = rig('darwin');
  assert.equal(await mac.copy(file), true);
  assert.deepEqual(mac.written, [{ [type('public.file-url')]: url, 'text/plain': path.basename(file) }]);
  assert.match(url, /a%20b'\$x%20/);
  const linux = rig('linux');
  assert.equal(await linux.copy(dir), true, 'a folder too');
  const at = pathToFileURL(dir).href;
  assert.deepEqual(linux.written, [
    {
      [type('text/uri-list')]: `${at}\r\n`,
      [type('x-special/gnome-copied-files')]: `copy\n${at}`,
      'text/plain': path.basename(dir),
    },
  ]);
  assert.deepEqual([mac.ran, linux.ran], [[], []], 'no program is started');
});

test('Windows writes its own list, the path never part of the command', async () => {
  const win = rig('win32');
  assert.equal(await win.copy(file), true);
  const [[cmd, args, opts]] = win.ran;
  assert.equal(cmd, 'powershell.exe');
  assert.equal(args.join(' ').includes(path.basename(file)), false);
  assert.match(args.at(-1), /^Set-Clipboard -LiteralPath \$env:MOPILOT_COPY_PATH /);
  assert.equal(opts.env.MOPILOT_COPY_PATH, file);
  assert.equal(opts.env.PATH, process.env.PATH, 'the rest of the environment stays');
  assert.deepEqual(win.written, []);
  // what PowerShell printed goes to the log, not on screen
  for (const stderr of ['Set-Clipboard : Requested Clipboard operation did not succeed.\nAt line:1', ''])
    await assert.rejects(rig('win32', { ok: false, stderr }).copy(file), { message: 'Windows did not take the file. Try again.' });
});

test('one that is gone is answered, and a path that is not a full one is refused', async () => {
  const r = rig();
  assert.equal(await r.copy(path.join(dir, 'gone.txt')), false);
  for (const bad of ['a.txt', '', null, undefined, {}]) await assert.rejects(r.copy(bad), { message: 'Not a full path' });
  assert.deepEqual([r.written, r.ran], [[], []]);
});
