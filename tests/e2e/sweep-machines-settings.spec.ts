// Settings, Control other devices: the machine rows and pages of a stopped, a silent and a working machine, the sign-in sheet, sign out everywhere, and the layout with long names in the smallest window.
// e2e-runner: nightly
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { openConnections } from './fixtures/settings';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';

test.skip(process.platform === 'win32', NO_HOST_HERE);

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-machines-')));
const STARTED = path.join(ROOT, 'host-started');
const harnesses = [
  { id: 'claude', detected: true, signedIn: true },
  { id: 'codex', detected: true, signedIn: false },
  { id: 'antigravity', detected: true, signedIn: true },
  { id: 'opencode', detected: true, signedIn: true },
];
const LONG = 'a-very-long-machine-name-that-never-ends-because-someone-typed-it-all-in.internal.example';
const record = (name: string, seen = Date.now()) => ({
  id: `ssh:${name}`,
  name,
  address: name,
  socketPath: '/h/host.sock',
  capabilities: { shell: true },
  harnesses,
  lastHeartbeat: seen,
  setup: '',
});
test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_HARNESSES: JSON.stringify(harnesses),
    FAKE_HOST_STOPPED: 'me@stopped,me@kept',
    FAKE_HOST_STARTED: STARTED,
    FAKE_HOST_HANG: 'me@silent',
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    files: (directories) => fs.writeFileSync(path.join(directories.userData, 'host-deletions'), 'not a folder'),
    uiState: { prefs: { sshHosts: ['me@box', 'me@stopped', 'me@silent', 'me@kept', 'me@peer', `me@${LONG}`] } },
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          record('me@box'),
          record('me@stopped', Date.now() - 2 * 3_600_000),
          record('me@silent', Date.now() - 2 * 3_600_000),
          // a Mac whose Host starts at boot: only its administrator can start it
          { ...record('me@kept', Date.now() - 2 * 3_600_000), platform: 'darwin', startup: { atBoot: 'yes', fileVault: 'off' } },
          record('me@peer'),
          record(`me@${LONG}`),
        ],
      },
      // me@peer's Host has removed this Mac: what the relay path kept when it was told
      'host-relay.json': {
        enc: 'plain',
        data: Buffer.from(JSON.stringify({ enrollments: {}, modes: {}, removed: { 'ssh:me@peer': Date.now() } })).toString('base64'),
      },
    },
  },
});

