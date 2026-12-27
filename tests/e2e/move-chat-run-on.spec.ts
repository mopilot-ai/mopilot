// A chat moved to another project and then continued on a machine (Switch host, against a fake ssh machine) works in the folder picked there, not in the project it was moved to.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from './fixtures/app';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';
import { addProject, dialog, openFromPalette, project } from './fixtures/moveChat';
import { withPath } from './fixtures/nodeCommand';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'move-run-on-e2e-')));
const FOLDER = path.join(ROOT, 'projects/app');
fs.mkdirSync(path.join(FOLDER, '.git'), { recursive: true });

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    FAKE_HOST_ROOT: ROOT,
    FAKE_HOST_LOG: path.join(ROOT, 'host-calls.log'),
    FAKE_HOST_REPO: JSON.stringify({ remote: 'https://example.com/org/app.git', branch: 'main', head: 'a'.repeat(40), dirty: 0 }),
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: {
    uiState: SYSTEM_THEME,
    files: ({ home }) => fs.mkdirSync(path.join(home, 'proj'), { recursive: true }),
    userData: {
      'host-registry.json': {
        version: 1,
        hosts: [
          {
            id: 'ssh:me@box',
            name: 'box',
            address: 'me@box',
            socketPath: '/h/host.sock',
            capabilities: { shell: true },
            harnesses: [{ id: 'claude', detected: true, signedIn: true }],
            get lastHeartbeat() {
              return Date.now();
            },
            setup: '',
          },
        ],
      },
    },
    claudeSessions: [{ id: '3b7e1c9a-5d2f-4a6b-8c4e-9f0a1b2c3d4f', cwd: 'proj', title: 'Repo chat', turns: ['an old message'] }],
  },
});
test.afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));

test('a moved chat continued on a machine works in the folder picked there', async ({ page, harness }) => {
  // the machine's folders are this runner's (fixtures/fakeSsh.ts NO_HOST_HERE)
  test.skip(process.platform === 'win32', NO_HOST_HERE);
  const workingDirectory = async () => {
    await page.getByRole('button', { name: 'Chat actions' }).click();
    await page.getByRole('menuitem', { name: /^Copy$/ }).click();
    await page.getByRole('menuitem', { name: /^Copy working directory/ }).click();
    return harness.app.evaluate(({ clipboard }) => clipboard.readText());
  };
  await addProject(page, harness, 'beta');
  await page.getByRole('complementary').getByText('Repo chat', { exact: true }).first().click();
  await expect(page.getByRole('main').getByText('fake-claude: an old message', { exact: true })).toBeVisible();
  await openFromPalette(page);
  await project(page, 'beta').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(workingDirectory).toBe(path.join(harness.dir, 'home', 'work', 'beta'));

  await page.getByRole('button', { name: /^Host: This Mac/ }).click();
  const row = page.getByRole('menu', { name: 'My machines' }).getByRole('menuitem', { name: /Switch host/ });
  // the machine is online once its tunnel (a fake ssh) is up
  await expect(row).not.toHaveAttribute('aria-disabled', 'true', { timeout: 45_000 });
  await row.click();
  const host = page.getByRole('dialog', { name: 'Switch host' });
  await expect(host.getByRole('radio', { name: /box/ })).toBeEnabled({ timeout: 45_000 });
  await host.getByLabel('Folder on the host').fill(FOLDER);
  await host.getByRole('button', { name: 'Switch host', exact: true }).click();
  await expect(host).toHaveCount(0, { timeout: 40_000 });
  await expect(page.getByRole('button', { name: /^Host: box/ })).toBeVisible();
  await expect.poll(workingDirectory).toBe(FOLDER);
  await shootBoth(page, harness.app, 'move-run-on');
});
