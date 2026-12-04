// mopilot://settings/connections links in the real app, delivered as macOS delivers them ('open-url') against a fake `ssh`: an ssh link fills Add a machine and runs no ssh until Add is clicked; a code link fills the eight boxes and sends nothing until Pair; a bad link says so.
// e2e-covers: shared/connectionLink.mjs electron/platform/connectionLinks.cjs electron/platform/quickActionsWiring.cjs src/lib/connectionLink.ts src/components/pages/settings/ConnectionLinks.tsx src/components/pages/settings/AddMachineSheet.tsx src/components/pages/settings/AddByCodeDialog.tsx
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/app';
import { shootBoth, SYSTEM_THEME } from './fixtures/shoot';
import { withPath } from './fixtures/nodeCommand';
import { FAKE_SSH_BIN, NO_HOST_HERE } from './fixtures/fakeSsh';

// macOS alone delivers 'open-url'; the fake ssh needs a Host-capable platform
test.skip(process.platform !== 'darwin', NO_HOST_HERE);

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'conn-links-e2e-')));
const TRAIL = path.join(HOME, 'fake-ssh.trail');
test.afterAll(() => fs.rmSync(HOME, { recursive: true, force: true }));

test.use({
  harnesses: 'claude',
  shellPath: [FAKE_SSH_BIN],
  env: {
    MOPILOT_HOST_DEV: '1',
    HOME,
    FAKE_SSH_SCRIPT: JSON.stringify({ 'me@linked:2222': { say: 'me@linked: Permission denied (publickey).' } }),
    FAKE_SSH_TRAIL: TRAIL,
    PATH: withPath([FAKE_SSH_BIN]),
  },
  seed: { uiState: SYSTEM_THEME },
});

const ssh = () => (fs.existsSync(TRAIL) ? fs.readFileSync(TRAIL, 'utf8') : '');

test('a link only fills fields: ssh and pairing each wait for a click', async ({ page, harness: { app } }) => {
  const open = (url: string) => app.evaluate(({ app }, url) => void app.emit('open-url', { preventDefault() {} }, url), url);
  await expect(page.locator('.composer-wrap')).toBeVisible();

  await open('mopilot://settings/connections/ssh/add?host=me%40linked%3A2222&projectPath=%2Fsrv%2Fapp');
  const sheet = page.locator('.dialog', { hasText: 'Add a machine' });
  await expect(sheet.getByLabel('Machine', { exact: true })).toHaveValue('me@linked:2222');
  await expect(sheet.getByRole('note')).toContainText('From a link. Check the address, then click Add. Then opens /srv/app.');
  await shootBoth(page, app, 'link-add-machine');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  expect(ssh(), 'no ssh ran for the link or for a stray Enter').not.toContain('me@linked');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(ssh, { timeout: 45_000 }).toContain('me@linked');
  await expect(sheet.locator('.host-install-line')).toBeVisible({ timeout: 45_000 });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  await open('mopilot://settings/connections/remoteControl/add?pairingCode=ABCD-EFGH');
  const pairing = page.locator('.dialog', { hasText: 'Add a device' });
  await expect(pairing.locator('input.code-box')).toHaveCount(8);
  await expect(pairing.locator('input.code-box').first()).toHaveValue('A');
  await expect(pairing.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(pairing.getByRole('button', { name: 'Pair', exact: true })).toBeEnabled();
  await shootBoth(page, app, 'link-pair-code');
  await pairing.getByRole('button', { name: 'Cancel' }).click();
  await expect(pairing).toHaveCount(0);

  await open('mopilot://settings/connections/ssh/add?alias=a&identity=%2Ftmp%2Fk');
  await expect(page.getByText('That link isn’t valid')).toBeVisible();
  await expect(sheet).toHaveCount(0);
});
