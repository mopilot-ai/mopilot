// An empty Chrome profile folder for a test, so this machine's own Chrome decides nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** An empty Chrome folder for the rest of test `t`: whether this machine's own profile has the extension decides nothing. */
export function emptyChromeFolder(t: { after: (f: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-ext-'));
  const was = process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR;
  process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR = dir;
  t.after(() => {
    if (was === undefined) delete process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR;
    else process.env.MOPILOT_CHROME_RELAY_USER_DATA_DIR = was;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