test('every machine row and page control does what it says', async ({ page, harness }) => {
  test.setTimeout(240_000);
  await openConnections(page);
  const mine = page.getByRole('region', { name: 'Machines' });
  const row = (name: string) => mine.locator('.machine-item', { has: page.locator('.machine-name', { hasText: name }) }).first();
  const status = (name: string) => row(name).locator('.machine-status').first();
  const dialog = page.locator('.dialog');

  await expect(page.getByText('Couldn’t read the chat deletions waiting for your machines.')).toBeVisible({ timeout: 60_000 });
  // a machine that removed this Mac: its page's Remove asks the row's question
  await expect(status('me@peer')).toContainText('removed this Mac', { timeout: 90_000 });
  await row('me@peer').getByRole('button', { name: 'me@peer, open its page' }).click();
  await dialog.getByRole('button', { name: 'Remove me@peer' }).click();
  await expect(dialog).toContainText('Remove me@peer');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row('me@peer')).toBeVisible();

  // ssh answers, the Host does not: the row says so and starts it
  await expect(status('me@stopped')).toContainText('Host isn’t running', { timeout: 90_000 });
  // the page of a machine that does not answer offers what its row does
  await expect(row('me@silent').getByRole('button', { name: /Check again/ })).toBeVisible({ timeout: 90_000 });
  await row('me@silent').getByRole('button', { name: 'me@silent, open its page' }).press('Enter');
  await expect(dialog.getByRole('button', { name: /Check again/ })).toBeVisible();
  await dialog.getByRole('button', { name: /Check again/ }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // the press asked the machine again: its row says how far the ask got
  await expect(status('me@silent')).toContainText(/Connecting|Waiting for device/);
  await expect(status('me@kept')).toContainText('Host isn’t running', { timeout: 90_000 });
  await expect(row('me@kept').getByRole('button', { name: /Check again/ })).toBeVisible();
  await expect(row('me@kept').getByRole('button', { name: /Start Host/ })).toHaveCount(0);
  await row('me@kept').getByRole('button', { name: 'me@kept, open its page' }).click();
  await expect(dialog.getByRole('button', { name: /Check again/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Start Host/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await row('me@stopped')
    .getByRole('button', { name: /Start Host/ })
    .click();
  await expect.poll(() => fs.existsSync(STARTED)).toBe(true);
  await expect(status('me@stopped')).toContainText('Online', { timeout: 60_000 });

  // the menu: Details closes on Escape, Rename keeps the name on Enter and not on Escape
  const menu = async (name: string, item: string) => {
    await row(name)
      .getByRole('button', { name: /^More for/ })
      .click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  await menu('me@box', 'Details');
  await expect(dialog).toContainText('Connected');
  await page.keyboard.press('Escape');
  await menu('me@box', 'Rename');
  await dialog.getByRole('textbox', { name: 'Machine name' }).fill('Dropped');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row('me@box')).toBeVisible();
  await menu('me@box', 'Rename');
  await dialog.getByRole('textbox', { name: 'Machine name' }).fill('Studio box');
  await dialog.getByRole('textbox', { name: 'Machine name' }).press('Enter');
  await expect(row('Studio box')).toBeVisible();
  await expect.poll(() => fs.readFileSync(path.join(harness.env.MOPILOT_USER_DATA, 'host-registry.json'), 'utf8')).toContain('Studio box');

  // Remove asks first; Cancel keeps the machine
  await menu('me@silent', 'Remove');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(row('me@silent')).toBeVisible();

  // the sign-in sheet: Enter saves the key, and choosing Each machine says what Done removes
  const signin = mine.getByRole('button', { name: /How machines sign in/ });
  await signin.click();
  await dialog.getByRole('radio', { name: /My API keys/ }).click();
  await dialog.getByLabel('Anthropic key').fill('sk-ant-dummy-0000-test-key-abcd');
  await dialog.getByLabel('Anthropic key').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(signin).toContainText('My API keys');
  await signin.click();
  await dialog.getByRole('radio', { name: /Each machine/ }).click();
  await expect(dialog).toContainText('Done removes what is saved here');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(signin).toContainText('Each machine');

  // an organization sign-in that did not finish is still saved: choosing keys says Done removes it
  await signin.click();
  await dialog.getByRole('radio', { name: /My organization/ }).click();
  await dialog.getByLabel('Sign-in URL').fill('https://sso.invalid');
  await dialog.getByLabel('Gateway URL', { exact: true }).fill('https://gateway.invalid');
  await dialog.getByRole('button', { name: /^More: client ID/ }).click();
  await dialog.getByLabel('Client ID').fill('mopilot');
  await dialog.getByRole('button', { name: 'Sign in' }).click();
  // the settings are kept, the sign-in itself fails (no such address) and says so
  await expect(dialog.getByRole('button', { name: 'Sign in' })).toBeEnabled({ timeout: 60_000 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(signin).toContainText('My organization', { timeout: 60_000 });
  await signin.click();
  await dialog.getByRole('radio', { name: /My API keys/ }).click();
  await expect(dialog).toContainText('Done removes the organization sign-in saved here');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(signin).toContainText('My organization');

  // sign out everywhere: Cancel changes nothing, Sign out answers per machine
  await mine.getByRole('button', { name: 'Sign out everywhere' }).click();
  await mine.getByRole('group', { name: 'Sign out everywhere' }).getByRole('button', { name: 'Cancel' }).click();
  await mine.getByRole('button', { name: 'Sign out everywhere' }).click();
  await mine.getByRole('group', { name: 'Sign out everywhere' }).getByRole('button', { name: 'Sign out' }).click();
  await expect(mine.getByRole('list', { name: 'Sign out results' }).getByRole('listitem')).toHaveCount(6, { timeout: 60_000 });

  // the smallest window: nothing runs off the side, and no row's name or line is squeezed to a sliver
  await harness.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 682));
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(1100);
  const problems = () =>
    page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('.machines-page .machine-item, .dialog .machine-sheet')) {
        if (el.scrollWidth > el.clientWidth + 1) out.push(`scrolls sideways: ${el.textContent?.slice(0, 40)}`);
        const main = el.querySelector<HTMLElement>('.machine-main');
        if (main && main.clientWidth < 120) out.push(`squeezed to ${main.clientWidth}px: ${el.textContent?.slice(0, 40)}`);
      }
      if (document.documentElement.scrollWidth > window.innerWidth) out.push('the window scrolls sideways');
      return out;
    });
  expect(await problems()).toEqual([]);
  await menu(LONG.slice(0, 20), 'Remove');
  await expect(dialog).toContainText(LONG.slice(0, 20));
  expect(await problems()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await menu('Studio box', 'Open terminal');
  await expect(page.locator('.tb-tab, .bottom-tab').filter({ hasText: 'me@box' }).first()).toBeVisible();
});
