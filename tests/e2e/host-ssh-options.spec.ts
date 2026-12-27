// The SSH options in the real app against a fake `ssh`: port, identity file and colour in Add a machine (a missing file is said before any ssh runs; the port joins the address), and a saved address under SSH hosts on Control other devices with its colour and Set up.
// e2e-covers: src/components/pages/settings/AddMachineSheet.tsx src/components/pages/settings/SshOptionsFields.tsx src/components/pages/settings/ColorSwatches.tsx src/components/pages/settings/Connections.tsx src/styles/app/connection-colors.css electron/host/chosenIdentity.cjs electron/app/ipc/hostAdd.cjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, sendAppCommand } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';

test.skip(process.platform === 'win32', NO_HOST_HERE);

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-options-e2e-')));
const TRAIL = path.join(HOME, 'fake-ssh.trail');
fs.writeFileSync(path.join(HOME, 'id_work'), 'not a real key');
test.afterAll(() => fs.rmSync(HOME, { recursive: true, force: true }));

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    HOME,
    FAKE_SSH_SCRIPT: JSON.stringify({ 'me@opts': { say: 'me@opts: Permission denied (publickey).' } }),
    FAKE_SSH_TRAIL: TRAIL,
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: { uiState: { ...SYSTEM_THEME, prefs: { ...SYSTEM_THEME.prefs, sshHosts: ['me@saved:2200'] } } },
});

const ssh = () => (fs.existsSync(TRAIL) ? fs.readFileSync(TRAIL, 'utf8') : '');

test('port, identity file and colour on Add a machine and on a saved SSH host', async ({ page, harness }) => {
  await page.getByRole('button', { name: 'Run on: This Mac, online', exact: true }).click();
  await page
    .getByRole('menu', { name: 'My machines' })
    .getByRole('menuitem', { name: /Add machine/ })
    .click();
  const sheet = page.locator('.dialog', { hasText: 'Add a machine' });
  await sheet.getByLabel('Machine', { exact: true }).fill('me@opts');
  await sheet.getByRole('button', { name: 'Port, identity file, color' }).click();
  await sheet.getByLabel('Port', { exact: true }).fill('2222');
  await sheet.getByLabel('Identity file', { exact: true }).fill('~/missing');
  await sheet.getByRole('radio', { name: 'Blue' }).click();
  await shootBoth(page, harness.app, 'ssh-options-sheet');
  const add = sheet.getByRole('button', { name: 'Add', exact: true });
  await add.click();
  await expect(sheet.locator('.host-install-line')).toHaveText('Identity file not found');
  await shootBoth(page, harness.app, 'ssh-options-no-file');
  expect(ssh(), 'no ssh ran for a missing file').not.toContain('me@opts');
  await sheet.getByLabel('Identity file', { exact: true }).fill('~/id_work');
  await add.click();
  // ssh gets the host as its target and the port as `-p`; the card names the whole address
  await expect.poll(ssh, { timeout: 45_000 }).toContain('me@opts start');
  await expect(sheet.locator('.host-install-line')).toContainText('me@opts:2222', { timeout: 45_000 });
  await page.keyboard.press('Escape');

  await sendAppCommand(harness, 'connections-link', { kind: 'tab', tab: 'other' });
  const hosts = page.locator('.settings-group', { has: page.getByRole('heading', { name: 'SSH hosts' }) });
  await expect(hosts).toContainText('Not set up yet');
  await page.getByRole('button', { name: 'More for me@saved:2200' }).click();
  await page.getByRole('menuitem', { name: 'Color' }).click();
  await page
    .getByRole('menuitemcheckbox', { name: 'Green' })
    .or(page.getByRole('menuitem', { name: 'Green' }))
    .click();
  await expect(hosts.locator('.ssh-host-dot')).toHaveClass(/conn-color-green/);
  await shootBoth(page, harness.app, 'ssh-hosts-saved');
  await hosts.getByRole('button', { name: 'Set up' }).click();
  await expect(sheet.getByLabel('Machine', { exact: true })).toHaveValue('me@saved:2200');
});
