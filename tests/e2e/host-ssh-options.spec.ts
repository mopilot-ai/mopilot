// The SSH options in the real app against a fake `ssh`: port, identity file and colour in Add a machine (a missing file is said before any ssh runs; the port joins the address), and a saved target on Settings › Connections › SSH with its colour.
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
  seed: { uiState: SYSTEM_THEME },
});

const ssh = () => (fs.existsSync(TRAIL) ? fs.readFileSync(TRAIL, 'utf8') : '');

test('port, identity file and colour on Add a machine and on the SSH tab', async ({ page, harness }) => {
  await page.getByRole('button', { name: 'Run on: This Mac, online', exact: true }).click();
  await page
    .getByRole('menu', { name: 'My machines' })
    .getByRole('menuitem', { name: /Add machine/ })
    .click();
  const sheet = page.locator('.dialog', { hasText: 'Add a machine' });
  await sheet.getByLabel('Machine', { exact: true }).fill('me@opts');
  await sheet.getByRole('button', { name: 'Port, identity file, colour' }).click();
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

  await sendAppCommand(harness, 'connections-link', { kind: 'tab', tab: 'ssh' });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByPlaceholder('user@example.com').fill('me@saved');
  await page.getByRole('button', { name: 'Port, identity file, colour' }).click();
  await page.getByLabel('Port', { exact: true }).fill('2200');
  await page.getByRole('radio', { name: 'Green' }).click();
  await shootBoth(page, harness.app, 'ssh-tab-form');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Colour of me@saved:2200' })).toHaveClass(/conn-color-green/);
  await shootBoth(page, harness.app, 'ssh-tab-saved');
});
