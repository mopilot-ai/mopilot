// CUJ chrome-wakes on Claude Code and Codex, with Google Chrome and MoPilot's real extension (#6646): the extension has gone from Chrome, because the user closed the windows of its profile and
// goes on in another one (Chrome then unloads the profile, the extension with it), or closed Chrome. An agent's next step wakes it in its own profile and opens its page there, and nothing else is left
// open: the page that woke the extension gives its place to the agent's (#6648), and the other profile gets none.
// e2e-covers: electron/capabilities/browser/chromeExtension.cjs electron/capabilities/browser/chromeProfileExtension.cjs electron/app/chromeRelay.cjs electron/chrome-extension/src/wakePage.mjs electron/chrome-extension/src/openTab.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME_BIN, devToolsPort } from './fixtures/chromeProfile';
import { test as base, expect, pairWithAllow } from './fixtures/chromePairing';
import { quoteSite, stepOpens } from './fixtures/chromeStep';
import { nodeCommand } from './fixtures/nodeCommand';

/** Chrome, started with DevTools on. @param dir where its launcher goes */
function chromeWithPort(dir: string) {
  if (process.platform === 'win32') {
    const script = path.join(dir, 'google-chrome.cjs');
    // it stays as long as Chrome runs: the launcher ends what it started once it ends itself
    const run = `spawn(${JSON.stringify(CHROME_BIN)}, ['--remote-debugging-port=0', ...process.argv.slice(2)], { stdio: 'ignore' })`;
    fs.writeFileSync(script, `const { spawn } = require('node:child_process');\n${run}.on('exit', (code) => process.exit(code ?? 0));\n`);
    return nodeCommand(dir, 'google-chrome', script);
  }
  const launcher = path.join(dir, 'google-chrome');
  fs.writeFileSync(launcher, `#!/bin/sh\nexec '${CHROME_BIN}' --remote-debugging-port=0 "$@"\n`, { mode: 0o755 });
  return launcher;
}

const test = base.extend({
  // the user's Chrome as the app starts it, with DevTools on, so that a journey sees what is open in one it didn't start itself
  env: async ({ profile }, use) => use({ ...profile.env, MOPILOT_CHROME_RELAY_EXECUTABLE: chromeWithPort(profile.dir) }),
});

let site: Awaited<ReturnType<typeof quoteSite>>;
test.beforeAll(async () => {
  site = await quoteSite();
});
test.afterAll(() => site.close());

test.describe.configure({ timeout: 180_000 });

for (const [kind, name] of [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
] as const)
  test.describe(name, () => {
    test.use({ harnesses: kind });
    test(`chrome-wakes on ${name}: with another profile in use, the next step opens its page in the extension's own profile`, async ({
      page,
      harness,
      launchChrome,
      profile,
    }) => {
      await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
      const chrome = await launchChrome();
      await pairWithAllow(page, chrome);
      await chrome.keepExtension();

      // the same Chrome opens a window of another profile
      const mail = `${site.url}mail`;
      const args = [
        `--user-data-dir=${profile.dir}`,
        '--profile-directory=Profile 1',
        '--no-first-run',
        '--no-default-browser-check',
        mail,
      ];
      spawn(CHROME_BIN, args, { detached: true, stdio: 'ignore' }).unref();
      const pages = async () => (await chrome.targets()).filter((t) => t.type === 'page');
      await expect.poll(async () => (await pages()).some((t) => t.url === mail), { timeout: 30_000 }).toBe(true);
      const other = (await pages()).find((t) => t.url === mail)!.profile;

      // the extension's profile closes its windows: Chrome lets go of it
      for (const p of chrome.context.pages()) if (p.url() !== mail) await p.close();
      await expect.poll(() => chrome.running(), { timeout: 30_000 }).toBe(false);

      await stepOpens(page, harness, chrome, kind, `${site.url}quote`);
      const open = await pages();
      expect(open.filter((t) => t.profile === other).map((t) => t.url)).toEqual([mail]);
      expect(open.filter((t) => t.profile !== other).map((t) => t.url)).toEqual([`${site.url}quote`]);
    });

    test(`chrome-wakes on ${name}: with Chrome closed, the next step starts it and opens its page`, async ({
      page,
      harness,
      launchChrome,
      profile,
    }) => {
      await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
      const chrome = await launchChrome();
      await pairWithAllow(page, chrome);
      await chrome.keepExtension();
      await chrome.close();
      // a Chrome somebody uses is past its first run: without this it asks its first questions before it opens anything
      fs.writeFileSync(path.join(profile.dir, 'First Run'), '');
      const port = path.join(profile.dir, 'DevToolsActivePort');
      fs.rmSync(port, { force: true });

      await stepOpens(page, harness, chrome, kind, `${site.url}quote`);
      const targets = await fetch(`http://127.0.0.1:${devToolsPort(fs.readFileSync(port, 'utf8'))}/json/list`);
      const open = ((await targets.json()) as { type: string; url: string }[]).filter((t) => t.type === 'page');
      expect(open.map((t) => t.url)).toEqual([`${site.url}quote`]);
    });
  });
